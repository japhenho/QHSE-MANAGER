import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type CreateConsumptionItemRequest,
  CONSUMPTION_ITEMS_LIMIT,
  type ConsumptionErrorReason,
  type ConsumptionItemList,
  type ConsumptionItemListQuery,
  type ConsumptionItemView,
  ERROR_CODES,
  type LocalizedLabels,
  PERMISSIONS,
  type UpdateConsumptionItemRequest,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';

const MANAGE_ITEMS = PERMISSIONS.CONSUMPTION_ITEM_MANAGE;
const CONSUMPTION_PERMISSIONS = [
  PERMISSIONS.CONSUMPTION_READ,
  PERMISSIONS.CONSUMPTION_MANAGE,
  PERMISSIONS.CONSUMPTION_VALIDATE,
] as const;
const UNIQUE_VIOLATION = 'P2002';
const RESOURCE = 'consumption_item';

export const consumptionNotFound = (what: string) =>
  new AppException(ERROR_CODES.NOT_FOUND, `${what} not found`);
const notFound = consumptionNotFound;
/** `reason` is a stable key the web application translates; `message` is for developers. */
export const consumptionConflict = (reason: ConsumptionErrorReason, message: string) =>
  new AppException(ERROR_CODES.CONFLICT, message, {
    status: HttpStatus.CONFLICT,
    details: { reason },
  });

export interface ConsumptionItemRow {
  id: string;
  code: string;
  labels: unknown;
  unit: string;
  createdBy: string;
  version: number;
  createdAt: Date;
  archivedAt: Date | null;
}

export function toConsumptionItemView(row: ConsumptionItemRow): ConsumptionItemView {
  return {
    id: row.id,
    code: row.code,
    labels: row.labels as Partial<LocalizedLabels>,
    unit: row.unit,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Consumption items (lot P4-09, D-18 provisional option A): data of the tenant,
 * configured with `consumption-item:manage` on the whole tenant; no nomenclature and no
 * emission factor in the code. Whoever deals with consumptions somewhere reads them;
 * anyone else gets an empty list. The code and the unit never change and an item is never
 * deleted (database trigger).
 */
@Injectable()
export class ConsumptionItemsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  /** The codes among `codes` that name no item of the tenant (archived ones exist). */
  async unknownCodes(codes: readonly string[]): Promise<string[]> {
    if (codes.length === 0) return [];
    const known = await this.db.run((tx) =>
      tx.consumptionItem.findMany({ where: { code: { in: [...codes] } }, select: { code: true } }),
    );
    return codes.filter((code) => !known.some((item) => item.code === code));
  }

  list(actor: Actor, query: ConsumptionItemListQuery): Promise<ConsumptionItemList> {
    const canManage = actor.permissions.has(MANAGE_ITEMS);
    const reads = CONSUMPTION_PERMISSIONS.some((permission) => !actor.scopeOf(permission).isEmpty);
    // Filtered, not refused: whoever has nothing to do with consumptions sees none.
    if (!canManage && !reads) return Promise.resolve({ items: [], canManage: false });
    const where =
      query.status === 'active'
        ? { archivedAt: null }
        : query.status === 'archived'
          ? { archivedAt: { not: null } }
          : {};
    return this.db.run(async (tx) => {
      const rows = await tx.consumptionItem.findMany({
        where,
        orderBy: [{ code: 'asc' }, { id: 'asc' }],
        take: CONSUMPTION_ITEMS_LIMIT,
      });
      return { items: rows.map(toConsumptionItemView), canManage };
    });
  }

  create(actor: Actor, input: CreateConsumptionItemRequest): Promise<ConsumptionItemView> {
    return this.db.run(async (tx) => {
      if (input.id) {
        const existing = await tx.consumptionItem.findUnique({ where: { id: input.id } });
        if (existing) {
          // A retried creation (lost answer) gives the same item back to its author.
          if (existing.createdBy !== actor.userId || existing.code !== input.code) {
            throw consumptionConflict('id_taken', 'This identifier is already used');
          }
          return toConsumptionItemView(existing);
        }
      }
      if (await tx.consumptionItem.findFirst({ where: { code: input.code } })) {
        throw consumptionConflict('item_code_taken', 'Another item has this code');
      }
      const id = input.id ?? uuidv7();
      try {
        await tx.consumptionItem.create({
          data: {
            id,
            tenantId: actor.tenantId,
            code: input.code,
            labels: input.labels,
            unit: input.unit,
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        if ((error as { code?: string }).code === UNIQUE_VIOLATION) {
          throw consumptionConflict('item_code_taken', 'Another item has this code');
        }
        throw error;
      }
      await this.audit.record(tx, {
        action: 'consumption_item.created',
        resource: { type: RESOURCE, id },
        metadata: { code: input.code, unit: input.unit },
      });
      return toConsumptionItemView(await this.require(tx, id));
    });
  }

  update(
    _actor: Actor,
    id: string,
    input: UpdateConsumptionItemRequest,
  ): Promise<ConsumptionItemView> {
    return this.db.run(async (tx) => {
      const row = await this.require(tx, id);
      if (row.archivedAt !== null) {
        throw consumptionConflict('item_archived', 'An archived item cannot be modified');
      }
      if (row.version !== input.version) throw this.stale();
      if (same(input.labels, row.labels)) return toConsumptionItemView(row);
      const data = { labels: input.labels };
      const { count } = await tx.consumptionItem.updateMany({
        where: { id, version: input.version, archivedAt: null },
        data: { ...data, version: { increment: 1 } },
      });
      if (count === 0) throw this.stale();
      await this.audit.record(tx, {
        action: 'consumption_item.updated',
        resource: { type: RESOURCE, id },
        metadata: { code: row.code, fields: 'labels' },
      });
      return toConsumptionItemView(await this.require(tx, id));
    });
  }

  archive(actor: Actor, id: string): Promise<ConsumptionItemView> {
    return this.setArchived(actor, id, true);
  }

  restore(actor: Actor, id: string): Promise<ConsumptionItemView> {
    return this.setArchived(actor, id, false);
  }

  private setArchived(actor: Actor, id: string, archived: boolean): Promise<ConsumptionItemView> {
    return this.db.run(async (tx) => {
      const row = await this.require(tx, id);
      if ((row.archivedAt !== null) !== archived) {
        await tx.consumptionItem.update({
          where: { id },
          data: archived
            ? { archivedAt: this.clock.now(), archivedBy: actor.userId, version: { increment: 1 } }
            : { archivedAt: null, archivedBy: null, version: { increment: 1 } },
        });
        await this.audit.record(tx, {
          action: archived ? 'consumption_item.archived' : 'consumption_item.restored',
          resource: { type: RESOURCE, id },
          transition: archived
            ? { from: 'ACTIVE', to: 'ARCHIVED' }
            : { from: 'ARCHIVED', to: 'ACTIVE' },
          metadata: { code: row.code },
        });
      }
      return toConsumptionItemView(await this.require(tx, id));
    });
  }

  private async require(tx: TenantTransaction, id: string): Promise<ConsumptionItemRow> {
    const row = await tx.consumptionItem.findUnique({ where: { id } });
    if (!row) throw notFound('Consumption item');
    return row;
  }

  private stale(): AppException {
    return consumptionConflict('stale_version', 'The item changed since it was read');
  }
}
