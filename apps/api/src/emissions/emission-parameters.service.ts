import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type CreateEmissionParameterRequest,
  EMISSION_PARAMETERS_LIMIT,
  type EmissionErrorReason,
  type EmissionParameterList,
  type EmissionParameterListQuery,
  type EmissionParameterView,
  ERROR_CODES,
  type LocalizedLabels,
  PERMISSIONS,
  type UpdateEmissionParameterRequest,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';

const MANAGE_PARAMETERS = PERMISSIONS.EMISSION_PARAMETER_MANAGE;
const EMISSION_PERMISSIONS = [
  PERMISSIONS.EMISSION_READ,
  PERMISSIONS.EMISSION_RECORD,
  PERMISSIONS.EMISSION_MANAGE,
] as const;
const UNIQUE_VIOLATION = 'P2002';
const RESOURCE = 'emission_parameter';

export const emissionNotFound = (what: string) =>
  new AppException(ERROR_CODES.NOT_FOUND, `${what} not found`);
const notFound = emissionNotFound;
/** `reason` is a stable key the web application translates; `message` is for developers. */
export const emissionConflict = (reason: EmissionErrorReason, message: string) =>
  new AppException(ERROR_CODES.CONFLICT, message, {
    status: HttpStatus.CONFLICT,
    details: { reason },
  });

export interface EmissionParameterRow {
  id: string;
  code: string;
  labels: unknown;
  unit: string;
  createdBy: string;
  version: number;
  createdAt: Date;
  archivedAt: Date | null;
}

export function toEmissionParameterView(row: EmissionParameterRow): EmissionParameterView {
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
 * Measured parameters of emissions and discharges (lot P4-08, D-18 provisional option A):
 * data of the tenant, configured with `emission-parameter:manage` on the whole tenant; no
 * legal limit value in the code. Whoever deals with emissions somewhere reads them; anyone
 * else gets an empty list. The code and the unit never change and a parameter is never
 * deleted (database trigger).
 */
@Injectable()
export class EmissionParametersService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  /** The codes among `codes` that name no parameter of the tenant (archived ones exist). */
  async unknownCodes(codes: readonly string[]): Promise<string[]> {
    if (codes.length === 0) return [];
    const known = await this.db.run((tx) =>
      tx.emissionParameter.findMany({
        where: { code: { in: [...codes] } },
        select: { code: true },
      }),
    );
    return codes.filter((code) => !known.some((parameter) => parameter.code === code));
  }

  list(actor: Actor, query: EmissionParameterListQuery): Promise<EmissionParameterList> {
    const canManage = actor.permissions.has(MANAGE_PARAMETERS);
    const reads = EMISSION_PERMISSIONS.some((permission) => !actor.scopeOf(permission).isEmpty);
    // Filtered, not refused: whoever has nothing to do with emissions sees none.
    if (!canManage && !reads) return Promise.resolve({ items: [], canManage: false });
    const where =
      query.status === 'active'
        ? { archivedAt: null }
        : query.status === 'archived'
          ? { archivedAt: { not: null } }
          : {};
    return this.db.run(async (tx) => {
      const rows = await tx.emissionParameter.findMany({
        where,
        orderBy: [{ code: 'asc' }, { id: 'asc' }],
        take: EMISSION_PARAMETERS_LIMIT,
      });
      return { items: rows.map(toEmissionParameterView), canManage };
    });
  }

  /** Active parameters, for recording readings. Joins the caller's unit of work. */
  active(): Promise<EmissionParameterView[]> {
    return this.db.run(async (tx) => {
      const rows = await tx.emissionParameter.findMany({
        where: { archivedAt: null },
        orderBy: [{ code: 'asc' }, { id: 'asc' }],
        take: EMISSION_PARAMETERS_LIMIT,
      });
      return rows.map(toEmissionParameterView);
    });
  }

  create(actor: Actor, input: CreateEmissionParameterRequest): Promise<EmissionParameterView> {
    return this.db.run(async (tx) => {
      if (input.id) {
        const existing = await tx.emissionParameter.findUnique({ where: { id: input.id } });
        if (existing) {
          // A retried creation (lost answer) gives the same parameter back to its author.
          if (existing.createdBy !== actor.userId || existing.code !== input.code) {
            throw emissionConflict('id_taken', 'This identifier is already used');
          }
          return toEmissionParameterView(existing);
        }
      }
      if (await tx.emissionParameter.findFirst({ where: { code: input.code } })) {
        throw emissionConflict('parameter_code_taken', 'Another parameter has this code');
      }
      const id = input.id ?? uuidv7();
      try {
        await tx.emissionParameter.create({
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
          throw emissionConflict('parameter_code_taken', 'Another parameter has this code');
        }
        throw error;
      }
      await this.audit.record(tx, {
        action: 'emission_parameter.created',
        resource: { type: RESOURCE, id },
        metadata: { code: input.code, unit: input.unit },
      });
      return toEmissionParameterView(await this.require(tx, id));
    });
  }

  update(
    _actor: Actor,
    id: string,
    input: UpdateEmissionParameterRequest,
  ): Promise<EmissionParameterView> {
    return this.db.run(async (tx) => {
      const row = await this.require(tx, id);
      if (row.archivedAt !== null) {
        throw emissionConflict('parameter_archived', 'An archived parameter cannot be modified');
      }
      if (row.version !== input.version) throw this.stale();
      if (same(input.labels, row.labels)) return toEmissionParameterView(row);
      const data = { labels: input.labels };
      const { count } = await tx.emissionParameter.updateMany({
        where: { id, version: input.version, archivedAt: null },
        data: { ...data, version: { increment: 1 } },
      });
      if (count === 0) throw this.stale();
      await this.audit.record(tx, {
        action: 'emission_parameter.updated',
        resource: { type: RESOURCE, id },
        metadata: { code: row.code, fields: 'labels' },
      });
      return toEmissionParameterView(await this.require(tx, id));
    });
  }

  archive(actor: Actor, id: string): Promise<EmissionParameterView> {
    return this.setArchived(actor, id, true);
  }

  restore(actor: Actor, id: string): Promise<EmissionParameterView> {
    return this.setArchived(actor, id, false);
  }

  private setArchived(actor: Actor, id: string, archived: boolean): Promise<EmissionParameterView> {
    return this.db.run(async (tx) => {
      const row = await this.require(tx, id);
      if ((row.archivedAt !== null) !== archived) {
        await tx.emissionParameter.update({
          where: { id },
          data: archived
            ? { archivedAt: this.clock.now(), archivedBy: actor.userId, version: { increment: 1 } }
            : { archivedAt: null, archivedBy: null, version: { increment: 1 } },
        });
        await this.audit.record(tx, {
          action: archived ? 'emission_parameter.archived' : 'emission_parameter.restored',
          resource: { type: RESOURCE, id },
          transition: archived
            ? { from: 'ACTIVE', to: 'ARCHIVED' }
            : { from: 'ARCHIVED', to: 'ACTIVE' },
          metadata: { code: row.code },
        });
      }
      return toEmissionParameterView(await this.require(tx, id));
    });
  }

  private async require(tx: TenantTransaction, id: string): Promise<EmissionParameterRow> {
    const row = await tx.emissionParameter.findUnique({ where: { id } });
    if (!row) throw notFound('Emission parameter');
    return row;
  }

  private stale(): AppException {
    return emissionConflict('stale_version', 'The parameter changed since it was read');
  }
}
