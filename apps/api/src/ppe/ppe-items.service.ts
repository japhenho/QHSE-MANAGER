import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type CreatePpeItemRequest,
  ERROR_CODES,
  type LocalizedLabels,
  type PpeErrorReason,
  PERMISSIONS,
  PPE_ITEMS_LIMIT,
  type PpeItemList,
  type PpeItemListQuery,
  type PpeItemView,
  type UpdatePpeItemRequest,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';

const MANAGE_ITEMS = PERMISSIONS.PPE_ITEM_MANAGE;
const PPE_PERMISSIONS = [PERMISSIONS.PPE_READ, PERMISSIONS.PPE_MANAGE] as const;
const UNIQUE_VIOLATION = 'P2002';
const RESOURCE = 'ppe_item';

const notFound = (what: string) => new AppException(ERROR_CODES.NOT_FOUND, `${what} not found`);
export const ppeConflict = (reason: PpeErrorReason, message: string) =>
  new AppException(ERROR_CODES.CONFLICT, message, {
    status: HttpStatus.CONFLICT,
    details: { reason },
  });

export interface PpeItemRow {
  id: string;
  code: string;
  labels: unknown;
  lifespanMonths: number | null;
  createdBy: string;
  version: number;
  createdAt: Date;
  archivedAt: Date | null;
}

export function toPpeItemView(row: PpeItemRow): PpeItemView {
  return {
    id: row.id,
    code: row.code,
    labels: row.labels as Partial<LocalizedLabels>,
    lifespanMonths: row.lifespanMonths,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

/**
 * Catalogue of PPE articles (lot P3-11): data of the tenant, configured with
 * `ppe-item:manage` on the whole tenant. Whoever deals with PPE somewhere reads it;
 * anyone else gets an empty list. The code never changes and an article is never deleted
 * (database trigger). A new lifespan applies to the next issues only.
 */
@Injectable()
export class PpeItemsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  list(actor: Actor, query: PpeItemListQuery): Promise<PpeItemList> {
    const canManage = actor.permissions.has(MANAGE_ITEMS);
    const reads = PPE_PERMISSIONS.some((permission) => !actor.scopeOf(permission).isEmpty);
    // Filtered, not refused: whoever has nothing to do with PPE sees none.
    if (!canManage && !reads) return Promise.resolve({ items: [], canManage: false });
    const where =
      query.status === 'active'
        ? { archivedAt: null }
        : query.status === 'archived'
          ? { archivedAt: { not: null } }
          : {};
    return this.db.run(async (tx) => {
      const rows = await tx.ppeItem.findMany({
        where,
        orderBy: [{ code: 'asc' }, { id: 'asc' }],
        take: PPE_ITEMS_LIMIT,
      });
      return { items: rows.map(toPpeItemView), canManage };
    });
  }

  /** Active articles, for issuing one. Joins the caller's unit of work. */
  active(): Promise<PpeItemView[]> {
    return this.db.run(async (tx) => {
      const rows = await tx.ppeItem.findMany({
        where: { archivedAt: null },
        orderBy: [{ code: 'asc' }, { id: 'asc' }],
        take: PPE_ITEMS_LIMIT,
      });
      return rows.map(toPpeItemView);
    });
  }

  create(actor: Actor, input: CreatePpeItemRequest): Promise<PpeItemView> {
    return this.db.run(async (tx) => {
      if (input.id) {
        const existing = await tx.ppeItem.findUnique({ where: { id: input.id } });
        if (existing) {
          // A retried creation (lost answer) gives the same article back to its author.
          if (existing.createdBy !== actor.userId || existing.code !== input.code) {
            throw ppeConflict('id_taken', 'This identifier is already used');
          }
          return toPpeItemView(existing);
        }
      }
      if (await tx.ppeItem.findFirst({ where: { code: input.code } })) {
        throw ppeConflict('item_code_taken', 'Another article has this code');
      }
      const id = input.id ?? uuidv7();
      try {
        await tx.ppeItem.create({
          data: {
            id,
            tenantId: actor.tenantId,
            code: input.code,
            labels: input.labels,
            lifespanMonths: input.lifespanMonths,
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        if ((error as { code?: string }).code === UNIQUE_VIOLATION) {
          throw ppeConflict('item_code_taken', 'Another article has this code');
        }
        throw error;
      }
      await this.audit.record(tx, {
        action: 'ppe_item.created',
        resource: { type: RESOURCE, id },
        metadata: { code: input.code, lifespanMonths: input.lifespanMonths },
      });
      return toPpeItemView(await this.require(tx, id));
    });
  }

  update(actor: Actor, id: string, input: UpdatePpeItemRequest): Promise<PpeItemView> {
    return this.db.run(async (tx) => {
      const row = await this.require(tx, id);
      if (row.archivedAt !== null) {
        throw ppeConflict('archived', 'An archived article cannot be modified');
      }
      if (row.version !== input.version) throw this.stale();
      const changes: { labels?: LocalizedLabels; lifespanMonths?: number | null } = {};
      if (
        input.labels !== undefined &&
        JSON.stringify(input.labels) !== JSON.stringify(row.labels)
      ) {
        changes.labels = input.labels;
      }
      if (input.lifespanMonths !== undefined && input.lifespanMonths !== row.lifespanMonths) {
        changes.lifespanMonths = input.lifespanMonths;
      }
      if (Object.keys(changes).length === 0) return toPpeItemView(row);
      const { count } = await tx.ppeItem.updateMany({
        where: { id, version: input.version, archivedAt: null },
        data: { ...changes, version: { increment: 1 } },
      });
      if (count === 0) throw this.stale();
      await this.audit.record(tx, {
        action: 'ppe_item.updated',
        resource: { type: RESOURCE, id },
        metadata: {
          code: row.code,
          fields: Object.keys(changes).join(','),
          ...(changes.lifespanMonths !== undefined
            ? { lifespanMonths: changes.lifespanMonths }
            : {}),
        },
      });
      return toPpeItemView(await this.require(tx, id));
    });
  }

  archive(actor: Actor, id: string): Promise<PpeItemView> {
    return this.setArchived(actor, id, true);
  }

  restore(actor: Actor, id: string): Promise<PpeItemView> {
    return this.setArchived(actor, id, false);
  }

  private setArchived(actor: Actor, id: string, archived: boolean): Promise<PpeItemView> {
    return this.db.run(async (tx) => {
      const row = await this.require(tx, id);
      if ((row.archivedAt !== null) !== archived) {
        await tx.ppeItem.update({
          where: { id },
          data: archived
            ? { archivedAt: this.clock.now(), archivedBy: actor.userId, version: { increment: 1 } }
            : { archivedAt: null, archivedBy: null, version: { increment: 1 } },
        });
        await this.audit.record(tx, {
          action: archived ? 'ppe_item.archived' : 'ppe_item.restored',
          resource: { type: RESOURCE, id },
          transition: archived
            ? { from: 'ACTIVE', to: 'ARCHIVED' }
            : { from: 'ARCHIVED', to: 'ACTIVE' },
          metadata: { code: row.code },
        });
      }
      return toPpeItemView(await this.require(tx, id));
    });
  }

  private async require(tx: TenantTransaction, id: string): Promise<PpeItemRow> {
    const row = await tx.ppeItem.findUnique({ where: { id } });
    if (!row) throw notFound('PPE article');
    return row;
  }

  private stale(): AppException {
    return ppeConflict('stale_version', 'The article changed since it was read');
  }
}
