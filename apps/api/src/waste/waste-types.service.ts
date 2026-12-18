import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type CreateWasteTypeRequest,
  ERROR_CODES,
  type LocalizedLabels,
  PERMISSIONS,
  type UpdateWasteTypeRequest,
  WASTE_TYPES_LIMIT,
  type WasteErrorReason,
  type WasteRoute,
  type WasteTypeList,
  type WasteTypeListQuery,
  type WasteTypeView,
  type WasteUnit,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';

const MANAGE_TYPES = PERMISSIONS.WASTE_TYPE_MANAGE;
const WASTE_PERMISSIONS = [PERMISSIONS.WASTE_READ, PERMISSIONS.WASTE_MANAGE] as const;
const UNIQUE_VIOLATION = 'P2002';
const RESOURCE = 'waste_type';

const notFound = (what: string) => new AppException(ERROR_CODES.NOT_FOUND, `${what} not found`);
/** `reason` is a stable key the web application translates; `message` is for developers. */
export const wasteConflict = (reason: WasteErrorReason, message: string) =>
  new AppException(ERROR_CODES.CONFLICT, message, {
    status: HttpStatus.CONFLICT,
    details: { reason },
  });

export interface WasteTypeRow {
  id: string;
  code: string;
  labels: unknown;
  hazardous: boolean;
  unit: string;
  routes: unknown;
  createdBy: string;
  version: number;
  createdAt: Date;
  archivedAt: Date | null;
}

export function toWasteTypeView(row: WasteTypeRow): WasteTypeView {
  return {
    id: row.id,
    code: row.code,
    labels: row.labels as Partial<LocalizedLabels>,
    hazardous: row.hazardous,
    unit: row.unit as WasteUnit,
    routes: row.routes as WasteRoute[],
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Types of waste (lot P4-05, D-18 provisional option A): data of the tenant, configured
 * with `waste-type:manage` on the whole tenant; no regulatory nomenclature in the code.
 * Whoever deals with waste somewhere reads them; anyone else gets an empty list. The
 * code, the unit and the hazard flag never change and a type is never deleted
 * (database trigger).
 */
@Injectable()
export class WasteTypesService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  /** The codes among `codes` that name no waste type of the tenant (archived ones exist). */
  async unknownCodes(codes: readonly string[]): Promise<string[]> {
    if (codes.length === 0) return [];
    const known = await this.db.run((tx) =>
      tx.wasteType.findMany({ where: { code: { in: [...codes] } }, select: { code: true } }),
    );
    return codes.filter((code) => !known.some((type) => type.code === code));
  }

  list(actor: Actor, query: WasteTypeListQuery): Promise<WasteTypeList> {
    const canManage = actor.permissions.has(MANAGE_TYPES);
    const reads = WASTE_PERMISSIONS.some((permission) => !actor.scopeOf(permission).isEmpty);
    // Filtered, not refused: whoever has nothing to do with waste sees none.
    if (!canManage && !reads) return Promise.resolve({ items: [], canManage: false });
    const where =
      query.status === 'active'
        ? { archivedAt: null }
        : query.status === 'archived'
          ? { archivedAt: { not: null } }
          : {};
    return this.db.run(async (tx) => {
      const rows = await tx.wasteType.findMany({
        where,
        orderBy: [{ code: 'asc' }, { id: 'asc' }],
        take: WASTE_TYPES_LIMIT,
      });
      return { items: rows.map(toWasteTypeView), canManage };
    });
  }

  /** Active types, for recording lots. Joins the caller's unit of work. */
  active(): Promise<WasteTypeView[]> {
    return this.db.run(async (tx) => {
      const rows = await tx.wasteType.findMany({
        where: { archivedAt: null },
        orderBy: [{ code: 'asc' }, { id: 'asc' }],
        take: WASTE_TYPES_LIMIT,
      });
      return rows.map(toWasteTypeView);
    });
  }

  create(actor: Actor, input: CreateWasteTypeRequest): Promise<WasteTypeView> {
    return this.db.run(async (tx) => {
      if (input.id) {
        const existing = await tx.wasteType.findUnique({ where: { id: input.id } });
        if (existing) {
          // A retried creation (lost answer) gives the same type back to its author.
          if (existing.createdBy !== actor.userId || existing.code !== input.code) {
            throw wasteConflict('id_taken', 'This identifier is already used');
          }
          return toWasteTypeView(existing);
        }
      }
      if (await tx.wasteType.findFirst({ where: { code: input.code } })) {
        throw wasteConflict('type_code_taken', 'Another waste type has this code');
      }
      const id = input.id ?? uuidv7();
      try {
        await tx.wasteType.create({
          data: {
            id,
            tenantId: actor.tenantId,
            code: input.code,
            labels: input.labels,
            hazardous: input.hazardous,
            unit: input.unit,
            routes: input.routes,
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        if ((error as { code?: string }).code === UNIQUE_VIOLATION) {
          throw wasteConflict('type_code_taken', 'Another waste type has this code');
        }
        throw error;
      }
      await this.audit.record(tx, {
        action: 'waste_type.created',
        resource: { type: RESOURCE, id },
        metadata: {
          code: input.code,
          hazardous: input.hazardous,
          unit: input.unit,
          routes: input.routes.map((route) => route.code).join(','),
        },
      });
      return toWasteTypeView(await this.require(tx, id));
    });
  }

  update(_actor: Actor, id: string, input: UpdateWasteTypeRequest): Promise<WasteTypeView> {
    return this.db.run(async (tx) => {
      const row = await this.require(tx, id);
      if (row.archivedAt !== null) {
        throw wasteConflict('archived', 'An archived waste type cannot be modified');
      }
      if (row.version !== input.version) throw this.stale();
      const data: { labels?: LocalizedLabels; routes?: WasteRoute[] } = {};
      if (input.labels && !same(input.labels, row.labels)) data.labels = input.labels;
      if (input.routes && !same(input.routes, row.routes)) data.routes = input.routes;
      if (Object.keys(data).length === 0) return toWasteTypeView(row);
      const { count } = await tx.wasteType.updateMany({
        where: { id, version: input.version, archivedAt: null },
        data: { ...data, version: { increment: 1 } },
      });
      if (count === 0) throw this.stale();
      await this.audit.record(tx, {
        action: 'waste_type.updated',
        resource: { type: RESOURCE, id },
        metadata: {
          code: row.code,
          fields: Object.keys(data).join(','),
          ...(data.routes ? { routes: data.routes.map((route) => route.code).join(',') } : {}),
        },
      });
      return toWasteTypeView(await this.require(tx, id));
    });
  }

  archive(actor: Actor, id: string): Promise<WasteTypeView> {
    return this.setArchived(actor, id, true);
  }

  restore(actor: Actor, id: string): Promise<WasteTypeView> {
    return this.setArchived(actor, id, false);
  }

  private setArchived(actor: Actor, id: string, archived: boolean): Promise<WasteTypeView> {
    return this.db.run(async (tx) => {
      const row = await this.require(tx, id);
      if ((row.archivedAt !== null) !== archived) {
        await tx.wasteType.update({
          where: { id },
          data: archived
            ? { archivedAt: this.clock.now(), archivedBy: actor.userId, version: { increment: 1 } }
            : { archivedAt: null, archivedBy: null, version: { increment: 1 } },
        });
        await this.audit.record(tx, {
          action: archived ? 'waste_type.archived' : 'waste_type.restored',
          resource: { type: RESOURCE, id },
          transition: archived
            ? { from: 'ACTIVE', to: 'ARCHIVED' }
            : { from: 'ARCHIVED', to: 'ACTIVE' },
          metadata: { code: row.code },
        });
      }
      return toWasteTypeView(await this.require(tx, id));
    });
  }

  private async require(tx: TenantTransaction, id: string): Promise<WasteTypeRow> {
    const row = await tx.wasteType.findUnique({ where: { id } });
    if (!row) throw notFound('Waste type');
    return row;
  }

  private stale(): AppException {
    return wasteConflict('stale_version', 'The waste type changed since it was read');
  }
}
