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
  type KpiMissingHours,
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
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import type { IndicatorScope } from '../common/indicator.js';
import { IncidentClassificationService } from '../incident-classification/incident-classification.service.js';
import { IncidentsService } from '../incidents/incidents.service.js';
import { InspectionsService } from '../inspections/inspections.service.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import { WorkedHoursService } from '../worked-hours/worked-hours.service.js';

const READ = PERMISSIONS.KPI_READ;
const MANAGE = PERMISSIONS.KPI_MANAGE;
const UNIQUE_VIOLATION = 'P2002';
const SITE_LIMIT = 500;
const DEFINITION_LIMIT = 200;
const RESOURCE = 'kpi_definition';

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
   * of the caller's scope, narrowed to the site asked (404 outside the scope).
   */
  async results(actor: Actor, query: KpiResultsQuery): Promise<KpiResultsView> {
    const now = this.clock.now();
    const { sites, definitions } = await this.db.run(async (tx) => {
      const siteRows = await tx.site.findMany({
        where: { AND: [actor.scopeOf(READ).siteFilter(), { archivedAt: null }] },
        select: { id: true, code: true, name: true, timeZone: true },
        orderBy: [{ company: { name: 'asc' } }, { name: 'asc' }],
        take: SITE_LIMIT,
      });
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
    if (query.siteId && measured.length === 0) throw siteNotFound();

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
    const empty = { numerator: null, denominator: null, value: null, missing: [] };
    if (!row) return { ...base, version: null, ...empty, reason: 'no_version' };
    const content = contentOf(row);
    const version = {
      id: row.id,
      number: row.number,
      effectiveFrom: row.effectiveFrom,
      content,
    };
    if (scope.siteIds.length === 0) return { ...base, version, ...empty, reason: 'no_site' };
    if (future) return { ...base, version, ...empty, reason: 'future_period' };

    const numerator = await this.count(scope, content.numerator);
    let denominator: number | null = null;
    let missing: KpiMissingHours[] = [];
    if (content.denominator?.source === 'WORKED_HOURS') {
      const hours = await this.workedHours.totalForIndicator(
        scope,
        categoriesOf(content.denominator),
      );
      denominator = hours.total;
      missing = hours.missing.slice(0, KPI_MISSING_LIMIT).map((item) => ({
        ...item,
        siteCode: siteCodes.get(item.siteId) ?? '',
      }));
    } else if (content.denominator) {
      denominator = await this.count(scope, content.denominator);
    }
    const computed = computeKpi(content, numerator, denominator);
    return {
      ...base,
      version,
      numerator,
      denominator,
      value: computed.value,
      reason: computed.reason,
      missing,
    };
  }

  /** A count measure, taken by the service of its domain. */
  private count(scope: IndicatorScope, measure: KpiMeasure): Promise<number> {
    switch (measure.source) {
      case 'INCIDENTS':
        return this.incidents.countForIndicator(scope, {
          eventTypes: measure.eventTypes,
          severities: measure.severities,
        });
      case 'ACTIONS_DUE':
        return this.capa.countForIndicator(scope, { completedOnTime: measure.completedOnTime });
      case 'INSPECTIONS_PLANNED':
        return this.inspections.countForIndicator(scope, { completed: measure.completed });
      case 'WORKED_HOURS':
        // Refused by `kpiDefinitionGaps`: hours are never counted as a numerator.
        throw new Error('Worked hours are not a count');
    }
  }

  /** Every classification code named by the definition must exist in the tenant. */
  private async assertKnownCodes(content: KpiDefinitionContent): Promise<void> {
    const measures = [content.numerator, content.denominator].filter(
      (measure): measure is Extract<KpiMeasure, { source: 'INCIDENTS' }> =>
        measure?.source === 'INCIDENTS',
    );
    const unknown = (
      await Promise.all(
        measures.flatMap((measure) => [
          this.classification.unknownCodes('EVENT_TYPE', measure.eventTypes),
          this.classification.unknownCodes('SEVERITY', measure.severities),
        ]),
      )
    ).flat();
    if (unknown.length > 0) {
      throw failure(
        'unknown_classification',
        'A classification code does not exist',
        HttpStatus.BAD_REQUEST,
        { codes: [...new Set(unknown)] },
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
