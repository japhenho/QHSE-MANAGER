import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type ClassificationErrorReason,
  type ClassificationValueListQuery,
  type ClassificationValueView,
  type CreateClassificationValueRequest,
  ERROR_CODES,
  type IncidentClassificationKind,
  type LocalizedLabels,
  type Paginated,
  PERMISSIONS,
  resolveClassification,
  type ResolvedClassificationQuery,
  type ResolvedClassificationValue,
  SUPPORTED_LOCALES,
  type UpdateClassificationValueRequest,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import type { AccessScope, SiteLocation } from '../rbac/access-scope.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';

const UNIQUE_VIOLATION = 'P2002';
const READ = PERMISSIONS.INCIDENT_CLASSIFICATION_READ;
const MANAGE = PERMISSIONS.INCIDENT_CLASSIFICATION_MANAGE;

const notFound = (what: string) => new AppException(ERROR_CODES.NOT_FOUND, `${what} not found`);
const failure = (
  reason: ClassificationErrorReason,
  message: string,
  status = HttpStatus.CONFLICT,
) =>
  new AppException(
    status === HttpStatus.FORBIDDEN ? ERROR_CODES.FORBIDDEN : ERROR_CODES.CONFLICT,
    message,
    { status, details: { reason } },
  );
const idTaken = () => failure('id_taken', 'This identifier is already used');
const codeTaken = () =>
  failure('code_taken', 'A value of this kind already has this code at this level');
const stale = () => failure('stale_version', 'The value was modified by someone else; reload it');

const INCLUDE = { site: { select: { name: true } } } as const;

interface ValueRow {
  id: string;
  kind: IncidentClassificationKind;
  code: string;
  labels: unknown;
  rank: number;
  siteId: string | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  deactivatedAt: Date | null;
  site: { name: string } | null;
}

/** A value that applies on a site, as stored. */
export interface ApplicableValue {
  id: string;
  kind: IncidentClassificationKind;
  code: string;
  labels: unknown;
  rank: number;
  siteId: string | null;
}

/** Labels as stored (JSONB): only the strings of supported languages are kept. */
/** A value as it applies on a site, for the routes that offer it. */
function toResolved(row: ApplicableValue): ResolvedClassificationValue {
  return {
    id: row.id,
    kind: row.kind,
    code: row.code,
    labels: labelsOf(row.labels),
    rank: row.rank,
    origin: row.siteId === null ? 'tenant' : 'site',
  };
}

export function labelsOf(raw: unknown): Partial<LocalizedLabels> {
  const labels: Partial<LocalizedLabels> = {};
  if (raw && typeof raw === 'object') {
    for (const locale of SUPPORTED_LOCALES) {
      const text = (raw as Record<string, unknown>)[locale];
      if (typeof text === 'string') labels[locale] = text;
    }
  }
  return labels;
}

function toView(row: ValueRow): ClassificationValueView {
  return {
    id: row.id,
    kind: row.kind,
    code: row.code,
    labels: labelsOf(row.labels),
    rank: row.rank,
    siteId: row.siteId,
    siteName: row.site?.name ?? null,
    active: row.deactivatedAt === null,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    deactivatedAt: row.deactivatedAt?.toISOString() ?? null,
  };
}

const sameLabels = (stored: unknown, given: LocalizedLabels) =>
  SUPPORTED_LOCALES.every((locale) => labelsOf(stored)[locale] === given[locale]) &&
  Object.keys(labelsOf(stored)).length === SUPPORTED_LOCALES.length;

/**
 * Which values a scope reaches. The tenant's values are readable by anyone holding the
 * read permission somewhere (they apply everywhere) but only manageable with the manage
 * permission on the whole tenant; a site's values follow the scope on that site.
 */
function visibleTo(scope: AccessScope, includeTenantValues: boolean): object {
  if (scope.tenantWide) return {};
  const ofSites = { site: { is: scope.siteFilter() } };
  return includeTenantValues ? { OR: [{ siteId: null }, ofSites] } : ofSites;
}

/**
 * Incident classification referential (lot P2-01): event types and severity levels,
 * configured for the whole tenant or for one site.
 *
 * A value is never deleted and its kind, code and level never change (database
 * trigger): records that use it keep their meaning. It can only be relabelled,
 * re-ranked, deactivated and reactivated, each change traced. On a site, a value with
 * the kind and code of a tenant value replaces it, active state included
 * (`resolveClassification`).
 */
@Injectable()
export class IncidentClassificationService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  /**
   * The codes, among those given, that name no value of this kind in the tenant (on the
   * tenant or on a site, active or not). An indicator (P2-13) names classification values
   * by their code, which never changes.
   */
  async unknownCodes(
    kind: IncidentClassificationKind,
    codes: readonly string[],
  ): Promise<string[]> {
    if (codes.length === 0) return [];
    const known = await this.db.run((tx) =>
      tx.incidentClassificationValue.findMany({
        where: { kind, code: { in: [...codes] } },
        select: { code: true },
        distinct: ['code'],
      }),
    );
    return codes.filter((code) => !known.some((value) => value.code === code));
  }

  list(
    actor: Actor,
    query: ClassificationValueListQuery,
  ): Promise<Paginated<ClassificationValueView>> {
    const level =
      query.siteId !== undefined || query.level === 'site'
        ? { siteId: query.siteId ?? { not: null } }
        : query.level === 'tenant'
          ? { siteId: null }
          : {};
    const status =
      query.status === 'active'
        ? { deactivatedAt: null }
        : query.status === 'inactive'
          ? { deactivatedAt: { not: null } }
          : {};
    const where = {
      AND: [
        visibleTo(actor.scopeOf(READ), true),
        level,
        status,
        query.kind ? { kind: query.kind } : {},
      ],
    };
    return this.db.run(async (tx) => {
      const [rows, total] = await Promise.all([
        tx.incidentClassificationValue.findMany({
          where,
          include: INCLUDE,
          orderBy: [
            { kind: 'asc' },
            { siteId: { sort: 'asc', nulls: 'first' } },
            { rank: 'asc' },
            { code: 'asc' },
            { id: 'asc' },
          ],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        tx.incidentClassificationValue.count({ where }),
      ]);
      return { items: rows.map(toView), page: query.page, pageSize: query.pageSize, total };
    });
  }

  get(actor: Actor, id: string): Promise<ClassificationValueView> {
    return this.db.run(async (tx) => toView(await this.require(tx, id, actor.scopeOf(READ), true)));
  }

  /** The values that apply on a site (or, without a site, to the whole tenant). */
  resolved(
    actor: Actor,
    query: ResolvedClassificationQuery,
  ): Promise<ResolvedClassificationValue[]> {
    return this.db.run(async (tx) => {
      if (query.siteId) {
        const site = await tx.site.findFirst({ where: { id: query.siteId } });
        if (!site || !actor.scopeOf(READ).coversSite(site)) throw notFound('Site');
      }
      return (await this.applicable(tx, query.siteId ?? null, query.kind)).map(toResolved);
    });
  }

  /**
   * Offline pack of a site (lot P5-03): the values offered to declare an incident there,
   * as `GET /incident-classification/resolved` gives them. `null` without
   * `incident:report` on the site. The site is located by the caller.
   */
  async forOfflineReport(
    actor: Actor,
    site: SiteLocation,
  ): Promise<ResolvedClassificationValue[] | null> {
    if (!actor.scopeOf(PERMISSIONS.INCIDENT_REPORT).coversSite(site)) return null;
    return (await this.db.run((tx) => this.applicable(tx, site.id))).map(toResolved);
  }

  /**
   * Active values that apply on a site (its own winning over the tenant's), or those of
   * the whole tenant without a site. No scope check: the caller has located the site.
   * Used by the incidents module to validate a declaration.
   */
  async applicable(
    tx: TenantTransaction,
    siteId: string | null,
    kind?: IncidentClassificationKind,
  ): Promise<ApplicableValue[]> {
    const rows = await tx.incidentClassificationValue.findMany({
      where: {
        AND: [
          siteId ? { OR: [{ siteId: null }, { siteId }] } : { siteId: null },
          kind ? { kind } : {},
        ],
      },
    });
    return resolveClassification(
      rows.map((row) => ({ ...row, active: row.deactivatedAt === null })),
      siteId,
    );
  }

  create(actor: Actor, input: CreateClassificationValueRequest): Promise<ClassificationValueView> {
    const { id: clientId, ...fields } = input;
    const scope = actor.scopeOf(MANAGE);
    return this.db.run(async (tx) => {
      if (clientId) {
        const existing = await tx.incidentClassificationValue.findUnique({
          where: { id: clientId },
          include: INCLUDE,
        });
        if (existing) return toView(this.replayOrConflict(existing, fields));
      }

      if (fields.siteId) {
        // A site of another tenant, or outside the scope: the answer of an unknown site.
        const site = await tx.site.findFirst({ where: { id: fields.siteId } });
        if (!site || !scope.coversSite(site)) throw notFound('Site');
        if (site.archivedAt !== null) throw failure('site_archived', 'The site is archived');
      } else if (!scope.tenantWide) {
        throw failure(
          'outside_scope',
          'A value for the whole tenant needs the permission on the whole tenant',
          HttpStatus.FORBIDDEN,
        );
      }

      const taken = await tx.incidentClassificationValue.findFirst({
        where: { kind: fields.kind, code: fields.code, siteId: fields.siteId ?? null },
        select: { id: true },
      });
      if (taken) throw codeTaken();

      const id = clientId ?? uuidv7();
      try {
        await tx.incidentClassificationValue.create({
          data: {
            id,
            tenantId: actor.tenantId,
            kind: fields.kind,
            code: fields.code,
            labels: fields.labels,
            rank: fields.rank,
            siteId: fields.siteId ?? null,
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        // A concurrent creation of the same code, or an identifier used in another
        // tenant (invisible here): an ordinary conflict.
        if ((error as { code?: string }).code === UNIQUE_VIOLATION) {
          throw clientId ? idTaken() : codeTaken();
        }
        throw error;
      }
      await this.audit.record(tx, {
        action: 'incident_classification.value_created',
        resource: { type: 'incident_classification_value', id },
        metadata: {
          kind: fields.kind,
          code: fields.code,
          labels: fields.labels,
          rank: fields.rank,
          siteId: fields.siteId ?? null,
        },
      });
      return toView(await this.require(tx, id));
    });
  }

  update(
    actor: Actor,
    id: string,
    input: UpdateClassificationValueRequest,
  ): Promise<ClassificationValueView> {
    return this.db.run(async (tx) => {
      const before = await this.require(tx, id, actor.scopeOf(MANAGE), false);
      const { count } = await tx.incidentClassificationValue.updateMany({
        where: { id, version: input.version },
        data: {
          ...(input.labels ? { labels: input.labels } : {}),
          ...(input.rank !== undefined ? { rank: input.rank } : {}),
          version: { increment: 1 },
        },
      });
      if (count === 0) throw stale();
      await this.audit.record(tx, {
        action: 'incident_classification.value_updated',
        resource: { type: 'incident_classification_value', id },
        metadata: {
          code: before.code,
          before: { labels: labelsOf(before.labels), rank: before.rank },
          after: {
            labels: input.labels ?? labelsOf(before.labels),
            rank: input.rank ?? before.rank,
          },
        },
      });
      return toView(await this.require(tx, id));
    });
  }

  deactivate(actor: Actor, id: string): Promise<ClassificationValueView> {
    return this.setActive(actor, id, false);
  }

  activate(actor: Actor, id: string): Promise<ClassificationValueView> {
    return this.setActive(actor, id, true);
  }

  // ---------------------------------------------------------------- helpers

  /** Idempotent: a value already in the asked state is returned unchanged, untraced. */
  private setActive(actor: Actor, id: string, active: boolean): Promise<ClassificationValueView> {
    return this.db.run(async (tx) => {
      const value = await this.require(tx, id, actor.scopeOf(MANAGE), false);
      if ((value.deactivatedAt === null) !== active) {
        await tx.incidentClassificationValue.update({
          where: { id },
          data: active
            ? { deactivatedAt: null, deactivatedBy: null, version: { increment: 1 } }
            : {
                deactivatedAt: this.clock.now(),
                deactivatedBy: actor.userId,
                version: { increment: 1 },
              },
        });
        await this.audit.record(tx, {
          action: active
            ? 'incident_classification.value_activated'
            : 'incident_classification.value_deactivated',
          resource: { type: 'incident_classification_value', id },
          transition: active
            ? { from: 'INACTIVE', to: 'ACTIVE' }
            : { from: 'ACTIVE', to: 'INACTIVE' },
          metadata: { kind: value.kind, code: value.code, siteId: value.siteId },
        });
      }
      return toView(await this.require(tx, id));
    });
  }

  /**
   * Loads a value, or answers "not found". With a `scope`, a value it does not reach is
   * treated exactly like one that does not exist (`includeTenantValues`: see `visibleTo`).
   */
  private async require(
    tx: TenantTransaction,
    id: string,
    scope?: AccessScope,
    includeTenantValues = true,
  ): Promise<ValueRow> {
    const row = await tx.incidentClassificationValue.findFirst({
      where: { AND: [{ id }, scope ? visibleTo(scope, includeTenantValues) : {}] },
      include: INCLUDE,
    });
    if (!row) throw notFound('Classification value');
    return row;
  }

  /** Same identifier, same content: the client is replaying its own creation. */
  private replayOrConflict(
    existing: ValueRow,
    fields: Omit<CreateClassificationValueRequest, 'id'>,
  ): ValueRow {
    const same =
      existing.kind === fields.kind &&
      existing.code === fields.code &&
      existing.rank === fields.rank &&
      existing.siteId === (fields.siteId ?? null) &&
      sameLabels(existing.labels, fields.labels);
    if (!same) throw idTaken();
    return existing;
  }
}
