import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type CreateEquipmentCategoryRequest,
  EQUIPMENT_CATEGORIES_LIMIT,
  type EquipmentCategoryList,
  type EquipmentCategoryListQuery,
  type EquipmentCategoryView,
  type EquipmentErrorReason,
  ERROR_CODES,
  type LocalizedLabels,
  PERMISSIONS,
  type UpdateEquipmentCategoryRequest,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';

const MANAGE_CATEGORIES = PERMISSIONS.EQUIPMENT_CATEGORY_MANAGE;
const EQUIPMENT_PERMISSIONS = [PERMISSIONS.EQUIPMENT_READ, PERMISSIONS.EQUIPMENT_MANAGE] as const;
const UNIQUE_VIOLATION = 'P2002';
const RESOURCE = 'equipment_category';

const notFound = (what: string) => new AppException(ERROR_CODES.NOT_FOUND, `${what} not found`);
/** `reason` is a stable key the web application translates; `message` is for developers. */
export const equipmentConflict = (reason: EquipmentErrorReason, message: string) =>
  new AppException(ERROR_CODES.CONFLICT, message, {
    status: HttpStatus.CONFLICT,
    details: { reason },
  });

export interface EquipmentCategoryRow {
  id: string;
  code: string;
  labels: unknown;
  measuringInstrument: boolean;
  createdBy: string;
  version: number;
  createdAt: Date;
  archivedAt: Date | null;
}

export function toEquipmentCategoryView(row: EquipmentCategoryRow): EquipmentCategoryView {
  return {
    id: row.id,
    code: row.code,
    labels: row.labels as Partial<LocalizedLabels>,
    measuringInstrument: row.measuringInstrument,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

/**
 * Categories of equipment (lot P4-01): data of the tenant, configured with
 * `equipment-category:manage` on the whole tenant. Whoever deals with equipment somewhere
 * reads them; anyone else gets an empty list. The code and the instrument flag never
 * change and a category is never deleted (database trigger).
 */
@Injectable()
export class EquipmentCategoriesService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  list(actor: Actor, query: EquipmentCategoryListQuery): Promise<EquipmentCategoryList> {
    const canManage = actor.permissions.has(MANAGE_CATEGORIES);
    const reads = EQUIPMENT_PERMISSIONS.some((permission) => !actor.scopeOf(permission).isEmpty);
    // Filtered, not refused: whoever has nothing to do with equipment sees none.
    if (!canManage && !reads) return Promise.resolve({ items: [], canManage: false });
    const where =
      query.status === 'active'
        ? { archivedAt: null }
        : query.status === 'archived'
          ? { archivedAt: { not: null } }
          : {};
    return this.db.run(async (tx) => {
      const rows = await tx.equipmentCategory.findMany({
        where,
        orderBy: [{ code: 'asc' }, { id: 'asc' }],
        take: EQUIPMENT_CATEGORIES_LIMIT,
      });
      return { items: rows.map(toEquipmentCategoryView), canManage };
    });
  }

  /** Active categories, for registering equipment. Joins the caller's unit of work. */
  active(): Promise<EquipmentCategoryView[]> {
    return this.db.run(async (tx) => {
      const rows = await tx.equipmentCategory.findMany({
        where: { archivedAt: null },
        orderBy: [{ code: 'asc' }, { id: 'asc' }],
        take: EQUIPMENT_CATEGORIES_LIMIT,
      });
      return rows.map(toEquipmentCategoryView);
    });
  }

  create(actor: Actor, input: CreateEquipmentCategoryRequest): Promise<EquipmentCategoryView> {
    return this.db.run(async (tx) => {
      if (input.id) {
        const existing = await tx.equipmentCategory.findUnique({ where: { id: input.id } });
        if (existing) {
          // A retried creation (lost answer) gives the same category back to its author.
          if (existing.createdBy !== actor.userId || existing.code !== input.code) {
            throw equipmentConflict('id_taken', 'This identifier is already used');
          }
          return toEquipmentCategoryView(existing);
        }
      }
      if (await tx.equipmentCategory.findFirst({ where: { code: input.code } })) {
        throw equipmentConflict('category_code_taken', 'Another category has this code');
      }
      const id = input.id ?? uuidv7();
      try {
        await tx.equipmentCategory.create({
          data: {
            id,
            tenantId: actor.tenantId,
            code: input.code,
            labels: input.labels,
            measuringInstrument: input.measuringInstrument,
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        if ((error as { code?: string }).code === UNIQUE_VIOLATION) {
          throw equipmentConflict('category_code_taken', 'Another category has this code');
        }
        throw error;
      }
      await this.audit.record(tx, {
        action: 'equipment_category.created',
        resource: { type: RESOURCE, id },
        metadata: { code: input.code, measuringInstrument: input.measuringInstrument },
      });
      return toEquipmentCategoryView(await this.require(tx, id));
    });
  }

  update(
    _actor: Actor,
    id: string,
    input: UpdateEquipmentCategoryRequest,
  ): Promise<EquipmentCategoryView> {
    return this.db.run(async (tx) => {
      const row = await this.require(tx, id);
      if (row.archivedAt !== null) {
        throw equipmentConflict('archived', 'An archived category cannot be modified');
      }
      if (row.version !== input.version) throw this.stale();
      if (JSON.stringify(input.labels) === JSON.stringify(row.labels)) {
        return toEquipmentCategoryView(row);
      }
      const { count } = await tx.equipmentCategory.updateMany({
        where: { id, version: input.version, archivedAt: null },
        data: { labels: input.labels, version: { increment: 1 } },
      });
      if (count === 0) throw this.stale();
      await this.audit.record(tx, {
        action: 'equipment_category.updated',
        resource: { type: RESOURCE, id },
        metadata: { code: row.code, fields: 'labels' },
      });
      return toEquipmentCategoryView(await this.require(tx, id));
    });
  }

  archive(actor: Actor, id: string): Promise<EquipmentCategoryView> {
    return this.setArchived(actor, id, true);
  }

  restore(actor: Actor, id: string): Promise<EquipmentCategoryView> {
    return this.setArchived(actor, id, false);
  }

  private setArchived(actor: Actor, id: string, archived: boolean): Promise<EquipmentCategoryView> {
    return this.db.run(async (tx) => {
      const row = await this.require(tx, id);
      if ((row.archivedAt !== null) !== archived) {
        await tx.equipmentCategory.update({
          where: { id },
          data: archived
            ? { archivedAt: this.clock.now(), archivedBy: actor.userId, version: { increment: 1 } }
            : { archivedAt: null, archivedBy: null, version: { increment: 1 } },
        });
        await this.audit.record(tx, {
          action: archived ? 'equipment_category.archived' : 'equipment_category.restored',
          resource: { type: RESOURCE, id },
          transition: archived
            ? { from: 'ACTIVE', to: 'ARCHIVED' }
            : { from: 'ARCHIVED', to: 'ACTIVE' },
          metadata: { code: row.code },
        });
      }
      return toEquipmentCategoryView(await this.require(tx, id));
    });
  }

  private async require(tx: TenantTransaction, id: string): Promise<EquipmentCategoryRow> {
    const row = await tx.equipmentCategory.findUnique({ where: { id } });
    if (!row) throw notFound('Equipment category');
    return row;
  }

  private stale(): AppException {
    return equipmentConflict('stale_version', 'The category changed since it was read');
  }
}
