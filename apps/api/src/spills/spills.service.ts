import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type CreateSpillRequest,
  ERROR_CODES,
  type Paginated,
  type PdfParams,
  type PermissionKey,
  PERMISSIONS,
  SPILL_NUMBER_DEFAULTS,
  type SpillAction,
  type SpillBlocker,
  spillBlockers,
  type SpillErrorReason,
  type SpillFormOptions,
  type SpillHistoryEntry,
  type SpillListQuery,
  type SpillMedium,
  type SpillSite,
  type SpillStatus,
  type SpillSummary,
  type SpillTransitionRequest,
  type SpillUnit,
  type SpillView,
  type UpdateSpillRequest,
  utcToZonedLocal,
  wasteQuantityUnits,
  zonedLocalToUtc,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { IncidentsService } from '../incidents/incidents.service.js';
import { NumberingService } from '../numbering/numbering.service.js';
import { pdfAuditEntry, pdfAuthorship, pdfContext } from '../pdf/pdf.js';
import { renderRecordPdf } from '../pdf/record-pdf.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import { spillPdf } from './spill-pdf.js';
import { SPILL_WORKFLOW } from './spill.workflow.js';
import type { IndicatorRecords, IndicatorScope } from '../common/indicator.js';

const READ = PERMISSIONS.SPILL_READ;
const REPORT = PERMISSIONS.SPILL_REPORT;
const MANAGE = PERMISSIONS.SPILL_MANAGE;
const UNIQUE_VIOLATION = 'P2002';
const OPTIONS_LIMIT = 500;
const HISTORY_LIMIT = 200;
export const SPILL_RESOURCE = 'spill';
/** Forward steps: each needs what `spillBlockers` asks for. */
const FORWARD: readonly SpillAction[] = ['contain', 'clean', 'close'];
/** The status before each one reached by a forward step: its requirements stay met. */
const PREVIOUS: Partial<Record<SpillStatus, SpillStatus>> = {
  CONTAINED: 'DECLARED',
  CLEANED: 'CONTAINED',
};

export const spillConflict = (
  reason: SpillErrorReason,
  message: string,
  details: Record<string, unknown> = {},
) =>
  new AppException(ERROR_CODES.CONFLICT, message, {
    status: HttpStatus.CONFLICT,
    details: { reason, ...details },
  });
export const spillNotFound = () => new AppException(ERROR_CODES.NOT_FOUND, 'Spill not found');
const notFound = (what: string) => new AppException(ERROR_CODES.NOT_FOUND, `${what} not found`);
const outsideScope = () =>
  new AppException(ERROR_CODES.FORBIDDEN, 'This action is outside the scope of your role', {
    details: { reason: 'outside_scope' },
  });
const badTime = (reason: 'future_date' | 'nonexistent_local_time', message: string) =>
  new AppException(ERROR_CODES.VALIDATION_FAILED, message, {
    status: HttpStatus.BAD_REQUEST,
    details: { reason, field: 'occurredAtLocal' },
  });
const idTaken = () => spillConflict('id_taken', 'This identifier is already used');
const stale = () => spillConflict('stale_version', 'The spill was modified meanwhile; reload it');
const closed = () => spillConflict('not_editable', 'A closed spill no longer changes');
const invalidIncident = () =>
  spillConflict('invalid_reference', 'The incident is not one you see on the site of the spill', {
    field: 'incidentId',
  });
const blocked = (blockers: SpillBlocker[]) =>
  spillConflict(blockers[0] as SpillBlocker, 'The spill is not ready for this step', { blockers });

const SITE = {
  select: {
    id: true,
    name: true,
    timeZone: true,
    companyId: true,
    archivedAt: true,
    company: { select: { name: true } },
  },
} as const;
const INCLUDE = { site: SITE, creator: { select: { id: true, email: true } } } as const;

interface SiteRow {
  id: string;
  name: string;
  timeZone: string;
  companyId: string;
  archivedAt: Date | null;
  company: { name: string };
}

interface DecimalValue {
  toString(): string;
}

export interface SpillRow {
  id: string;
  number: string;
  siteId: string;
  occurredAt: Date;
  product: string;
  estimatedQuantity: DecimalValue;
  unit: string;
  media: string[];
  location: string | null;
  description: string | null;
  containmentMeasures: string | null;
  cleanupMeasures: string | null;
  recoveredQuantity: DecimalValue | null;
  incidentId: string | null;
  status: string;
  statusReason: string | null;
  statusChangedAt: Date | null;
  createdBy: string;
  createdAt: Date;
  version: number;
  site: SiteRow;
  creator: { id: string; email: string };
}

const location = (site: { id: string; companyId: string }) => ({
  id: site.id,
  companyId: site.companyId,
});

/** A spill is seen by whoever reads or manages the spills of its site. */
export function spillsVisibleTo(actor: Actor): object {
  return {
    OR: [READ, MANAGE].map((permission) => ({
      site: { is: actor.scopeOf(permission).siteFilter() },
    })),
  };
}

/** Text fields an update may change, and what the history names. */
const FIELDS = [
  'occurredAt',
  'product',
  'estimatedQuantity',
  'unit',
  'media',
  'location',
  'description',
  'containmentMeasures',
  'cleanupMeasures',
  'recoveredQuantity',
  'incidentId',
] as const;
type Field = (typeof FIELDS)[number];
type Values = Record<Field, string | null>;

const sameQuantity = (a: string | null, b: string | null) =>
  a === null || b === null ? a === b : wasteQuantityUnits(a) === wasteQuantityUnits(b);

/**
 * Register of spills (lot P4-07).
 *
 * A spill belongs to a site: whoever holds `spill:read` or `spill:manage` there sees it;
 * elsewhere it does not exist (404). `spill:report` declares one on the site;
 * `spill:manage` completes it and moves it along its steps — contained, cleaned up,
 * closed — each requiring what `spillBlockers` asks for (409), redone by the database
 * trigger. A step is sent back with a reason. Closed, a spill is frozen; nothing is ever
 * deleted. The incident named is checked by `IncidentsService` (same site, seen by the
 * caller); the spill is a source of corrective actions until closed.
 */
@Injectable()
export class SpillsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly numbering: NumberingService,
    private readonly incidents: IncidentsService,
  ) {}

  /**
   * Indicators (lot P4-10): spills that occurred each month on the sites of the scope (on
   * the site's calendar), touching one of `media` (none named: all). With `unit`, the
   * estimated quantity of those declared in that unit, never converted from another.
   */
  async measureByMonthForIndicator(
    scope: IndicatorScope,
    filter: { media: readonly string[]; unit: string | null },
  ): Promise<Map<string, number>> {
    if (scope.siteIds.length === 0) return new Map();
    return this.db.run(async (tx) => {
      const rows = await tx.$queryRaw<{ period: string; value: number }[]>`
        SELECT to_char(sp.occurred_at AT TIME ZONE s.time_zone, 'YYYY-MM') AS period,
               (CASE WHEN ${filter.unit}::text IS NULL THEN count(*)::float8
                     ELSE sum(sp.estimated_quantity)::float8 END) AS value
          FROM spills sp
          JOIN sites s ON s.tenant_id = sp.tenant_id AND s.id = sp.site_id
         WHERE sp.site_id = ANY(${scope.siteIds}::uuid[])
           AND to_char(sp.occurred_at AT TIME ZONE s.time_zone, 'YYYY-MM') BETWEEN ${scope.from} AND ${scope.to}
           AND (cardinality(${[...filter.media]}::text[]) = 0 OR sp.media && ${[...filter.media]}::text[])
           AND (${filter.unit}::text IS NULL OR sp.unit = ${filter.unit}::text)
         GROUP BY 1`;
      return new Map(rows.map((row) => [row.period, row.value]));
    });
  }

  /** The spills `measureByMonthForIndicator` takes, oldest first, at most `limit`. */
  async recordsForIndicator(
    scope: IndicatorScope,
    filter: { media: readonly string[]; unit: string | null },
    limit: number,
  ): Promise<IndicatorRecords> {
    if (scope.siteIds.length === 0) return { total: 0, items: [] };
    return this.db.run(async (tx) => {
      const rows = await tx.$queryRaw<
        {
          id: string;
          number: string;
          product: string;
          status: string;
          site_code: string;
          time_zone: string;
          at: Date;
          total: number;
        }[]
      >`
        SELECT sp.id, sp.number, sp.product, sp.status, s.code AS site_code, s.time_zone,
               sp.occurred_at AS at, (count(*) OVER ())::int AS total
          FROM spills sp
          JOIN sites s ON s.tenant_id = sp.tenant_id AND s.id = sp.site_id
         WHERE sp.site_id = ANY(${scope.siteIds}::uuid[])
           AND to_char(sp.occurred_at AT TIME ZONE s.time_zone, 'YYYY-MM') BETWEEN ${scope.from} AND ${scope.to}
           AND (cardinality(${[...filter.media]}::text[]) = 0 OR sp.media && ${[...filter.media]}::text[])
           AND (${filter.unit}::text IS NULL OR sp.unit = ${filter.unit}::text)
         ORDER BY sp.occurred_at, sp.number
         LIMIT ${limit}`;
      return {
        total: rows[0]?.total ?? 0,
        items: rows.map((row) => ({
          type: 'SPILL' as const,
          id: row.id,
          number: row.number,
          title: row.product,
          status: row.status,
          siteCode: row.site_code,
          date: row.at.toISOString(),
          timeZone: row.time_zone,
        })),
      };
    });
  }

  list(actor: Actor, query: SpillListQuery): Promise<Paginated<SpillSummary>> {
    const where = this.listWhere(actor, query);
    return this.db.run(async (tx) => {
      const [rows, total] = await Promise.all([
        tx.spill.findMany({
          where,
          include: INCLUDE,
          orderBy: [{ [query.sort]: query.order }, { number: query.order }, { id: 'asc' as const }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        tx.spill.count({ where }),
      ]);
      return {
        items: rows.map((row) => toSummary(row)),
        page: query.page,
        pageSize: query.pageSize,
        total,
      };
    });
  }

  options(actor: Actor): Promise<SpillFormOptions> {
    const scope = actor.scopeOf(REPORT);
    if (scope.isEmpty) return Promise.resolve({ sites: [] });
    return this.db.run(async (tx) => {
      const sites = await tx.site.findMany({
        where: { AND: [{ archivedAt: null }, scope.siteFilter()] },
        select: SITE.select,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: OPTIONS_LIMIT,
      });
      return { sites: sites.map(toSite) };
    });
  }

  get(actor: Actor, id: string): Promise<SpillView> {
    return this.db.run(async (tx) => this.toView(actor, await this.requireVisible(tx, actor, id)));
  }

  history(actor: Actor, id: string): Promise<SpillHistoryEntry[]> {
    return this.db.run(async (tx) => {
      await this.requireVisible(tx, actor, id);
      return this.readHistory(tx, id);
    });
  }

  create(actor: Actor, input: CreateSpillRequest): Promise<SpillView> {
    const { id: clientId } = input;
    return this.db.run(async (tx) => {
      if (clientId) {
        const existing = await tx.spill.findUnique({ where: { id: clientId }, include: INCLUDE });
        if (existing) {
          // A retried declaration (lost answer) gives the same spill back to its author.
          if (existing.createdBy !== actor.userId || existing.siteId !== input.siteId) {
            throw idTaken();
          }
          return this.toView(actor, existing);
        }
      }
      const site = await this.requireReportingSite(tx, actor, input.siteId);
      const now = this.clock.now();
      const occurredAt = this.occurredAt(input.occurredAtLocal, site.timeZone, now);
      if (input.incidentId) await this.assertIncident(actor, site.id, input.incidentId);
      const id = clientId ?? uuidv7();
      const number = await this.numbering.next(tx, SPILL_RESOURCE, SPILL_NUMBER_DEFAULTS);
      try {
        await tx.spill.create({
          data: {
            id,
            tenantId: actor.tenantId,
            number,
            siteId: site.id,
            occurredAt,
            product: input.product,
            estimatedQuantity: input.estimatedQuantity,
            unit: input.unit,
            media: input.media,
            location: input.location ?? null,
            description: input.description ?? null,
            containmentMeasures: input.containmentMeasures ?? null,
            cleanupMeasures: input.cleanupMeasures ?? null,
            recoveredQuantity: input.recoveredQuantity ?? null,
            incidentId: input.incidentId ?? null,
            createdBy: actor.userId,
            // The database compares the time of the spill with this server time.
            createdAt: now,
          },
        });
      } catch (error) {
        if ((error as { code?: string }).code === UNIQUE_VIOLATION) throw idTaken();
        throw error;
      }
      await this.audit.record(tx, {
        action: 'spill.declared',
        resource: { type: SPILL_RESOURCE, id },
        metadata: {
          number,
          siteId: site.id,
          estimatedQuantity: input.estimatedQuantity,
          unit: input.unit,
          media: input.media.join(','),
          incidentId: input.incidentId ?? null,
        },
      });
      // Its author may only declare (spill:report): the answer is built without the
      // visibility filter, the spill being theirs.
      return this.toView(actor, await this.requireRow(tx, id));
    });
  }

  /** Completes or corrects a spill until it is closed; the history names the fields. */
  update(actor: Actor, id: string, input: UpdateSpillRequest): Promise<SpillView> {
    return this.db.run(async (tx) => {
      const row = await this.requireManaged(tx, actor, id);
      if (row.status === 'CLOSED') throw closed();
      if (row.version !== input.version) throw stale();

      const current = valuesOf(row);
      const asked: Partial<Values> = {
        ...(input.occurredAtLocal !== undefined
          ? {
              occurredAt: this.occurredAt(
                input.occurredAtLocal,
                row.site.timeZone,
                row.createdAt,
              ).toISOString(),
            }
          : {}),
        ...(input.product !== undefined ? { product: input.product } : {}),
        ...(input.estimatedQuantity !== undefined
          ? { estimatedQuantity: input.estimatedQuantity }
          : {}),
        ...(input.unit !== undefined ? { unit: input.unit } : {}),
        ...(input.media !== undefined ? { media: [...input.media].sort().join(',') } : {}),
        ...(input.location !== undefined ? { location: input.location } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.containmentMeasures !== undefined
          ? { containmentMeasures: input.containmentMeasures }
          : {}),
        ...(input.cleanupMeasures !== undefined ? { cleanupMeasures: input.cleanupMeasures } : {}),
        ...(input.recoveredQuantity !== undefined
          ? { recoveredQuantity: input.recoveredQuantity }
          : {}),
        ...(input.incidentId !== undefined ? { incidentId: input.incidentId } : {}),
      };
      const changes: Partial<Values> = {};
      for (const field of FIELDS) {
        const value = asked[field];
        if (value === undefined) continue;
        const same =
          field === 'estimatedQuantity' || field === 'recoveredQuantity'
            ? sameQuantity(value, current[field])
            : value === current[field];
        if (!same) changes[field] = value;
      }
      if (Object.keys(changes).length === 0) return this.toView(actor, row);
      if (changes.incidentId) await this.assertIncident(actor, row.siteId, changes.incidentId);

      // What the status reached required stays given (the database agrees).
      const next = { ...current, ...changes };
      const previous = PREVIOUS[row.status as SpillStatus];
      if (previous) {
        const missing = spillBlockers({
          status: previous,
          containmentMeasures: next.containmentMeasures,
          cleanupMeasures: next.cleanupMeasures,
          recoveredQuantity: next.recoveredQuantity,
        });
        if (missing.length > 0) throw blocked(missing);
      }

      const { count } = await tx.spill.updateMany({
        where: { id, version: input.version, status: row.status },
        data: {
          ...('occurredAt' in changes
            ? { occurredAt: new Date(changes.occurredAt as string) }
            : {}),
          ...(changes.product ? { product: changes.product } : {}),
          ...(changes.estimatedQuantity ? { estimatedQuantity: changes.estimatedQuantity } : {}),
          ...(changes.unit ? { unit: changes.unit } : {}),
          ...(input.media !== undefined && 'media' in changes ? { media: input.media } : {}),
          ...('location' in changes ? { location: changes.location ?? null } : {}),
          ...('description' in changes ? { description: changes.description ?? null } : {}),
          ...('containmentMeasures' in changes
            ? { containmentMeasures: changes.containmentMeasures ?? null }
            : {}),
          ...('cleanupMeasures' in changes
            ? { cleanupMeasures: changes.cleanupMeasures ?? null }
            : {}),
          ...('recoveredQuantity' in changes
            ? { recoveredQuantity: changes.recoveredQuantity ?? null }
            : {}),
          ...('incidentId' in changes ? { incidentId: changes.incidentId ?? null } : {}),
          version: { increment: 1 },
        },
      });
      if (count === 0) throw stale();
      const tracked = (['estimatedQuantity', 'unit', 'recoveredQuantity', 'incidentId'] as const)
        .filter((field) => field in changes)
        .map((field) => [field, { from: current[field], to: changes[field] ?? null }] as const);
      await this.audit.record(tx, {
        action: 'spill.updated',
        resource: { type: SPILL_RESOURCE, id },
        metadata: {
          number: row.number,
          fields: Object.keys(changes).join(','),
          ...Object.fromEntries(tracked),
        },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  transition(actor: Actor, id: string, input: SpillTransitionRequest): Promise<SpillView> {
    return this.db.run(async (tx) => {
      const row = await this.requireVisible(tx, actor, id);
      const rule = SPILL_WORKFLOW.authorize({
        from: row.status as SpillStatus,
        action: input.action,
        reason: input.reason,
        context: {},
        holds: (permission) => this.holds(actor, row, permission),
      });
      if (row.version !== input.version) throw stale();
      if (FORWARD.includes(input.action)) {
        const missing = blockersOf(row);
        if (missing.length > 0) throw blocked(missing);
      }
      const { count } = await tx.spill.updateMany({
        where: { id, version: row.version, status: row.status },
        data: {
          status: rule.to,
          statusReason: input.reason?.trim() ?? null,
          statusChangedAt: this.clock.now(),
          version: { increment: 1 },
        },
      });
      if (count !== 1) throw stale();
      await this.audit.record(
        tx,
        SPILL_WORKFLOW.auditEntry(rule, { type: SPILL_RESOURCE, id }, input.reason, {
          number: row.number,
          siteId: row.siteId,
        }),
      );
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  /**
   * A spill as the source of a corrective action: as the caller sees it, settled once
   * closed. Called inside the caller's unit of work.
   */
  actionSource(
    actor: Actor,
    id: string,
  ): Promise<{ id: string; number: string; siteId: string; settled: boolean }> {
    return this.db.run(async (tx) => {
      const row = await tx.spill.findFirst({
        where: { AND: [{ id }, spillsVisibleTo(actor)] },
        select: { id: true, number: true, siteId: true, status: true },
      });
      if (!row) throw spillNotFound();
      return {
        id: row.id,
        number: row.number,
        siteId: row.siteId,
        settled: row.status === 'CLOSED',
      };
    });
  }

  /** The spill as a PDF, with what the caller sees; audited. */
  async pdf(
    actor: Actor,
    id: string,
    params: PdfParams,
  ): Promise<{ number: string; content: Uint8Array }> {
    const read = await this.db.run(async (tx) => {
      const view = await this.toView(actor, await this.requireVisible(tx, actor, id));
      const history = await this.readHistory(tx, id);
      const photos = await tx.spillPhoto.findMany({
        where: { spillId: id, archivedAt: null },
        select: { caption: true, file: { select: { originalName: true } } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      const authorship = await pdfAuthorship(tx, actor);
      await this.audit.record(tx, pdfAuditEntry('spill', id, params));
      return {
        view,
        history,
        photos: photos.map((photo) => photo.caption ?? photo.file.originalName),
        authorship,
        now: this.clock.now(),
      };
    });
    const record = spillPdf(read.view, read.history, read.photos, pdfContext(params.locale), read);
    return { number: read.view.number, content: await renderRecordPdf(record) };
  }

  // ---------------------------------------------------------------- helpers

  private listWhere(actor: Actor, query: SpillListQuery): object {
    return {
      AND: [
        spillsVisibleTo(actor),
        query.status ? { status: query.status } : {},
        query.siteId ? { siteId: query.siteId } : {},
        query.medium ? { media: { has: query.medium } } : {},
        query.search
          ? {
              OR: ['number', 'product', 'location'].map((field) => ({
                [field]: { contains: query.search, mode: 'insensitive' },
              })),
            }
          : {},
      ],
    };
  }

  private async readHistory(tx: TenantTransaction, id: string): Promise<SpillHistoryEntry[]> {
    const events = await tx.auditEvent.findMany({
      where: { resourceType: SPILL_RESOURCE, resourceId: id },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
      include: { actor: { select: { email: true } } },
      take: HISTORY_LIMIT,
    });
    return events.map((event) => {
      const fields = (event.metadata as { fields?: unknown } | null)?.fields;
      return {
        id: event.id,
        occurredAt: event.occurredAt.toISOString(),
        action: event.action,
        actorEmail: event.actor?.email ?? null,
        fromStatus: event.fromStatus,
        toStatus: event.toStatus,
        reason: event.reason,
        changes: typeof fields === 'string' && fields ? fields.split(',') : [],
      };
    });
  }

  /** The time of the spill on the site's clocks: it exists, and is not after `limit`. */
  private occurredAt(local: string, timeZone: string, limit: Date): Date {
    const instant = zonedLocalToUtc(local, timeZone);
    if (!instant) {
      throw badTime('nonexistent_local_time', 'This time does not exist on the clocks of the site');
    }
    if (instant.getTime() > limit.getTime()) {
      throw badTime('future_date', 'A spill never happens after it is declared');
    }
    return instant;
  }

  private async assertIncident(actor: Actor, siteId: string, incidentId: string): Promise<void> {
    const found = await this.incidents.linkableOnSite(actor, siteId, [incidentId]);
    if (!found.has(incidentId)) throw invalidIncident();
  }

  holds(actor: Actor, row: { site: { id: string; companyId: string } }, permission: PermissionKey) {
    return actor.scopeOf(permission).coversSite(location(row.site));
  }

  async requireVisible(tx: TenantTransaction, actor: Actor, id: string): Promise<SpillRow> {
    const row = await tx.spill.findFirst({
      where: { AND: [{ id }, spillsVisibleTo(actor)] },
      include: INCLUDE,
    });
    if (!row) throw spillNotFound();
    return row;
  }

  private async requireRow(tx: TenantTransaction, id: string): Promise<SpillRow> {
    const row = await tx.spill.findUnique({ where: { id }, include: INCLUDE });
    if (!row) throw spillNotFound();
    return row;
  }

  /** Visible but not manageable: forbidden. Not visible: 404, like an unknown id. */
  private async requireManaged(tx: TenantTransaction, actor: Actor, id: string): Promise<SpillRow> {
    const row = await this.requireVisible(tx, actor, id);
    if (!this.holds(actor, row, MANAGE)) throw outsideScope();
    return row;
  }

  private async requireReportingSite(
    tx: TenantTransaction,
    actor: Actor,
    siteId: string,
  ): Promise<SiteRow> {
    const site = await tx.site.findFirst({ where: { id: siteId }, select: SITE.select });
    if (!site || !actor.scopeOf(REPORT).coversSite(location(site))) throw notFound('Site');
    if (site.archivedAt !== null) throw spillConflict('site_archived', 'The site is archived');
    return site;
  }

  private async toView(actor: Actor, row: SpillRow): Promise<SpillView> {
    const seen = row.incidentId
      ? await this.incidents.linkableOnSite(actor, row.siteId, [row.incidentId])
      : new Map<string, { id: string; number: string }>();
    const incident = row.incidentId ? (seen.get(row.incidentId) ?? null) : null;
    const status = row.status as SpillStatus;
    const blockers = blockersOf(row);
    return {
      ...toSummary(row),
      location: row.location,
      description: row.description,
      containmentMeasures: row.containmentMeasures,
      cleanupMeasures: row.cleanupMeasures,
      incident: incident ? { id: incident.id, number: incident.number } : null,
      incidentHidden: row.incidentId !== null && incident === null,
      statusReason: row.statusReason,
      statusChangedAt: row.statusChangedAt?.toISOString() ?? null,
      createdBy: row.creator,
      version: row.version,
      canManage: status !== 'CLOSED' && this.holds(actor, row, MANAGE),
      blockers,
      availableActions: SPILL_WORKFLOW.available(status, {}, (permission) =>
        this.holds(actor, row, permission),
      ).filter((action) => !FORWARD.includes(action) || blockers.length === 0),
      actionable: status !== 'CLOSED',
    };
  }
}

function valuesOf(row: SpillRow): Values {
  return {
    occurredAt: row.occurredAt.toISOString(),
    product: row.product,
    estimatedQuantity: row.estimatedQuantity.toString(),
    unit: row.unit,
    media: [...row.media].sort().join(','),
    location: row.location,
    description: row.description,
    containmentMeasures: row.containmentMeasures,
    cleanupMeasures: row.cleanupMeasures,
    recoveredQuantity: row.recoveredQuantity?.toString() ?? null,
    incidentId: row.incidentId,
  };
}

function blockersOf(row: SpillRow): SpillBlocker[] {
  return spillBlockers({
    status: row.status as SpillStatus,
    containmentMeasures: row.containmentMeasures,
    cleanupMeasures: row.cleanupMeasures,
    recoveredQuantity: row.recoveredQuantity?.toString() ?? null,
  });
}

export function toSite(site: Pick<SiteRow, 'id' | 'name' | 'timeZone' | 'company'>): SpillSite {
  return { id: site.id, name: site.name, timeZone: site.timeZone, companyName: site.company.name };
}

export function toSummary(row: SpillRow): SpillSummary {
  return {
    id: row.id,
    number: row.number,
    site: toSite(row.site),
    occurredAt: row.occurredAt.toISOString(),
    occurredAtLocal: utcToZonedLocal(row.occurredAt, row.site.timeZone),
    product: row.product,
    estimatedQuantity: row.estimatedQuantity.toString(),
    unit: row.unit as SpillUnit,
    media: row.media as SpillMedium[],
    recoveredQuantity: row.recoveredQuantity?.toString() ?? null,
    status: row.status as SpillStatus,
    createdAt: row.createdAt.toISOString(),
  };
}
