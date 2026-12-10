import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type CreateEquipmentCheckTypeRequest,
  EQUIPMENT_CHECK_TYPES_LIMIT,
  type EquipmentCheckErrorReason,
  type EquipmentCheckKind,
  type EquipmentCheckTypeList,
  type EquipmentCheckTypeListQuery,
  type EquipmentCheckTypeView,
  ERROR_CODES,
  type LocalizedLabels,
  PERMISSIONS,
  type UpdateEquipmentCheckTypeRequest,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';

const MANAGE_TYPES = PERMISSIONS.EQUIPMENT_CHECK_TYPE_MANAGE;
const READERS = [
  PERMISSIONS.EQUIPMENT_READ,
  PERMISSIONS.EQUIPMENT_MANAGE,
  PERMISSIONS.EQUIPMENT_CHECK,
] as const;
const UNIQUE_VIOLATION = 'P2002';
const RESOURCE = 'equipment_check_type';

export const checkNotFound = (what: string) =>
  new AppException(ERROR_CODES.NOT_FOUND, `${what} not found`);
/** `reason` is a stable key the web application translates; `message` is for developers. */
export const checkConflict = (reason: EquipmentCheckErrorReason, message: string) =>
  new AppException(ERROR_CODES.CONFLICT, message, {
    status: HttpStatus.CONFLICT,
    details: { reason },
  });

export interface EquipmentCheckTypeRow {
  id: string;
  code: string;
  labels: unknown;
  kind: string;
  intervalMonths: number;
  createdBy: string;
  version: number;
  createdAt: Date;
  archivedAt: Date | null;
}

export function toCheckTypeView(row: EquipmentCheckTypeRow): EquipmentCheckTypeView {
  return {
    id: row.id,
    code: row.code,
    labels: row.labels as Partial<LocalizedLabels>,
    kind: row.kind as EquipmentCheckKind,
    intervalMonths: row.intervalMonths,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

/**
 * Types of periodic check (lot P4-02): data of the tenant, configured with
 * `equipment-check-type:manage` on the whole tenant. Whoever deals with equipment somewhere
 * reads them; anyone else gets an empty list. The code and the kind never change and a
 * type is never deleted (database trigger).
 */
@Injectable()
export class EquipmentCheckTypesService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  list(actor: Actor, query: EquipmentCheckTypeListQuery): Promise<EquipmentCheckTypeList> {
    const canManage = actor.permissions.has(MANAGE_TYPES);
    const reads = READERS.some((permission) => !actor.scopeOf(permission).isEmpty);
    // Filtered, not refused: whoever has nothing to do with equipment sees none.
    if (!canManage && !reads) return Promise.resolve({ items: [], canManage: false });
    const where =
      query.status === 'active'
        ? { archivedAt: null }
        : query.status === 'archived'
          ? { archivedAt: { not: null } }
          : {};
    return this.db.run(async (tx) => {
      const rows = await tx.equipmentCheckType.findMany({
        where,
        orderBy: [{ code: 'asc' }, { id: 'asc' }],
        take: EQUIPMENT_CHECK_TYPES_LIMIT,
      });
      return { items: rows.map(toCheckTypeView), canManage };
    });
  }

  /** Active types, for a new plan. Joins the caller's unit of work. */
  active(): Promise<EquipmentCheckTypeView[]> {
    return this.db.run(async (tx) => {
      const rows = await tx.equipmentCheckType.findMany({
        where: { archivedAt: null },
        orderBy: [{ code: 'asc' }, { id: 'asc' }],
        take: EQUIPMENT_CHECK_TYPES_LIMIT,
      });
      return rows.map(toCheckTypeView);
    });
  }

  create(actor: Actor, input: CreateEquipmentCheckTypeRequest): Promise<EquipmentCheckTypeView> {
    return this.db.run(async (tx) => {
      if (input.id) {
        const existing = await tx.equipmentCheckType.findUnique({ where: { id: input.id } });
        if (existing) {
          // A retried creation (lost answer) gives the same type back to its author.
          if (existing.createdBy !== actor.userId || existing.code !== input.code) {
            throw checkConflict('id_taken', 'This identifier is already used');
          }
          return toCheckTypeView(existing);
        }
      }
      if (await tx.equipmentCheckType.findFirst({ where: { code: input.code } })) {
        throw this.codeTaken();
      }
      const id = input.id ?? uuidv7();
      try {
        await tx.equipmentCheckType.create({
          data: {
            id,
            tenantId: actor.tenantId,
            code: input.code,
            labels: input.labels,
            kind: input.kind,
            intervalMonths: input.intervalMonths,
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        if ((error as { code?: string }).code === UNIQUE_VIOLATION) throw this.codeTaken();
        throw error;
      }
      await this.audit.record(tx, {
        action: 'equipment_check_type.created',
        resource: { type: RESOURCE, id },
        metadata: { code: input.code, kind: input.kind, intervalMonths: input.intervalMonths },
      });
      return toCheckTypeView(await this.require(tx, id));
    });
  }

  update(
    _actor: Actor,
    id: string,
    input: UpdateEquipmentCheckTypeRequest,
  ): Promise<EquipmentCheckTypeView> {
    return this.db.run(async (tx) => {
      const row = await this.require(tx, id);
      if (row.archivedAt !== null) {
        throw checkConflict('check_type_archived', 'An archived type cannot be modified');
      }
      if (row.version !== input.version) throw this.stale();
      const changes: { labels?: LocalizedLabels; intervalMonths?: number } = {};
      if (input.labels && JSON.stringify(input.labels) !== JSON.stringify(row.labels)) {
        changes.labels = input.labels;
      }
      if (input.intervalMonths !== undefined && input.intervalMonths !== row.intervalMonths) {
        changes.intervalMonths = input.intervalMonths;
      }
      if (Object.keys(changes).length === 0) return toCheckTypeView(row);
      const { count } = await tx.equipmentCheckType.updateMany({
        where: { id, version: input.version, archivedAt: null },
        data: { ...changes, version: { increment: 1 } },
      });
      if (count === 0) throw this.stale();
      await this.audit.record(tx, {
        action: 'equipment_check_type.updated',
        resource: { type: RESOURCE, id },
        metadata: {
          code: row.code,
          fields: Object.keys(changes).join(','),
          ...(changes.intervalMonths !== undefined
            ? { intervalMonths: changes.intervalMonths }
            : {}),
        },
      });
      return toCheckTypeView(await this.require(tx, id));
    });
  }

  archive(actor: Actor, id: string): Promise<EquipmentCheckTypeView> {
    return this.setArchived(actor, id, true);
  }

  restore(actor: Actor, id: string): Promise<EquipmentCheckTypeView> {
    return this.setArchived(actor, id, false);
  }

  private setArchived(
    actor: Actor,
    id: string,
    archived: boolean,
  ): Promise<EquipmentCheckTypeView> {
    return this.db.run(async (tx) => {
      const row = await this.require(tx, id);
      if ((row.archivedAt !== null) !== archived) {
        await tx.equipmentCheckType.update({
          where: { id },
          data: archived
            ? { archivedAt: this.clock.now(), archivedBy: actor.userId, version: { increment: 1 } }
            : { archivedAt: null, archivedBy: null, version: { increment: 1 } },
        });
        await this.audit.record(tx, {
          action: archived ? 'equipment_check_type.archived' : 'equipment_check_type.restored',
          resource: { type: RESOURCE, id },
          transition: archived
            ? { from: 'ACTIVE', to: 'ARCHIVED' }
            : { from: 'ARCHIVED', to: 'ACTIVE' },
          metadata: { code: row.code },
        });
      }
      return toCheckTypeView(await this.require(tx, id));
    });
  }

  private async require(tx: TenantTransaction, id: string): Promise<EquipmentCheckTypeRow> {
    const row = await tx.equipmentCheckType.findUnique({ where: { id } });
    if (!row) throw checkNotFound('Check type');
    return row;
  }

  private codeTaken(): AppException {
    return checkConflict('check_type_code_taken', 'Another type of check has this code');
  }

  private stale(): AppException {
    return checkConflict('stale_version', 'The type of check changed since it was read');
  }
}
