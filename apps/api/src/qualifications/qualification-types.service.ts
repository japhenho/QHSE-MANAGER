import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type CreateQualificationTypeRequest,
  ERROR_CODES,
  type LocalizedLabels,
  PERMISSIONS,
  QUALIFICATION_TYPES_LIMIT,
  type QualificationErrorReason,
  type QualificationTypeList,
  type QualificationTypeListQuery,
  type QualificationTypeView,
  type UpdateQualificationTypeRequest,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';

const MANAGE_TYPES = PERMISSIONS.QUALIFICATION_TYPE_MANAGE;
const UNIQUE_VIOLATION = 'P2002';
const RESOURCE = 'qualification_type';
const ACTIVE_LIMIT = 500;

const notFound = () => new AppException(ERROR_CODES.NOT_FOUND, 'Qualification type not found');
const conflict = (reason: QualificationErrorReason, message: string) =>
  new AppException(ERROR_CODES.CONFLICT, message, {
    status: HttpStatus.CONFLICT,
    details: { reason },
  });

interface TypeRow {
  id: string;
  code: string;
  labels: unknown;
  defaultValidityMonths: number | null;
  createdBy: string;
  version: number;
  createdAt: Date;
  archivedAt: Date | null;
}

/** A type as another module sees it. */
export interface DeliverableType {
  id: string;
  code: string;
  labels: Partial<LocalizedLabels>;
  defaultValidityMonths: number | null;
  archived: boolean;
}

export function toTypeView(row: TypeRow): QualificationTypeView {
  return {
    id: row.id,
    code: row.code,
    labels: row.labels as Partial<LocalizedLabels>,
    defaultValidityMonths: row.defaultValidityMonths,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

/**
 * Referential of qualification types (lot P3-02): data of the tenant, configured with
 * `qualification-type:manage` on the whole tenant. Whoever reads or grants
 * qualifications somewhere reads the list; anyone else gets an empty one. The code never changes and a type is never
 * deleted (database trigger): a grant keeps the type it was made with.
 */
@Injectable()
export class QualificationTypesService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  list(actor: Actor, query: QualificationTypeListQuery): Promise<QualificationTypeList> {
    const canManage = actor.permissions.has(MANAGE_TYPES);
    const reads = [PERMISSIONS.QUALIFICATION_READ, PERMISSIONS.QUALIFICATION_MANAGE].some(
      (permission) => !actor.scopeOf(permission).isEmpty,
    );
    // Filtered, not refused: whoever has nothing to do with qualifications sees none.
    if (!canManage && !reads) return Promise.resolve({ items: [], canManage: false });
    const where =
      query.status === 'active'
        ? { archivedAt: null }
        : query.status === 'archived'
          ? { archivedAt: { not: null } }
          : {};
    return this.db.run(async (tx) => {
      const rows = await tx.qualificationType.findMany({
        where,
        orderBy: [{ code: 'asc' }, { id: 'asc' }],
        take: QUALIFICATION_TYPES_LIMIT,
      });
      return { items: rows.map(toTypeView), canManage };
    });
  }

  create(actor: Actor, input: CreateQualificationTypeRequest): Promise<QualificationTypeView> {
    return this.db.run(async (tx) => {
      if (input.id) {
        const existing = await tx.qualificationType.findUnique({ where: { id: input.id } });
        if (existing) {
          // A retried creation (lost answer) gives the same type back to its author.
          if (existing.createdBy !== actor.userId || existing.code !== input.code) {
            throw conflict('id_taken', 'This identifier is already used');
          }
          return toTypeView(existing);
        }
      }
      if (await tx.qualificationType.findFirst({ where: { code: input.code } })) {
        throw conflict('type_code_taken', 'Another type has this code');
      }
      const id = input.id ?? uuidv7();
      try {
        await tx.qualificationType.create({
          data: {
            id,
            tenantId: actor.tenantId,
            code: input.code,
            labels: input.labels,
            defaultValidityMonths: input.defaultValidityMonths,
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        if ((error as { code?: string }).code === UNIQUE_VIOLATION) {
          throw conflict('type_code_taken', 'Another type has this code');
        }
        throw error;
      }
      await this.audit.record(tx, {
        action: 'qualification_type.created',
        resource: { type: RESOURCE, id },
        metadata: { code: input.code, defaultValidityMonths: input.defaultValidityMonths },
      });
      return toTypeView(await this.require(tx, id));
    });
  }

  update(
    actor: Actor,
    id: string,
    input: UpdateQualificationTypeRequest,
  ): Promise<QualificationTypeView> {
    return this.db.run(async (tx) => {
      const row = await this.require(tx, id);
      if (row.archivedAt !== null) {
        throw conflict('archived', 'An archived type cannot be modified');
      }
      if (row.version !== input.version) throw this.stale();
      const changes: { labels?: LocalizedLabels; defaultValidityMonths?: number | null } = {};
      if (
        input.labels !== undefined &&
        JSON.stringify(input.labels) !== JSON.stringify(row.labels)
      ) {
        changes.labels = input.labels;
      }
      if (
        input.defaultValidityMonths !== undefined &&
        input.defaultValidityMonths !== row.defaultValidityMonths
      ) {
        changes.defaultValidityMonths = input.defaultValidityMonths;
      }
      if (Object.keys(changes).length === 0) return toTypeView(row);
      const { count } = await tx.qualificationType.updateMany({
        where: { id, version: input.version, archivedAt: null },
        data: { ...changes, version: { increment: 1 } },
      });
      if (count === 0) throw this.stale();
      await this.audit.record(tx, {
        action: 'qualification_type.updated',
        resource: { type: RESOURCE, id },
        metadata: {
          code: row.code,
          fields: Object.keys(changes).join(','),
          ...(changes.defaultValidityMonths !== undefined
            ? { defaultValidityMonths: changes.defaultValidityMonths }
            : {}),
        },
      });
      return toTypeView(await this.require(tx, id));
    });
  }

  archive(actor: Actor, id: string): Promise<QualificationTypeView> {
    return this.setArchived(actor, id, true);
  }

  restore(actor: Actor, id: string): Promise<QualificationTypeView> {
    return this.setArchived(actor, id, false);
  }

  private setArchived(actor: Actor, id: string, archived: boolean): Promise<QualificationTypeView> {
    return this.db.run(async (tx) => {
      const row = await this.require(tx, id);
      if ((row.archivedAt !== null) !== archived) {
        await tx.qualificationType.update({
          where: { id },
          data: archived
            ? { archivedAt: this.clock.now(), archivedBy: actor.userId, version: { increment: 1 } }
            : { archivedAt: null, archivedBy: null, version: { increment: 1 } },
        });
        await this.audit.record(tx, {
          action: archived ? 'qualification_type.archived' : 'qualification_type.restored',
          resource: { type: RESOURCE, id },
          transition: archived
            ? { from: 'ACTIVE', to: 'ARCHIVED' }
            : { from: 'ARCHIVED', to: 'ACTIVE' },
          metadata: { code: row.code },
        });
      }
      return toTypeView(await this.require(tx, id));
    });
  }

  /** Types not archived, by code, for another module (permit types, lot P3-05). */
  active(): Promise<DeliverableType[]> {
    return this.db.run(async (tx) => {
      const rows = await tx.qualificationType.findMany({
        where: { archivedAt: null },
        select: { id: true, code: true, labels: true, defaultValidityMonths: true },
        orderBy: [{ code: 'asc' }, { id: 'asc' }],
        take: ACTIVE_LIMIT,
      });
      return rows.map((row) => ({
        id: row.id,
        code: row.code,
        labels: row.labels as Partial<LocalizedLabels>,
        defaultValidityMonths: row.defaultValidityMonths,
        archived: false,
      }));
    });
  }

  /**
   * Types by identifier, archived ones included, for another module (training courses,
   * lot P3-03); those unknown are left out.
   */
  describe(ids: readonly string[]): Promise<Map<string, DeliverableType>> {
    if (ids.length === 0) return Promise.resolve(new Map());
    return this.db.run(async (tx) => {
      const rows = await tx.qualificationType.findMany({
        where: { id: { in: [...new Set(ids)] } },
        select: {
          id: true,
          code: true,
          labels: true,
          defaultValidityMonths: true,
          archivedAt: true,
        },
      });
      return new Map(
        rows.map((row) => [
          row.id,
          {
            id: row.id,
            code: row.code,
            labels: row.labels as Partial<LocalizedLabels>,
            defaultValidityMonths: row.defaultValidityMonths,
            archived: row.archivedAt !== null,
          },
        ]),
      );
    });
  }

  private async require(tx: TenantTransaction, id: string): Promise<TypeRow> {
    const row = await tx.qualificationType.findUnique({ where: { id } });
    if (!row) throw notFound();
    return row;
  }

  private stale(): AppException {
    return conflict('stale_version', 'The type changed since it was read');
  }
}
