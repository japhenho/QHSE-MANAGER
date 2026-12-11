import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  type CreateEquipmentRequest,
  EQUIPMENT_NUMBER_DEFAULTS,
  type EquipmentFormOptions,
  type EquipmentHistoryEntry,
  type EquipmentListQuery,
  type EquipmentStatus,
  type EquipmentSummary,
  type EquipmentTransitionRequest,
  type EquipmentView,
  ERROR_CODES,
  type LocalizedLabels,
  type Paginated,
  type PermissionKey,
  PERMISSIONS,
  type RegenerateEquipmentLabelRequest,
  type UpdateEquipmentRequest,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { NumberingService } from '../numbering/numbering.service.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import { EquipmentCategoriesService, equipmentConflict } from './equipment-categories.service.js';
import { EQUIPMENT_WORKFLOW } from './equipment.workflow.js';

const READ = PERMISSIONS.EQUIPMENT_READ;
const MANAGE = PERMISSIONS.EQUIPMENT_MANAGE;
const UNIQUE_VIOLATION = 'P2002';
const OPTIONS_LIMIT = 500;
const HISTORY_LIMIT = 200;
const RESOURCE = 'equipment';

const notFound = (what: string) => new AppException(ERROR_CODES.NOT_FOUND, `${what} not found`);
const outsideScope = () =>
  new AppException(ERROR_CODES.FORBIDDEN, 'This action is outside the scope of your role', {
    details: { reason: 'outside_scope' },
  });
const idTaken = () => equipmentConflict('id_taken', 'This identifier is already used');
const stale = () =>
  equipmentConflict('stale_version', 'The equipment was modified meanwhile; reload it');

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
const INCLUDE = {
  site: SITE,
  category: { select: { id: true, code: true, labels: true, measuringInstrument: true } },
  creator: { select: { id: true, email: true } },
} as const;

interface SiteRow {
  id: string;
  name: string;
  timeZone: string;
  companyId: string;
  archivedAt: Date | null;
  company: { name: string };
}

interface EquipmentRow {
  id: string;
  number: string;
  siteId: string;
  categoryId: string;
  name: string;
  criticality: string;
  manufacturer: string | null;
  model: string | null;
  serialNumber: string | null;
  location: string | null;
  status: string;
  statusReason: string | null;
  statusChangedAt: Date | null;
  label: string;
  createdBy: string;
  createdAt: Date;
  version: number;
  site: SiteRow;
  category: { id: string; code: string; labels: unknown; measuringInstrument: boolean };
  creator: { id: string; email: string };
}

const location = (site: { id: string; companyId: string }) => ({
  id: site.id,
  companyId: site.companyId,
});

/** A piece of equipment is seen by whoever reads or manages the equipment of its site. */
export function visibleTo(actor: Actor): object {
  return {
    OR: [READ, MANAGE].map((permission) => ({
      site: { is: actor.scopeOf(permission).siteFilter() },
    })),
  };
}

const TEXT_FIELDS = ['manufacturer', 'model', 'serialNumber', 'location'] as const;

/**
 * Register of critical equipment (lot P4-01).
 *
 * A piece of equipment belongs to a site: whoever holds `equipment:read` or
 * `equipment:manage` there sees it; elsewhere it does not exist (404).
 * `equipment:manage` on the site registers, edits and changes its status; moving it to
 * another site needs the permission on both. It is never deleted, and decommissioned it
 * is frozen (database trigger). Every write is audited.
 */
@Injectable()
export class EquipmentService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly numbering: NumberingService,
    private readonly categories: EquipmentCategoriesService,
  ) {}

  list(actor: Actor, query: EquipmentListQuery): Promise<Paginated<EquipmentSummary>> {
    const where = {
      AND: [
        visibleTo(actor),
        // Decommissioned equipment shows only when asked for.
        query.status ? { status: query.status } : { status: { not: 'DECOMMISSIONED' } },
        query.siteId ? { siteId: query.siteId } : {},
        query.categoryId ? { categoryId: query.categoryId } : {},
        query.criticality ? { criticality: query.criticality } : {},
        query.search
          ? {
              OR: ['name', 'number', 'serialNumber', 'location'].map((field) => ({
                [field]: { contains: query.search, mode: 'insensitive' },
              })),
            }
          : {},
      ],
    };
    return this.db.run(async (tx) => {
      const [rows, total] = await Promise.all([
        tx.equipment.findMany({
          where,
          include: INCLUDE,
          orderBy: [{ [query.sort]: query.order }, { id: 'asc' as const }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        tx.equipment.count({ where }),
      ]);
      return {
        items: rows.map((row) => toSummary(row)),
        page: query.page,
        pageSize: query.pageSize,
        total,
      };
    });
  }

  options(actor: Actor): Promise<EquipmentFormOptions> {
    const scope = actor.scopeOf(MANAGE);
    if (scope.isEmpty) return Promise.resolve({ sites: [], categories: [] });
    return this.db.run(async (tx) => {
      const sites = await tx.site.findMany({
        where: { AND: [{ archivedAt: null }, scope.siteFilter()] },
        select: { id: true, name: true, timeZone: true, company: { select: { name: true } } },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: OPTIONS_LIMIT,
      });
      return {
        sites: sites.map((site) => ({
          id: site.id,
          name: site.name,
          timeZone: site.timeZone,
          companyName: site.company.name,
        })),
        categories: await this.categories.active(),
      };
    });
  }

  get(actor: Actor, id: string): Promise<EquipmentView> {
    return this.db.run(async (tx) => this.toView(actor, await this.requireVisible(tx, actor, id)));
  }

  history(actor: Actor, id: string): Promise<EquipmentHistoryEntry[]> {
    return this.db.run(async (tx) => {
      await this.requireVisible(tx, actor, id);
      const events = await tx.auditEvent.findMany({
        where: { resourceType: RESOURCE, resourceId: id },
        orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
        include: { actor: { select: { email: true } } },
        take: HISTORY_LIMIT,
      });
      return events.map((event) => ({
        id: event.id,
        occurredAt: event.occurredAt.toISOString(),
        action: event.action,
        actorEmail: event.actor?.email ?? null,
        fromStatus: event.fromStatus,
        toStatus: event.toStatus,
        reason: event.reason,
      }));
    });
  }

  create(actor: Actor, input: CreateEquipmentRequest): Promise<EquipmentView> {
    const { id: clientId } = input;
    return this.db.run(async (tx) => {
      if (clientId) {
        const existing = await tx.equipment.findUnique({ where: { id: clientId } });
        if (existing) {
          // A retried creation (lost answer) gives the same equipment back to its author.
          if (existing.createdBy !== actor.userId || existing.name !== input.name) {
            throw idTaken();
          }
          return this.toView(actor, await this.requireVisible(tx, actor, existing.id));
        }
      }
      const site = await this.requireManagedSite(tx, actor, input.siteId);
      await this.requireCategory(tx, input.categoryId);
      const id = clientId ?? uuidv7();
      const number = await this.numbering.next(tx, RESOURCE, EQUIPMENT_NUMBER_DEFAULTS);
      try {
        await tx.equipment.create({
          data: {
            id,
            tenantId: actor.tenantId,
            number,
            siteId: site.id,
            categoryId: input.categoryId,
            name: input.name,
            criticality: input.criticality,
            manufacturer: input.manufacturer ?? null,
            model: input.model ?? null,
            serialNumber: input.serialNumber ?? null,
            location: input.location ?? null,
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        if ((error as { code?: string }).code === UNIQUE_VIOLATION) throw idTaken();
        throw error;
      }
      await this.audit.record(tx, {
        action: 'equipment.created',
        resource: { type: RESOURCE, id },
        metadata: {
          number,
          siteId: site.id,
          categoryId: input.categoryId,
          criticality: input.criticality,
        },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  update(actor: Actor, id: string, input: UpdateEquipmentRequest): Promise<EquipmentView> {
    return this.db.run(async (tx) => {
      const row = await this.requireManaged(tx, actor, id);
      if (row.status === 'DECOMMISSIONED') {
        throw equipmentConflict('decommissioned', 'Decommissioned equipment changes no more');
      }
      if (row.version !== input.version) throw stale();

      const changes: Partial<
        Record<'siteId' | 'categoryId' | 'name' | 'criticality', string> &
          Record<(typeof TEXT_FIELDS)[number], string | null>
      > = {};
      for (const field of ['siteId', 'categoryId', 'name', 'criticality'] as const) {
        const value = input[field];
        if (value !== undefined && value !== row[field]) changes[field] = value;
      }
      for (const field of TEXT_FIELDS) {
        const value = input[field];
        if (value !== undefined && value !== row[field]) changes[field] = value;
      }
      if (Object.keys(changes).length === 0) return this.toView(actor, row);
      if (changes.siteId !== undefined) await this.requireManagedSite(tx, actor, changes.siteId);
      if (changes.categoryId !== undefined) await this.requireCategory(tx, changes.categoryId);

      const { count } = await tx.equipment.updateMany({
        where: { id, version: input.version, status: { not: 'DECOMMISSIONED' } },
        data: { ...changes, version: { increment: 1 } },
      });
      if (count === 0) throw stale();
      await this.audit.record(tx, {
        action: 'equipment.updated',
        resource: { type: RESOURCE, id },
        metadata: {
          number: row.number,
          fields: Object.keys(changes).join(','),
          ...(changes.siteId !== undefined
            ? { fromSiteId: row.siteId, siteId: changes.siteId }
            : {}),
          ...(changes.categoryId !== undefined ? { categoryId: changes.categoryId } : {}),
          ...(changes.criticality !== undefined ? { criticality: changes.criticality } : {}),
        },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  transition(actor: Actor, id: string, input: EquipmentTransitionRequest): Promise<EquipmentView> {
    return this.db.run(async (tx) => {
      const row = await this.requireVisible(tx, actor, id);
      const rule = EQUIPMENT_WORKFLOW.authorize({
        from: row.status as EquipmentStatus,
        action: input.action,
        reason: input.reason,
        context: {},
        holds: (permission) => this.holds(actor, row, permission),
      });
      if (row.version !== input.version) throw stale();
      const reason = input.reason?.trim() ?? '';
      const { count } = await tx.equipment.updateMany({
        where: { id, version: row.version, status: row.status },
        data: {
          status: rule.to,
          statusReason: reason,
          statusChangedAt: this.clock.now(),
          version: { increment: 1 },
        },
      });
      if (count !== 1) throw stale();
      await this.audit.record(
        tx,
        EQUIPMENT_WORKFLOW.auditEntry(rule, { type: RESOURCE, id }, input.reason, {
          number: row.number,
          siteId: row.siteId,
        }),
      );
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  /**
   * A new random label (lot P4-04), with a reason: the former one leads nowhere any
   * more. Decommissioned equipment keeps its label (frozen). Audited on the equipment.
   */
  regenerateLabel(
    actor: Actor,
    id: string,
    input: RegenerateEquipmentLabelRequest,
  ): Promise<EquipmentView> {
    return this.db.run(async (tx) => {
      const row = await this.requireManaged(tx, actor, id);
      if (row.status === 'DECOMMISSIONED') {
        throw equipmentConflict('decommissioned', 'Decommissioned equipment changes no more');
      }
      if (row.version !== input.version) throw stale();
      const { count } = await tx.equipment.updateMany({
        where: { id, version: input.version, status: { not: 'DECOMMISSIONED' } },
        data: { label: randomBytes(16).toString('base64url'), version: { increment: 1 } },
      });
      if (count === 0) throw stale();
      // The label is kept out of the audit log: it is printed, not recorded.
      await this.audit.record(tx, {
        action: 'equipment.label_regenerated',
        resource: { type: RESOURCE, id },
        transition: { from: row.status, to: row.status, reason: input.reason },
        metadata: { number: row.number },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  // ---------------------------------------------------------------- helpers

  private holds(actor: Actor, row: EquipmentRow, permission: PermissionKey): boolean {
    return actor.scopeOf(permission).coversSite(location(row.site));
  }

  private async requireVisible(
    tx: TenantTransaction,
    actor: Actor,
    id: string,
  ): Promise<EquipmentRow> {
    const row = await tx.equipment.findFirst({
      where: { AND: [{ id }, visibleTo(actor)] },
      include: INCLUDE,
    });
    if (!row) throw notFound('Equipment');
    return row;
  }

  /** Visible but not manageable: forbidden. Not visible: 404, like an unknown id. */
  private async requireManaged(
    tx: TenantTransaction,
    actor: Actor,
    id: string,
  ): Promise<EquipmentRow> {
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
    if (site.archivedAt !== null) {
      throw equipmentConflict('site_archived', 'The site is archived');
    }
    return site;
  }

  private async requireCategory(tx: TenantTransaction, categoryId: string): Promise<void> {
    const category = await tx.equipmentCategory.findFirst({
      where: { id: categoryId },
      select: { archivedAt: true },
    });
    if (!category) throw notFound('Equipment category');
    if (category.archivedAt !== null) {
      throw equipmentConflict('category_archived', 'The category is archived');
    }
  }

  private toView(actor: Actor, row: EquipmentRow): EquipmentView {
    const canManage = this.holds(actor, row, MANAGE);
    return {
      ...toSummary(row),
      manufacturer: row.manufacturer,
      model: row.model,
      serialNumber: row.serialNumber,
      statusReason: row.statusReason,
      statusChangedAt: row.statusChangedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      createdBy: row.creator,
      version: row.version,
      label: row.label,
      canManage,
      availableActions: EQUIPMENT_WORKFLOW.available(
        row.status as EquipmentStatus,
        {},
        (permission) => this.holds(actor, row, permission),
      ),
    };
  }
}

function toSummary(row: EquipmentRow): EquipmentSummary {
  return {
    id: row.id,
    number: row.number,
    name: row.name,
    site: {
      id: row.site.id,
      name: row.site.name,
      timeZone: row.site.timeZone,
      companyName: row.site.company.name,
    },
    category: {
      id: row.category.id,
      code: row.category.code,
      labels: row.category.labels as Partial<LocalizedLabels>,
      measuringInstrument: row.category.measuringInstrument,
    },
    criticality: row.criticality as EquipmentSummary['criticality'],
    status: row.status as EquipmentStatus,
    location: row.location,
  };
}
