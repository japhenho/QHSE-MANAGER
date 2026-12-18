import { HttpStatus, Injectable } from '@nestjs/common';
import {
  applicableVersion,
  computeKpi,
  type CreateKpiDefinitionRequest,
  type CreateKpiVersionRequest,
  ERROR_CODES,
  isFuturePeriod,
  type KpiArchiveRequest,
  type KpiDefinitionContent,
  kpiDefinitionContentSchema,
  type KpiDefinitionSummary,
  type KpiDefinitionView,
  type KpiErrorReason,
  type KpiMeasure,
  kpiMeasureHasRecords,
  type KpiMissingConsumption,
  type KpiMonthResult,
  type KpiRecordsQuery,
  type KpiRecordsView,
  KPI_RECORDS_LIMIT,
  monthsBetween,
  KPI_MISSING_LIMIT,
  type KpiResult,
  type KpiResultsQuery,
  type KpiResultsView,
  type KpiVersionView,
  PERMISSIONS,
  WORKED_HOURS_CATEGORIES,
  type WorkedHoursCategory,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { CapaService } from '../capa/capa.service.js';
import { ConsumptionItemsService } from '../consumptions/consumption-items.service.js';
import { ConsumptionsService } from '../consumptions/consumptions.service.js';
import { EmissionParametersService } from '../emissions/emission-parameters.service.js';
import { EmissionReadingsService } from '../emissions/emission-readings.service.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import type { IndicatorRecords, IndicatorScope } from '../common/indicator.js';
import { IncidentClassificationService } from '../incident-classification/incident-classification.service.js';
import { IncidentsService } from '../incidents/incidents.service.js';
import { InspectionsService } from '../inspections/inspections.service.js';
import { SpillsService } from '../spills/spills.service.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import { WasteLotsService } from '../waste/waste-lots.service.js';
import { WasteTypesService } from '../waste/waste-types.service.js';
import { WorkedHoursService } from '../worked-hours/worked-hours.service.js';

const READ = PERMISSIONS.KPI_READ;
const MANAGE = PERMISSIONS.KPI_MANAGE;
const UNIQUE_VIOLATION = 'P2002';
const SITE_LIMIT = 500;
const DEFINITION_LIMIT = 200;
const RESOURCE = 'kpi_definition';
/** Records counted by a measure are listed only where the caller reads their domain. */
const DOMAIN_READ = {
  INCIDENTS: PERMISSIONS.INCIDENT_READ,
  ACTIONS_DUE: PERMISSIONS.CAPA_READ,
  INSPECTIONS_PLANNED: PERMISSIONS.INSPECTION_READ,
  WASTE_PRODUCED: PERMISSIONS.WASTE_READ,
  SPILLS: PERMISSIONS.SPILL_READ,
  SPILLED_QUANTITY: PERMISSIONS.SPILL_READ,
  EMISSION_READINGS: PERMISSIONS.EMISSION_READ,
} as const satisfies Record<RecordedMeasure['source'], string>;

/** A measure whose records can be listed: not a sum of entered cells. */
type RecordedMeasure = Exclude<KpiMeasure, { source: 'WORKED_HOURS' | 'CONSUMPTION' }>;

/** A measure taken over the period: its total and month by month (`null`: unknown). */
interface Taken {
  total: number | null;
  monthly: Map<string, number | null>;
  missingHours: { siteId: string; period: string; categories: WorkedHoursCategory[] }[];
  missingConsumptions: Omit<KpiMissingConsumption, 'siteCode'>[];
}

interface Measured {
  numerator: Taken;
  denominator: Taken | null;
}

const notFound = () => new AppException(ERROR_CODES.NOT_FOUND, 'Indicator not found');
const siteNotFound = () => new AppException(ERROR_CODES.NOT_FOUND, 'Site not found');
const failure = (
  reason: KpiErrorReason,
  message: string,
  status: HttpStatus = HttpStatus.CONFLICT,
  details: Record<string, unknown> = {},
) =>
  new AppException(
    status === HttpStatus.CONFLICT ? ERROR_CODES.CONFLICT : ERROR_CODES.BAD_REQUEST,
    message,
    { status, details: { reason, ...details } },
  );
const stale = () => failure('stale_version', 'The indicator was modified meanwhile; reload it');
const archived = () => failure('not_editable', 'The indicator is archived');
const isUniqueViolation = (error: unknown) =>
  (error as { code?: string }).code === UNIQUE_VIOLATION;
const uniqueTarget = (error: unknown): string =>
  JSON.stringify((error as { meta?: unknown }).meta ?? '');

const VERSION = {
  id: true,
  number: true,
  effectiveFrom: true,
  content: true,
  createdAt: true,
  creator: { select: { email: true } },
} as const;

const DEFINITION = {
  id: true,
  code: true,
  archivedAt: true,
  version: true,
  versions: { select: VERSION, orderBy: { number: 'desc' } },
} as const;

interface VersionRow {
  id: string;
  number: number;
  effectiveFrom: string;
  content: unknown;
  createdAt: Date;
  creator: { email: string };
}

interface DefinitionRow {
  id: string;
  code: string;
  archivedAt: Date | null;
  version: number;
  versions: VersionRow[];
}

/** The stored content, read back through its schema: never trusted as a bare JSON. */
function contentOf(row: VersionRow): KpiDefinitionContent {
  return kpiDefinitionContentSchema.parse(row.content);
}

/** The version a result was computed with. */
function versionOf(row: VersionRow): NonNullable<KpiResult['version']> {
  return {
    id: row.id,
    number: row.number,
    effectiveFrom: row.effectiveFrom,
    content: contentOf(row),
  };
}

function versionView(row: VersionRow): KpiVersionView {
  return {
    id: row.id,
    number: row.number,
    effectiveFrom: row.effectiveFrom,
    content: contentOf(row),
    createdAt: row.createdAt.toISOString(),
    createdByEmail: row.creator.email,
  };
}

function summaryOf(row: DefinitionRow): KpiDefinitionSummary {
  const latest = row.versions[0];
  if (!latest) throw new Error(`Indicator ${row.id} has no version`);
  return {
    id: row.id,
    code: row.code,
    archived: row.archivedAt !== null,
    latest: versionView(latest),
    version: row.version,
  };
}

function isRecorded(measure: KpiMeasure): measure is RecordedMeasure {
  return kpiMeasureHasRecords(measure);
}

function categoriesOf(measure: KpiMeasure): readonly WorkedHoursCategory[] {
  if (measure.source !== 'WORKED_HOURS') return [];
  return measure.population === 'ALL' ? WORKED_HOURS_CATEGORIES : [measure.population];
}

/**
 * Indicators (lot P2-13, decision D-11). A definition is configuration of the tenant:
 * what it counts, what it divides by, the factor of a rate. Changing it creates a
 * version that applies from its month on; a past period is computed with the version
 * then in force. The measures are taken by each domain's own service, on the sites of
 * the caller's scope: this module reads no table of another domain.
 */
@Injectable()
export class KpiService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly classification: IncidentClassificationService,
    private readonly incidents: IncidentsService,
    private readonly capa: CapaService,
    private readonly inspections: InspectionsService,
    private readonly workedHours: WorkedHoursService,
    private readonly wasteTypes: WasteTypesService,
    private readonly wasteLots: WasteLotsService,
    private readonly spills: SpillsService,
    private readonly emissionParameters: EmissionParametersService,
    private readonly emissionReadings: EmissionReadingsService,
    private readonly consumptionItems: ConsumptionItemsService,
    private readonly consumptions: ConsumptionsService,
  ) {}

  /** Every indicator of the tenant, archived ones last. */
  list(): Promise<KpiDefinitionSummary[]> {
    return this.db.run(async (tx) => {
      const rows = await tx.kpiDefinition.findMany({
        select: DEFINITION,
        orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }, { code: 'asc' }],
        take: DEFINITION_LIMIT,
      });
      return rows.map(summaryOf);
    });
  }

  get(actor: Actor, id: string): Promise<KpiDefinitionView> {
    return this.db.run(async (tx) => this.view(actor, await this.require(tx, id)));
  }

  /** A new indicator and its version 1. */
  async create(actor: Actor, input: CreateKpiDefinitionRequest): Promise<KpiDefinitionView> {
    await this.assertKnownCodes(input.content);
    return this.db.run(async (tx) => {
      const taken = await tx.kpiDefinition.findFirst({
        where: { code: input.code },
        select: { id: true },
      });
      if (taken) throw failure('code_taken', 'This code is already used');
      const id = input.id ?? uuidv7();
      const versionId = uuidv7();
      try {
        await tx.kpiDefinition.create({
          data: { id, tenantId: actor.tenantId, code: input.code, createdBy: actor.userId },
        });
        await tx.kpiDefinitionVersion.create({
          data: {
            id: versionId,
            tenantId: actor.tenantId,
            definitionId: id,
            number: 1,
            effectiveFrom: input.effectiveFrom,
            content: input.content,
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        // The code raced with another creation; otherwise, an identifier used elsewhere.
        if (uniqueTarget(error).includes('code')) {
          throw failure('code_taken', 'This code is already used');
        }
        throw failure('id_taken', 'This identifier is already used');
      }
      await this.audit.record(tx, {
        action: 'kpi.definition_created',
        resource: { type: RESOURCE, id },
        metadata: {
          code: input.code,
          versionId,
          versionNumber: 1,
          effectiveFrom: input.effectiveFrom,
        },
      });
      return this.view(actor, await this.require(tx, id));
    });
  }

  /** Changing a definition: a new version, from its month on. */
  async addVersion(
    actor: Actor,
    id: string,
    input: CreateKpiVersionRequest,
  ): Promise<KpiDefinitionView> {
    await this.assertKnownCodes(input.content);
    return this.db.run(async (tx) => {
      const definition = await this.require(tx, id);
      if (definition.archivedAt) throw archived();
      if (definition.version !== input.version) throw stale();
      const previous = definition.versions[0];
      if (!previous) throw new Error(`Indicator ${id} has no version`);
      if (input.effectiveFrom < previous.effectiveFrom) {
        throw failure(
          'effective_before_previous',
          'A new version cannot apply before the previous one',
          HttpStatus.BAD_REQUEST,
          { previous: previous.effectiveFrom },
        );
      }
      const versionId = uuidv7();
      const number = previous.number + 1;
      await tx.kpiDefinitionVersion.create({
        data: {
          id: versionId,
          tenantId: actor.tenantId,
          definitionId: id,
          number,
          effectiveFrom: input.effectiveFrom,
          content: input.content,
          createdBy: actor.userId,
        },
      });
      await this.bump(tx, id, input.version);
      await this.audit.record(tx, {
        action: 'kpi.version_created',
        resource: { type: RESOURCE, id },
        metadata: {
          code: definition.code,
          versionId,
          versionNumber: number,
          effectiveFrom: input.effectiveFrom,
        },
      });
      return this.view(actor, await this.require(tx, id));
    });
  }

  /** Archives (`archive: true`) or restores an indicator; it is never deleted. */
  setArchived(
    actor: Actor,
    id: string,
    input: KpiArchiveRequest,
    archive: boolean,
  ): Promise<KpiDefinitionView> {
    return this.db.run(async (tx) => {
      const definition = await this.require(tx, id);
      if (definition.version !== input.version) throw stale();
      if ((definition.archivedAt !== null) === archive) {
        return this.view(actor, definition);
      }
      await this.bump(tx, id, input.version, {
        archivedAt: archive ? this.clock.now() : null,
        archivedBy: archive ? actor.userId : null,
      });
      await this.audit.record(tx, {
        action: archive ? 'kpi.definition_archived' : 'kpi.definition_restored',
        resource: { type: RESOURCE, id },
        transition: archive
          ? { from: 'ACTIVE', to: 'ARCHIVED' }
          : { from: 'ARCHIVED', to: 'ACTIVE' },
        metadata: { code: definition.code },
      });
      return this.view(actor, await this.require(tx, id));
    });
  }

  /**
   * The value of each active indicator (or the one asked) over the period, on the sites
   * of the caller's scope, narrowed to the site asked: 404 outside the scope, or, when
   * `lenient` (the dashboard, whose sites come from several permissions), no site.
   */
  async results(
    actor: Actor,
    query: KpiResultsQuery,
    options: { lenient?: boolean } = {},
  ): Promise<KpiResultsView> {
    const now = this.clock.now();
    const { sites, definitions } = await this.db.run(async (tx) => {
      const siteRows = await this.sitesOf(tx, actor);
      const definitionRows = await tx.kpiDefinition.findMany({
        where: query.definitionId ? { id: query.definitionId } : { archivedAt: null },
        select: DEFINITION,
        orderBy: { code: 'asc' },
        take: DEFINITION_LIMIT,
      });
      return { sites: siteRows, definitions: definitionRows };
    });
    if (query.definitionId && definitions.length === 0) throw notFound();
    const measured = query.siteId ? sites.filter((site) => site.id === query.siteId) : sites;
    if (query.siteId && measured.length === 0 && !options.lenient) throw siteNotFound();

    const scope: IndicatorScope = {
      siteIds: measured.map((site) => site.id),
      from: query.from,
      to: query.to,
    };
    const future = measured.some((site) => isFuturePeriod(query.to, site.timeZone, now));
    const codes = new Map(measured.map((site) => [site.id, site.code]));
    const results = await Promise.all(
      definitions.map((definition) => this.result(definition, scope, future, codes)),
    );
    return {
      from: query.from,
      to: query.to,
      sites: sites.map((site) => ({ id: site.id, code: site.code, name: site.name })),
      results,
    };
  }

  /**
   * The records a measure of an indicator counts over the period, with the version in
   * force at its last month. Only those on sites where the caller also reads their domain
   * are listed; the others are counted in `hidden`, never shown.
   */
  async records(actor: Actor, query: KpiRecordsQuery): Promise<KpiRecordsView> {
    const { definition, kpiSites } = await this.db.run(async (tx) => ({
      definition: await this.require(tx, query.definitionId),
      kpiSites: await this.sitesOf(tx, actor),
    }));
    const measured = query.siteId ? kpiSites.filter((site) => site.id === query.siteId) : kpiSites;
    if (query.siteId && measured.length === 0) throw siteNotFound();
    const row = applicableVersion(definition.versions, query.to);
    const base = {
      definitionId: definition.id,
      code: definition.code,
      measure: query.measure,
      period: { from: query.from, to: query.to },
    };
    if (!row) {
      return { ...base, version: null, counted: null, items: [], visibleTotal: 0, hidden: 0 };
    }
    const content = contentOf(row);
    const measure = query.measure === 'numerator' ? content.numerator : content.denominator;
    if (!measure) {
      throw failure('no_denominator', 'The indicator has no denominator', HttpStatus.BAD_REQUEST);
    }
    if (!isRecorded(measure)) {
      throw failure('not_a_count', 'This measure has no records', HttpStatus.BAD_REQUEST);
    }
    const scope: IndicatorScope = {
      siteIds: measured.map((site) => site.id),
      from: query.from,
      to: query.to,
    };
    const domainRead = DOMAIN_READ[measure.source];
    const readable = await this.db.run((tx) =>
      tx.site.findMany({
        where: {
          AND: [{ id: { in: scope.siteIds } }, actor.scopeOf(domainRead).siteFilter()],
        },
        select: { id: true },
      }),
    );
    const visibleScope = { ...scope, siteIds: readable.map((site) => site.id) };
    // Every record the measure takes, then those the caller may also read.
    const [all, visible] = await Promise.all([
      this.recordsOf(scope, measure, 1),
      this.recordsOf(visibleScope, measure, KPI_RECORDS_LIMIT),
    ]);
    const counted = all.total;
    return {
      ...base,
      version: versionOf(row),
      counted,
      items: visible.items,
      visibleTotal: visible.total,
      hidden: Math.max(0, counted - visible.total),
    };
  }

  /** The active sites of the caller's `kpi:read` scope. */
  private sitesOf(tx: TenantTransaction, actor: Actor) {
    return tx.site.findMany({
      where: { AND: [actor.scopeOf(READ).siteFilter(), { archivedAt: null }] },
      select: { id: true, code: true, name: true, timeZone: true },
      orderBy: [{ company: { name: 'asc' } }, { name: 'asc' }],
      take: SITE_LIMIT,
    });
  }

  /**
   * The period is computed with the version in force at its last month; each month with
   * the version in force that month. Measures are taken once per version used.
   */
  private async result(
    definition: DefinitionRow,
    scope: IndicatorScope,
    future: boolean,
    siteCodes: ReadonlyMap<string, string>,
  ): Promise<KpiResult> {
    const row = applicableVersion(definition.versions, scope.to);
    const base = {
      definitionId: definition.id,
      code: definition.code,
      period: { from: scope.from, to: scope.to },
      siteIds: scope.siteIds,
    };
    const empty = {
      numerator: null,
      denominator: null,
      value: null,
      missing: [],
      missingConsumptions: [],
      months: [],
    };
    const blocked = scope.siteIds.length === 0 ? 'no_site' : future ? 'future_period' : null;
    if (blocked) {
      return row
        ? { ...base, version: versionOf(row), ...empty, reason: blocked }
        : { ...base, version: null, ...empty, reason: 'no_version' };
    }
    const periods = monthsBetween(scope.from, scope.to);
    const monthRows = periods.map((period) => applicableVersion(definition.versions, period));
    const used = [...new Map([row, ...monthRows].flatMap((v) => (v ? [[v.id, v]] : []))).values()];
    const measures = new Map(
      await Promise.all(
        used.map(
          async (version) => [version.id, await this.measure(scope, contentOf(version))] as const,
        ),
      ),
    );
    const months: KpiMonthResult[] = periods.map((period, index) => {
      const monthRow = monthRows[index];
      const taken = monthRow ? measures.get(monthRow.id) : undefined;
      if (!monthRow || !taken) {
        return {
          period,
          versionNumber: null,
          numerator: null,
          denominator: null,
          value: null,
          reason: 'no_version',
        };
      }
      const numerator = taken.numerator.monthly.get(period) ?? null;
      const denominator = taken.denominator?.monthly.get(period) ?? null;
      const computed = computeKpi(contentOf(monthRow), numerator, denominator);
      return {
        period,
        versionNumber: monthRow.number,
        numerator,
        denominator,
        value: computed.value,
        reason: computed.reason,
      };
    });
    if (!row) return { ...base, version: null, ...empty, months, reason: 'no_version' };
    const content = contentOf(row);
    const taken = measures.get(row.id);
    if (!taken) throw new Error('The version of the period was not measured');
    const numerator = taken.numerator.total;
    const denominator = taken.denominator?.total ?? null;
    const computed = computeKpi(content, numerator, denominator);
    const sides = [taken.numerator, ...(taken.denominator ? [taken.denominator] : [])];
    return {
      ...base,
      version: versionOf(row),
      numerator,
      denominator,
      value: computed.value,
      reason: computed.reason,
      missing: sides
        .flatMap((side) => side.missingHours)
        .slice(0, KPI_MISSING_LIMIT)
        .map((item) => ({ ...item, siteCode: siteCodes.get(item.siteId) ?? '' })),
      missingConsumptions: sides
        .flatMap((side) => side.missingConsumptions)
        .slice(0, KPI_MISSING_LIMIT)
        .map((item) => ({ ...item, siteCode: siteCodes.get(item.siteId) ?? '' })),
      months,
    };
  }

  /** The numerator and the denominator, over the period and month by month. */
  private async measure(scope: IndicatorScope, content: KpiDefinitionContent): Promise<Measured> {
    const [numerator, denominator] = await Promise.all([
      this.take(scope, content.numerator),
      content.denominator ? this.take(scope, content.denominator) : Promise.resolve(null),
    ]);
    return { numerator, denominator };
  }

  /** A measure, taken by the service of its domain. */
  private async take(scope: IndicatorScope, measure: KpiMeasure): Promise<Taken> {
    const months = monthsBetween(scope.from, scope.to);
    const none = { missingHours: [], missingConsumptions: [] };
    if (measure.source === 'WORKED_HOURS') {
      const hours = await this.workedHours.totalForIndicator(scope, categoriesOf(measure));
      return { ...none, total: hours.total, monthly: hours.monthly, missingHours: hours.missing };
    }
    if (measure.source === 'CONSUMPTION') {
      const cells = await this.consumptions.totalForIndicator(scope, measure.item);
      return {
        ...none,
        total: cells.total,
        monthly: cells.monthly,
        missingConsumptions: cells.missing,
      };
    }
    // Records counted or added up: a month without any is a true zero.
    const values = await this.byMonth(scope, measure);
    const monthly = new Map(months.map((period) => [period, values.get(period) ?? 0]));
    const total = [...values.values()].reduce((sum, value) => sum + value, 0);
    return { ...none, total, monthly };
  }

  /** A measure of records by month, counted or added up by the service of its domain. */
  private byMonth(scope: IndicatorScope, measure: RecordedMeasure): Promise<Map<string, number>> {
    switch (measure.source) {
      case 'INCIDENTS':
        return this.incidents.countByMonthForIndicator(scope, {
          eventTypes: measure.eventTypes,
          severities: measure.severities,
        });
      case 'ACTIONS_DUE':
        return this.capa.countByMonthForIndicator(scope, {
          completedOnTime: measure.completedOnTime,
        });
      case 'INSPECTIONS_PLANNED':
        return this.inspections.countByMonthForIndicator(scope, { completed: measure.completed });
      case 'WASTE_PRODUCED':
        return this.wasteLots.quantityByMonthForIndicator(scope, { wasteType: measure.wasteType });
      case 'SPILLS':
        return this.spills.measureByMonthForIndicator(scope, { media: measure.media, unit: null });
      case 'SPILLED_QUANTITY':
        return this.spills.measureByMonthForIndicator(scope, {
          media: measure.media,
          unit: measure.unit,
        });
      case 'EMISSION_READINGS':
        return this.emissionReadings.countByMonthForIndicator(scope, {
          parameters: measure.parameters,
          exceededOnly: measure.exceededOnly,
        });
    }
  }

  /** The records a measure takes, listed by the service of its domain. */
  private recordsOf(
    scope: IndicatorScope,
    measure: RecordedMeasure,
    limit: number,
  ): Promise<IndicatorRecords> {
    switch (measure.source) {
      case 'INCIDENTS':
        return this.incidents.recordsForIndicator(
          scope,
          { eventTypes: measure.eventTypes, severities: measure.severities },
          limit,
        );
      case 'ACTIONS_DUE':
        return this.capa.recordsForIndicator(
          scope,
          { completedOnTime: measure.completedOnTime },
          limit,
        );
      case 'INSPECTIONS_PLANNED':
        return this.inspections.recordsForIndicator(scope, { completed: measure.completed }, limit);
      case 'WASTE_PRODUCED':
        return this.wasteLots.recordsForIndicator(scope, { wasteType: measure.wasteType }, limit);
      case 'SPILLS':
        return this.spills.recordsForIndicator(scope, { media: measure.media, unit: null }, limit);
      case 'SPILLED_QUANTITY':
        return this.spills.recordsForIndicator(
          scope,
          { media: measure.media, unit: measure.unit },
          limit,
        );
      case 'EMISSION_READINGS':
        return this.emissionReadings.recordsForIndicator(
          scope,
          { parameters: measure.parameters, exceededOnly: measure.exceededOnly },
          limit,
        );
    }
  }

  /**
   * Every code named by the definition must exist in the tenant: classification codes,
   * waste types, emission parameters, consumption items (archived ones exist).
   */
  private async assertKnownCodes(content: KpiDefinitionContent): Promise<void> {
    const measures = [content.numerator, content.denominator].filter(
      (measure): measure is KpiMeasure => measure !== null,
    );
    const classification = (
      await Promise.all(
        measures.flatMap((measure) =>
          measure.source === 'INCIDENTS'
            ? [
                this.classification.unknownCodes('EVENT_TYPE', measure.eventTypes),
                this.classification.unknownCodes('SEVERITY', measure.severities),
              ]
            : [],
        ),
      )
    ).flat();
    if (classification.length > 0) {
      throw failure(
        'unknown_classification',
        'A classification code does not exist',
        HttpStatus.BAD_REQUEST,
        { codes: [...new Set(classification)] },
      );
    }
    const references = (
      await Promise.all(
        measures.map((measure) => {
          switch (measure.source) {
            case 'WASTE_PRODUCED':
              return this.wasteTypes.unknownCodes([measure.wasteType]);
            case 'EMISSION_READINGS':
              return this.emissionParameters.unknownCodes(measure.parameters);
            case 'CONSUMPTION':
              return this.consumptionItems.unknownCodes([measure.item]);
            default:
              return Promise.resolve([]);
          }
        }),
      )
    ).flat();
    if (references.length > 0) {
      throw failure(
        'unknown_reference',
        'A referenced code does not exist',
        HttpStatus.BAD_REQUEST,
        {
          codes: [...new Set(references)],
        },
      );
    }
  }

  private async bump(
    tx: TenantTransaction,
    id: string,
    version: number,
    data: { archivedAt?: Date | null; archivedBy?: string | null } = {},
  ): Promise<void> {
    const { count } = await tx.kpiDefinition.updateMany({
      where: { id, version },
      data: { ...data, version: { increment: 1 } },
    });
    if (count !== 1) throw stale();
  }

  private async require(tx: TenantTransaction, id: string): Promise<DefinitionRow> {
    const row = await tx.kpiDefinition.findFirst({ where: { id }, select: DEFINITION });
    if (!row) throw notFound();
    return row;
  }

  private view(actor: Actor, row: DefinitionRow): KpiDefinitionView {
    return {
      ...summaryOf(row),
      versions: row.versions.map(versionView),
      canManage: actor.scopeOf(MANAGE).tenantWide,
    };
  }
}
