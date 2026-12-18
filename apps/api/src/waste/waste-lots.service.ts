import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type CreateWasteLotRequest,
  ERROR_CODES,
  isFutureDay,
  type LocalizedLabels,
  type Paginated,
  type PermissionKey,
  PERMISSIONS,
  todayIn,
  type UpdateWasteLotRequest,
  WASTE_LOT_NUMBER_DEFAULTS,
  type WasteLotFormOptions,
  type WasteLotHistoryEntry,
  type WasteLotListQuery,
  type WasteLotStatus,
  type WasteLotSummary,
  type WasteLotTransitionRequest,
  type WasteLotView,
  type WasteManifestStatus,
  type WasteSite,
  type WasteStock,
  type WasteStockQuery,
  type WasteTypeSummary,
  type WasteUnit,
  formatWasteQuantityUnits,
  wasteQuantityUnits,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { NumberingService } from '../numbering/numbering.service.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import { WasteTypesService, wasteConflict } from './waste-types.service.js';
import { WASTE_LOT_WORKFLOW } from './waste.workflow.js';
import type { IndicatorRecords, IndicatorScope } from '../common/indicator.js';

const READ = PERMISSIONS.WASTE_READ;
const MANAGE = PERMISSIONS.WASTE_MANAGE;
const UNIQUE_VIOLATION = 'P2002';
const OPTIONS_LIMIT = 500;
const HISTORY_LIMIT = 200;
const STOCK_LIMIT = 1000;
const RESOURCE = 'waste_lot';

const notFound = (what: string) => new AppException(ERROR_CODES.NOT_FOUND, `${what} not found`);
const outsideScope = () =>
  new AppException(ERROR_CODES.FORBIDDEN, 'This action is outside the scope of your role', {
    details: { reason: 'outside_scope' },
  });
const futureDate = () =>
  new AppException(
    ERROR_CODES.VALIDATION_FAILED,
    'A lot is never produced after the day it is recorded',
    { status: HttpStatus.BAD_REQUEST, details: { reason: 'future_date' } },
  );
const idTaken = () => wasteConflict('id_taken', 'This identifier is already used');
const stale = () => wasteConflict('stale_version', 'The lot was modified meanwhile; reload it');
const cancelled = () => wasteConflict('cancelled', 'A cancelled or removed lot changes no more');
const inManifest = () =>
  wasteConflict('in_manifest', 'The lot is in a removal manifest: take it out of the draft first');

const fromDay = (day: string) => new Date(`${day}T00:00:00.000Z`);
const toDay = (date: Date) => date.toISOString().slice(0, 10);

export const SITE = {
  select: {
    id: true,
    name: true,
    timeZone: true,
    companyId: true,
    archivedAt: true,
    company: { select: { name: true } },
  },
} as const;
export const TYPE = {
  select: { id: true, code: true, labels: true, hazardous: true, unit: true },
} as const;
/** The active removal manifest of a lot (lot P4-06), one at most. */
const ACTIVE_MANIFEST = {
  where: { releasedAt: null },
  select: { manifest: { select: { id: true, number: true, status: true } } },
  take: 1,
} as const;
export const LOT_INCLUDE = {
  site: SITE,
  type: TYPE,
  creator: { select: { id: true, email: true } },
  manifestLinks: ACTIVE_MANIFEST,
} as const;
const INCLUDE = LOT_INCLUDE;

export interface SiteRow {
  id: string;
  name: string;
  timeZone: string;
  companyId: string;
  archivedAt: Date | null;
  company: { name: string };
}

export interface TypeRow {
  id: string;
  code: string;
  labels: unknown;
  hazardous: boolean;
  unit: string;
}

export interface DecimalValue {
  toString(): string;
}

export interface LotRow {
  id: string;
  number: string;
  siteId: string;
  typeId: string;
  quantity: DecimalValue;
  producedOn: Date;
  storageLocation: string;
  notes: string | null;
  status: string;
  statusReason: string | null;
  statusChangedAt: Date | null;
  createdBy: string;
  createdAt: Date;
  version: number;
  site: SiteRow;
  type: TypeRow;
  creator: { id: string; email: string };
  manifestLinks: { manifest: { id: string; number: string; status: string } }[];
}

const location = (site: { id: string; companyId: string }) => ({
  id: site.id,
  companyId: site.companyId,
});

/** A lot is seen by whoever reads or manages the waste of its site. */
function visibleTo(actor: Actor): object {
  return {
    OR: [READ, MANAGE].map((permission) => ({
      site: { is: actor.scopeOf(permission).siteFilter() },
    })),
  };
}

const CORRECTABLE = ['typeId', 'quantity', 'producedOn', 'storageLocation', 'notes'] as const;
type Correctable = (typeof CORRECTABLE)[number];

/**
 * Register of produced waste (lot P4-05).
 *
 * A lot belongs to a site: whoever holds `waste:read` or `waste:manage` there sees it;
 * elsewhere it does not exist (404). `waste:manage` on the site records, corrects (with a
 * reason) and cancels (with a reason) a lot in stock. A lot is never produced after the
 * day it is recorded on its site calendar, never deleted, and cancelled it is frozen
 * (database trigger). Every write is audited in the same unit of work.
 */
@Injectable()
export class WasteLotsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly numbering: NumberingService,
    private readonly types: WasteTypesService,
  ) {}

  /**
   * Indicators (lot P4-10): the quantity of the lots of one waste type produced each month
   * on the sites of the scope, not cancelled, in the unit of the type. The production day
   * is already a day of the site calendar.
   */
  async quantityByMonthForIndicator(
    scope: IndicatorScope,
    filter: { wasteType: string },
  ): Promise<Map<string, number>> {
    if (scope.siteIds.length === 0) return new Map();
    return this.db.run(async (tx) => {
      const rows = await tx.$queryRaw<{ period: string; quantity: number }[]>`
        SELECT to_char(l.produced_on, 'YYYY-MM') AS period, sum(l.quantity)::float8 AS quantity
          FROM waste_lots l
          JOIN waste_types t ON t.tenant_id = l.tenant_id AND t.id = l.type_id
         WHERE l.site_id = ANY(${scope.siteIds}::uuid[])
           AND l.status <> 'CANCELLED'
           AND t.code = ${filter.wasteType}
           AND to_char(l.produced_on, 'YYYY-MM') BETWEEN ${scope.from} AND ${scope.to}
         GROUP BY 1`;
      return new Map(rows.map((row) => [row.period, row.quantity]));
    });
  }

  /** The lots `quantityByMonthForIndicator` adds up, oldest first, at most `limit`. */
  async recordsForIndicator(
    scope: IndicatorScope,
    filter: { wasteType: string },
    limit: number,
  ): Promise<IndicatorRecords> {
    if (scope.siteIds.length === 0) return { total: 0, items: [] };
    return this.db.run(async (tx) => {
      const rows = await tx.$queryRaw<
        {
          id: string;
          number: string;
          quantity: string;
          unit: string;
          status: string;
          site_code: string;
          time_zone: string;
          day: string;
          total: number;
        }[]
      >`
        SELECT l.id, l.number, l.quantity::text AS quantity, t.unit, l.status, s.code AS site_code,
               s.time_zone, to_char(l.produced_on, 'YYYY-MM-DD') AS day,
               (count(*) OVER ())::int AS total
          FROM waste_lots l
          JOIN waste_types t ON t.tenant_id = l.tenant_id AND t.id = l.type_id
          JOIN sites s ON s.tenant_id = l.tenant_id AND s.id = l.site_id
         WHERE l.site_id = ANY(${scope.siteIds}::uuid[])
           AND l.status <> 'CANCELLED'
           AND t.code = ${filter.wasteType}
           AND to_char(l.produced_on, 'YYYY-MM') BETWEEN ${scope.from} AND ${scope.to}
         ORDER BY l.produced_on, l.number
         LIMIT ${limit}`;
      return {
        total: rows[0]?.total ?? 0,
        items: rows.map((row) => ({
          type: 'WASTE_LOT' as const,
          id: row.id,
          number: row.number,
          title: `${formatWasteQuantityUnits(wasteQuantityUnits(row.quantity))} ${row.unit}`,
          status: row.status,
          siteCode: row.site_code,
          date: row.day,
          timeZone: row.time_zone,
        })),
      };
    });
  }

  list(actor: Actor, query: WasteLotListQuery): Promise<Paginated<WasteLotSummary>> {
    const where = this.listWhere(actor, query);
    return this.db.run(async (tx) => {
      const [rows, total] = await Promise.all([
        tx.wasteLot.findMany({
          where,
          include: INCLUDE,
          orderBy: [{ [query.sort]: query.order }, { number: query.order }, { id: 'asc' as const }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        tx.wasteLot.count({ where }),
      ]);
      return {
        items: rows.map((row) => toSummary(row)),
        page: query.page,
        pageSize: query.pageSize,
        total,
      };
    });
  }

  options(actor: Actor): Promise<WasteLotFormOptions> {
    const scope = actor.scopeOf(MANAGE);
    if (scope.isEmpty) return Promise.resolve({ sites: [], types: [] });
    return this.db.run(async (tx) => {
      const sites = await tx.site.findMany({
        where: { AND: [{ archivedAt: null }, scope.siteFilter()] },
        select: SITE.select,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: OPTIONS_LIMIT,
      });
      return { sites: sites.map(toSite), types: await this.types.active() };
    });
  }

  /** Lots in stock, summed exactly per site and type, within the caller's scope. */
  stock(actor: Actor, query: WasteStockQuery): Promise<WasteStock> {
    const where = {
      AND: [
        visibleTo(actor),
        { status: 'IN_STOCK' },
        query.siteId ? { siteId: query.siteId } : {},
        query.typeId ? { typeId: query.typeId } : {},
      ],
    };
    return this.db.run(async (tx) => {
      const groups = await tx.wasteLot.groupBy({
        by: ['siteId', 'typeId'],
        where,
        _sum: { quantity: true },
        _count: { _all: true },
        _min: { producedOn: true },
        orderBy: [{ siteId: 'asc' }, { typeId: 'asc' }],
        take: STOCK_LIMIT,
      });
      if (groups.length === 0) return { items: [] };
      const [sites, types] = await Promise.all([
        tx.site.findMany({
          where: { id: { in: [...new Set(groups.map((group) => group.siteId))] } },
          select: SITE.select,
        }),
        tx.wasteType.findMany({
          where: { id: { in: [...new Set(groups.map((group) => group.typeId))] } },
          select: TYPE.select,
        }),
      ]);
      const siteById = new Map(sites.map((site) => [site.id, toSite(site)]));
      const typeById = new Map(types.map((type) => [type.id, toType(type)]));
      const items = groups.flatMap((group) => {
        const site = siteById.get(group.siteId);
        const type = typeById.get(group.typeId);
        const sum = group._sum.quantity;
        const oldest = group._min.producedOn;
        if (!site || !type || !sum || !oldest) return [];
        return [
          {
            site,
            type,
            quantity: sum.toString(),
            lotCount: group._count._all,
            oldestProducedOn: toDay(oldest),
          },
        ];
      });
      items.sort(
        (a, b) => a.site.name.localeCompare(b.site.name) || a.type.code.localeCompare(b.type.code),
      );
      return { items };
    });
  }

  get(actor: Actor, id: string): Promise<WasteLotView> {
    return this.db.run(async (tx) => this.toView(actor, await this.requireVisible(tx, actor, id)));
  }

  history(actor: Actor, id: string): Promise<WasteLotHistoryEntry[]> {
    return this.db.run(async (tx) => {
      await this.requireVisible(tx, actor, id);
      const events = await tx.auditEvent.findMany({
        where: { resourceType: RESOURCE, resourceId: id },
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
    });
  }

  create(actor: Actor, input: CreateWasteLotRequest): Promise<WasteLotView> {
    const { id: clientId } = input;
    return this.db.run(async (tx) => {
      if (clientId) {
        const existing = await tx.wasteLot.findUnique({ where: { id: clientId } });
        if (existing) {
          // A retried creation (lost answer) gives the same lot back to its author.
          if (existing.createdBy !== actor.userId || existing.siteId !== input.siteId) {
            throw idTaken();
          }
          return this.toView(actor, await this.requireVisible(tx, actor, existing.id));
        }
      }
      const site = await this.requireManagedSite(tx, actor, input.siteId);
      await this.requireActiveType(tx, input.typeId);
      const now = this.clock.now();
      if (isFutureDay(input.producedOn, site.timeZone, now)) throw futureDate();
      const id = clientId ?? uuidv7();
      const number = await this.numbering.next(tx, RESOURCE, WASTE_LOT_NUMBER_DEFAULTS);
      try {
        await tx.wasteLot.create({
          data: {
            id,
            tenantId: actor.tenantId,
            number,
            siteId: site.id,
            typeId: input.typeId,
            quantity: input.quantity,
            producedOn: fromDay(input.producedOn),
            storageLocation: input.storageLocation,
            notes: input.notes ?? null,
            createdBy: actor.userId,
            // The database compares the day of production with this server time.
            createdAt: now,
          },
        });
      } catch (error) {
        if ((error as { code?: string }).code === UNIQUE_VIOLATION) throw idTaken();
        throw error;
      }
      await this.audit.record(tx, {
        action: 'waste_lot.created',
        resource: { type: RESOURCE, id },
        metadata: {
          number,
          siteId: site.id,
          typeId: input.typeId,
          quantity: input.quantity,
          producedOn: input.producedOn,
        },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  /** Correction of a lot in stock, with a reason; the history keeps before and after. */
  update(actor: Actor, id: string, input: UpdateWasteLotRequest): Promise<WasteLotView> {
    return this.db.run(async (tx) => {
      const row = await this.requireManaged(tx, actor, id);
      if (row.status !== 'IN_STOCK') throw cancelled();
      if (row.version !== input.version) throw stale();

      const current: Record<Correctable, string | null> = {
        typeId: row.typeId,
        quantity: row.quantity.toString(),
        producedOn: toDay(row.producedOn),
        storageLocation: row.storageLocation,
        notes: row.notes,
      };
      const changes: Partial<Record<Correctable, string | null>> = {};
      for (const field of CORRECTABLE) {
        const value = input[field];
        if (value === undefined) continue;
        const differs =
          field === 'quantity' && value !== null && current.quantity !== null
            ? wasteQuantityUnits(value) !== wasteQuantityUnits(current.quantity)
            : value !== current[field];
        if (differs) changes[field] = value;
      }
      if (Object.keys(changes).length === 0) return this.toView(actor, row);
      if (changes.typeId && row.manifestLinks.length > 0) throw inManifest();
      if (changes.typeId) await this.requireActiveType(tx, changes.typeId);
      // Never produced after the day it was recorded, on its site calendar.
      if (changes.producedOn && changes.producedOn > todayIn(row.site.timeZone, row.createdAt)) {
        throw futureDate();
      }

      const { count } = await tx.wasteLot.updateMany({
        where: { id, version: input.version, status: 'IN_STOCK' },
        data: {
          ...(changes.typeId ? { typeId: changes.typeId } : {}),
          ...(changes.quantity ? { quantity: changes.quantity } : {}),
          ...(changes.producedOn ? { producedOn: fromDay(changes.producedOn) } : {}),
          ...(changes.storageLocation ? { storageLocation: changes.storageLocation } : {}),
          ...('notes' in changes ? { notes: changes.notes ?? null } : {}),
          version: { increment: 1 },
        },
      });
      if (count === 0) throw stale();
      const tracked = (['typeId', 'quantity', 'producedOn'] as const).filter(
        (field) => field in changes,
      );
      await this.audit.record(tx, {
        action: 'waste_lot.corrected',
        resource: { type: RESOURCE, id },
        transition: { from: row.status, to: row.status, reason: input.reason },
        metadata: {
          number: row.number,
          fields: Object.keys(changes).join(','),
          ...Object.fromEntries(
            tracked.map((field) => [field, { from: current[field], to: changes[field] ?? null }]),
          ),
        },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  transition(actor: Actor, id: string, input: WasteLotTransitionRequest): Promise<WasteLotView> {
    return this.db.run(async (tx) => {
      const row = await this.requireVisible(tx, actor, id);
      const rule = WASTE_LOT_WORKFLOW.authorize({
        from: row.status as WasteLotStatus,
        action: input.action,
        reason: input.reason,
        context: {},
        holds: (permission) => this.holds(actor, row, permission),
      });
      if (row.version !== input.version) throw stale();
      if (row.manifestLinks.length > 0) throw inManifest();
      const { count } = await tx.wasteLot.updateMany({
        where: { id, version: row.version, status: row.status },
        data: {
          status: rule.to,
          statusReason: input.reason?.trim() ?? '',
          statusChangedAt: this.clock.now(),
          version: { increment: 1 },
        },
      });
      if (count !== 1) throw stale();
      await this.audit.record(
        tx,
        WASTE_LOT_WORKFLOW.auditEntry(rule, { type: RESOURCE, id }, input.reason, {
          number: row.number,
          siteId: row.siteId,
        }),
      );
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  // ---------------------------------------------------------------- helpers

  /** Shared by the list and, later, its export: a filter added here applies to both. */
  private listWhere(actor: Actor, query: WasteLotListQuery): object {
    return {
      AND: [
        visibleTo(actor),
        query.status ? { status: query.status } : {},
        query.siteId ? { siteId: query.siteId } : {},
        query.typeId ? { typeId: query.typeId } : {},
        query.unassigned ? { manifestLinks: { none: { releasedAt: null } } } : {},
        query.search
          ? {
              OR: ['number', 'storageLocation'].map((field) => ({
                [field]: { contains: query.search, mode: 'insensitive' },
              })),
            }
          : {},
      ],
    };
  }

  private holds(actor: Actor, row: LotRow, permission: PermissionKey): boolean {
    return actor.scopeOf(permission).coversSite(location(row.site));
  }

  private async requireVisible(tx: TenantTransaction, actor: Actor, id: string): Promise<LotRow> {
    const row = await tx.wasteLot.findFirst({
      where: { AND: [{ id }, visibleTo(actor)] },
      include: INCLUDE,
    });
    if (!row) throw notFound('Waste lot');
    return row;
  }

  /** Visible but not manageable: forbidden. Not visible: 404, like an unknown id. */
  private async requireManaged(tx: TenantTransaction, actor: Actor, id: string): Promise<LotRow> {
    const row = await this.requireVisible(tx, actor, id);
    if (!this.holds(actor, row, MANAGE)) throw outsideScope();
    return row;
  }

  private async requireManagedSite(
    tx: TenantTransaction,
    actor: Actor,
    siteId: string,
  ): Promise<SiteRow> {
    const site = await tx.site.findFirst({ where: { id: siteId }, select: SITE.select });
    if (!site || !actor.scopeOf(MANAGE).coversSite(location(site))) throw notFound('Site');
    if (site.archivedAt !== null) throw wasteConflict('site_archived', 'The site is archived');
    return site;
  }

  private async requireActiveType(tx: TenantTransaction, typeId: string): Promise<void> {
    const type = await tx.wasteType.findFirst({
      where: { id: typeId },
      select: { archivedAt: true },
    });
    if (!type) throw notFound('Waste type');
    if (type.archivedAt !== null) {
      throw wasteConflict('type_archived', 'The waste type is archived');
    }
  }

  private toView(actor: Actor, row: LotRow): WasteLotView {
    return {
      ...toSummary(row),
      notes: row.notes,
      statusReason: row.statusReason,
      statusChangedAt: row.statusChangedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      createdBy: row.creator,
      version: row.version,
      canManage: this.holds(actor, row, MANAGE),
      availableActions:
        row.manifestLinks.length > 0
          ? []
          : WASTE_LOT_WORKFLOW.available(row.status as WasteLotStatus, {}, (permission) =>
              this.holds(actor, row, permission),
            ),
    };
  }
}

export function toSite(site: Pick<SiteRow, 'id' | 'name' | 'timeZone' | 'company'>): WasteSite {
  return { id: site.id, name: site.name, timeZone: site.timeZone, companyName: site.company.name };
}

export function toType(type: TypeRow): WasteTypeSummary {
  return {
    id: type.id,
    code: type.code,
    labels: type.labels as Partial<LocalizedLabels>,
    hazardous: type.hazardous,
    unit: type.unit as WasteUnit,
  };
}

export function toSummary(row: LotRow): WasteLotSummary {
  const link = row.manifestLinks[0];
  return {
    id: row.id,
    number: row.number,
    site: toSite(row.site),
    type: toType(row.type),
    quantity: row.quantity.toString(),
    producedOn: toDay(row.producedOn),
    storageLocation: row.storageLocation,
    status: row.status as WasteLotStatus,
    manifest: link
      ? {
          id: link.manifest.id,
          number: link.manifest.number,
          status: link.manifest.status as WasteManifestStatus,
        }
      : null,
  };
}
