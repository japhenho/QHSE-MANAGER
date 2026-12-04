import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type CreateRiskMatrixDraftRequest,
  type CreateRiskMatrixRequest,
  ERROR_CODES,
  type Paginated,
  PERMISSIONS,
  RISK_MATRIX_VERSION_STATUSES,
  type ResolvedRiskMatrix,
  type RiskMatrixDefinition,
  riskMatrixDefinitionSchema,
  type RiskMatrixErrorReason,
  riskMatrixGaps,
  type RiskMatrixHistoryEntry,
  type RiskMatrixListQuery,
  type RiskMatrixPlaces,
  type RiskMatrixSite,
  type RiskMatrixSummary,
  type RiskMatrixTransitionRequest,
  type RiskMatrixVersionStatus,
  type RiskMatrixVersionSummary,
  type RiskMatrixVersionView,
  type RiskMatrixView,
  resolveRiskMatrix,
  type UpdateRiskMatrixDraftRequest,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import type { AccessScope } from '../rbac/access-scope.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import { RISK_MATRIX_WORKFLOW } from './risk-matrix.workflow.js';

const READ = PERMISSIONS.RISK_MATRIX_READ;
const MANAGE = PERMISSIONS.RISK_MATRIX_MANAGE;
const UNIQUE_VIOLATION = 'P2002';
const HISTORY_LIMIT = 500;
const SITE_LIMIT = 500;
const RESOURCE = 'risk_matrix';

const notFound = (what: string) => new AppException(ERROR_CODES.NOT_FOUND, `${what} not found`);
const failure = (
  reason: RiskMatrixErrorReason,
  message: string,
  status: HttpStatus.CONFLICT | HttpStatus.FORBIDDEN = HttpStatus.CONFLICT,
  extra: Record<string, unknown> = {},
) =>
  new AppException(
    status === HttpStatus.CONFLICT ? ERROR_CODES.CONFLICT : ERROR_CODES.FORBIDDEN,
    message,
    { status, details: { reason, ...extra } },
  );
const forbidden = (message: string) => new AppException(ERROR_CODES.FORBIDDEN, message);
const idTaken = () => failure('id_taken', 'This identifier is already used');
const stale = () => failure('stale_version', 'The version was modified meanwhile; reload it');
const isUniqueViolation = (error: unknown) =>
  (error as { code?: string }).code === UNIQUE_VIOLATION;
const asStatus = (value: string | null): RiskMatrixVersionStatus | null =>
  value !== null && (RISK_MATRIX_VERSION_STATUSES as readonly string[]).includes(value)
    ? (value as RiskMatrixVersionStatus)
    : null;

const SITE = {
  select: {
    id: true,
    name: true,
    companyId: true,
    timeZone: true,
    company: { select: { name: true } },
  },
} as const;
const VERSION_SUMMARY = {
  id: true,
  number: true,
  status: true,
  createdAt: true,
  publishedAt: true,
  retiredAt: true,
  creator: { select: { email: true } },
} as const;
const MATRIX_INCLUDE = {
  site: SITE,
  versions: { select: VERSION_SUMMARY, orderBy: { number: 'desc' as const } },
} as const;
const VERSION_INCLUDE = {
  creator: { select: { email: true } },
  matrix: { select: { id: true, siteId: true, site: SITE } },
} as const;

interface SiteRow {
  id: string;
  name: string;
  companyId: string;
  timeZone: string;
  company: { name: string };
}

interface VersionSummaryRow {
  id: string;
  number: number;
  status: RiskMatrixVersionStatus;
  createdAt: Date;
  publishedAt: Date | null;
  retiredAt: Date | null;
  creator: { email: string };
}

interface MatrixRow {
  id: string;
  siteId: string | null;
  createdAt: Date;
  site: SiteRow | null;
  versions: VersionSummaryRow[];
}

interface VersionRow extends VersionSummaryRow {
  matrixId: string;
  definition: unknown;
  version: number;
  matrix: { id: string; siteId: string | null; site: SiteRow | null };
}

const siteView = (site: SiteRow | null): RiskMatrixSite | null =>
  site && {
    id: site.id,
    name: site.name,
    companyName: site.company.name,
    timeZone: site.timeZone,
  };

const summaryOf = (row: VersionSummaryRow): RiskMatrixVersionSummary => ({
  id: row.id,
  number: row.number,
  status: row.status,
  createdAt: row.createdAt.toISOString(),
  createdBy: row.creator.email,
  publishedAt: row.publishedAt?.toISOString() ?? null,
  retiredAt: row.retiredAt?.toISOString() ?? null,
});

/**
 * Which matrices a scope reads: the tenant's, from anywhere (it applies everywhere); a
 * site's, with the permission on that site.
 */
function visibleTo(scope: AccessScope): object {
  if (scope.tenantWide) return {};
  return { OR: [{ siteId: null }, { site: { is: scope.siteFilter() } }] };
}

/** The tenant's matrix needs the permission on the whole tenant; a site's, on the site. */
function covers(scope: AccessScope, matrix: { siteId: string | null; site: SiteRow | null }) {
  if (matrix.siteId === null || matrix.site === null) return scope.tenantWide;
  return scope.coversSite({ id: matrix.site.id, companyId: matrix.site.companyId });
}

/** Stored content, read back through the shared schema: what was written was validated. */
const definitionOf = (value: unknown): RiskMatrixDefinition =>
  riskMatrixDefinitionSchema.parse(value);

/**
 * Risk matrices (lot P2-08): one for the whole tenant, one per site at most, each evolving
 * by versions. Only a draft changes; publishing it retires the version published before,
 * in the same unit of work; a published or retired version never changes again (database
 * trigger), and nothing is ever deleted, so an assessment always finds the version it was
 * made with. On a site, the site's published version applies, otherwise the tenant's.
 */
@Injectable()
export class RiskMatricesService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  list(actor: Actor, query: RiskMatrixListQuery): Promise<Paginated<RiskMatrixSummary>> {
    const level =
      query.level === 'tenant'
        ? { siteId: null }
        : query.level === 'site'
          ? { siteId: { not: null } }
          : {};
    const where = { AND: [visibleTo(actor.scopeOf(READ)), level] };
    return this.db.run(async (tx) => {
      const [rows, total] = await Promise.all([
        tx.riskMatrix.findMany({
          where,
          include: MATRIX_INCLUDE,
          orderBy: [
            { siteId: { sort: 'asc', nulls: 'first' } },
            { createdAt: 'asc' },
            { id: 'asc' },
          ],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        tx.riskMatrix.count({ where }),
      ]);
      return {
        items: rows.map((row) => this.toSummary(actor, row)),
        page: query.page,
        pageSize: query.pageSize,
        total,
      };
    });
  }

  /** Where the caller may create a matrix: the tenant if it has none, sites without one. */
  places(actor: Actor): Promise<RiskMatrixPlaces> {
    const scope = actor.scopeOf(MANAGE);
    return this.db.run(async (tx) => {
      const [tenantMatrix, sites] = await Promise.all([
        scope.tenantWide
          ? tx.riskMatrix.findFirst({ where: { siteId: null }, select: { id: true } })
          : null,
        tx.site.findMany({
          where: {
            AND: [{ archivedAt: null }, scope.siteFilter(), { riskMatrices: { none: {} } }],
          },
          select: SITE.select,
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
          take: SITE_LIMIT,
        }),
      ]);
      return {
        tenant: scope.tenantWide && tenantMatrix === null,
        sites: sites.map((site) => siteView(site) as RiskMatrixSite),
      };
    });
  }

  get(actor: Actor, id: string): Promise<RiskMatrixView> {
    return this.db.run(async (tx) => this.toView(actor, await this.requireVisible(tx, actor, id)));
  }

  getVersion(actor: Actor, matrixId: string, versionId: string): Promise<RiskMatrixVersionView> {
    return this.db.run(async (tx) =>
      this.toVersionView(actor, await this.requireVersion(tx, actor, matrixId, versionId)),
    );
  }

  /** The version that applies on a site: the site's published one, otherwise the tenant's. */
  resolved(actor: Actor, siteId: string): Promise<ResolvedRiskMatrix> {
    return this.db.run(async (tx) => {
      const site = await tx.site.findFirst({ where: { id: siteId }, select: SITE.select });
      // A site of another tenant, or outside the scope: the answer of an unknown site.
      if (!site || !actor.scopeOf(READ).coversSite(site)) throw notFound('Site');
      const published = await tx.riskMatrixVersion.findMany({
        where: {
          status: 'PUBLISHED',
          matrix: { OR: [{ siteId: null }, { siteId }] },
        },
        include: VERSION_INCLUDE,
      });
      const applies = resolveRiskMatrix(
        published.map((row) => ({ siteId: row.matrix.siteId, row })),
        siteId,
      );
      if (!applies) return { origin: null, version: null };
      return { origin: applies.origin, version: this.toVersionView(actor, applies.row) };
    });
  }

  history(actor: Actor, id: string): Promise<RiskMatrixHistoryEntry[]> {
    return this.db.run(async (tx) => {
      await this.requireVisible(tx, actor, id);
      const events = await tx.auditEvent.findMany({
        where: { resourceType: RESOURCE, resourceId: id },
        orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
        include: { actor: { select: { email: true } } },
        take: HISTORY_LIMIT,
      });
      return events.map((event) => {
        const metadata = (event.metadata ?? {}) as Record<string, unknown>;
        return {
          id: event.id,
          occurredAt: event.occurredAt.toISOString(),
          action: event.action,
          actorEmail: event.actor?.email ?? null,
          versionNumber: typeof metadata.versionNumber === 'number' ? metadata.versionNumber : null,
          fromStatus: asStatus(event.fromStatus),
          toStatus: asStatus(event.toStatus),
          reason: event.reason,
        };
      });
    });
  }

  /** The matrix of a place, with its first draft (version 1). */
  create(actor: Actor, input: CreateRiskMatrixRequest): Promise<RiskMatrixView> {
    const { id: clientId } = input;
    const scope = actor.scopeOf(MANAGE);
    return this.db.run(async (tx) => {
      if (clientId) {
        const existing = await tx.riskMatrix.findUnique({ where: { id: clientId } });
        if (existing) {
          // A retried creation (lost answer) gives the same matrix back to its author.
          if (existing.createdBy !== actor.userId) throw idTaken();
          return this.toView(actor, await this.requireVisible(tx, actor, existing.id));
        }
      }

      if (input.siteId) {
        const site = await tx.site.findFirst({
          where: { id: input.siteId },
          select: { ...SITE.select, archivedAt: true },
        });
        if (!site || !scope.coversSite(site)) throw notFound('Site');
        if (site.archivedAt !== null) throw failure('site_archived', 'The site is archived');
      } else if (!scope.tenantWide) {
        throw failure(
          'outside_scope',
          'The matrix of the whole tenant needs the permission on the whole tenant',
          HttpStatus.FORBIDDEN,
        );
      }
      const siteId = input.siteId ?? null;
      const taken = await tx.riskMatrix.findFirst({ where: { siteId }, select: { id: true } });
      if (taken) {
        throw failure(
          'matrix_exists',
          'This place already has a matrix: create a new version',
          HttpStatus.CONFLICT,
          { matrixId: taken.id },
        );
      }

      const id = clientId ?? uuidv7();
      const versionId = uuidv7();
      try {
        await tx.riskMatrix.create({
          data: { id, tenantId: actor.tenantId, siteId, createdBy: actor.userId },
        });
        await tx.riskMatrixVersion.create({
          data: {
            id: versionId,
            tenantId: actor.tenantId,
            matrixId: id,
            number: 1,
            definition: input.definition,
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        // Identifier used in another tenant (invisible here), or a concurrent creation for
        // the same place.
        if (isUniqueViolation(error)) {
          throw clientId ? idTaken() : failure('matrix_exists', 'This place already has a matrix');
        }
        throw error;
      }
      await this.audit.record(tx, {
        action: 'risk_matrix.created',
        resource: { type: RESOURCE, id },
        metadata: { siteId, versionId, versionNumber: 1 },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  /** A new draft, copied from the published version, or from the latest one. */
  createDraft(
    actor: Actor,
    matrixId: string,
    input: CreateRiskMatrixDraftRequest,
  ): Promise<RiskMatrixVersionView> {
    const { id: clientId } = input;
    return this.db.run(async (tx) => {
      const matrix = await this.requireManaged(tx, actor, matrixId);
      if (clientId) {
        const existing = await tx.riskMatrixVersion.findUnique({ where: { id: clientId } });
        if (existing) {
          if (existing.createdBy !== actor.userId || existing.matrixId !== matrixId) {
            throw idTaken();
          }
          return this.toVersionView(
            actor,
            await this.requireVersion(tx, actor, matrixId, existing.id),
          );
        }
      }
      if (matrix.versions.some((version) => version.status === 'DRAFT')) {
        throw failure('draft_exists', 'The matrix already has a draft');
      }
      const base =
        matrix.versions.find((version) => version.status === 'PUBLISHED') ?? matrix.versions[0];
      if (!base) throw new Error(`Risk matrix ${matrixId} has no version`);
      const source = await tx.riskMatrixVersion.findUniqueOrThrow({
        where: { id: base.id },
        select: { definition: true },
      });
      // Bumping the matrix serialises the numbering of its versions.
      await tx.riskMatrix.update({
        where: { id: matrixId },
        data: { version: { increment: 1 } },
        select: { id: true },
      });
      const number = Math.max(...matrix.versions.map((version) => version.number)) + 1;
      const id = clientId ?? uuidv7();
      try {
        await tx.riskMatrixVersion.create({
          data: {
            id,
            tenantId: actor.tenantId,
            matrixId,
            number,
            definition: definitionOf(source.definition),
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw clientId ? idTaken() : failure('draft_exists', 'The matrix already has a draft');
        }
        throw error;
      }
      await this.audit.record(tx, {
        action: 'risk_matrix.draft_created',
        resource: { type: RESOURCE, id: matrixId },
        metadata: { versionId: id, versionNumber: number, copiedFrom: base.number },
      });
      return this.toVersionView(actor, await this.requireVersion(tx, actor, matrixId, id));
    });
  }

  /** Replaces the content of a draft, with the version that was read. */
  updateDraft(
    actor: Actor,
    matrixId: string,
    versionId: string,
    input: UpdateRiskMatrixDraftRequest,
  ): Promise<RiskMatrixVersionView> {
    return this.db.run(async (tx) => {
      const row = await this.requireVersion(tx, actor, matrixId, versionId);
      if (!covers(actor.scopeOf(MANAGE), row.matrix)) {
        throw forbidden('Changing this matrix needs risk-matrix:manage on its place');
      }
      if (row.status !== 'DRAFT') throw failure('not_draft', 'Only a draft can change');
      if (row.version !== input.version) throw stale();
      const { count } = await tx.riskMatrixVersion.updateMany({
        where: { id: versionId, version: input.version, status: 'DRAFT' },
        data: { definition: input.definition, version: { increment: 1 } },
      });
      if (count === 0) throw stale();
      await this.audit.record(tx, {
        action: 'risk_matrix.draft_updated',
        resource: { type: RESOURCE, id: matrixId },
        metadata: {
          versionId,
          versionNumber: row.number,
          likelihoodSteps: input.definition.likelihood.length,
          severitySteps: input.definition.severity.length,
          levels: input.definition.levels.length,
        },
      });
      return this.toVersionView(actor, await this.requireVersion(tx, actor, matrixId, versionId));
    });
  }

  transition(
    actor: Actor,
    matrixId: string,
    versionId: string,
    input: RiskMatrixTransitionRequest,
  ): Promise<RiskMatrixVersionView> {
    return this.db.run(async (tx) => {
      const row = await this.requireVersion(tx, actor, matrixId, versionId);
      const rule = RISK_MATRIX_WORKFLOW.authorize({
        from: row.status,
        action: input.action,
        reason: input.reason,
        context: {},
        holds: (permission) => covers(actor.scopeOf(permission), row.matrix),
      });
      if (row.version !== input.version) throw stale();
      const now = this.clock.now();

      if (input.action === 'publish') {
        const gaps = riskMatrixGaps(definitionOf(row.definition));
        if (gaps.length > 0) {
          throw failure('matrix_incomplete', 'The draft is not complete', HttpStatus.CONFLICT, {
            gaps,
          });
        }
        // The version published until now is retired first: one published version at most.
        const previous = await tx.riskMatrixVersion.findFirst({
          where: { matrixId, status: 'PUBLISHED' },
          select: { id: true, number: true },
        });
        if (previous) {
          await tx.riskMatrixVersion.update({
            where: { id: previous.id },
            data: { status: 'RETIRED', retiredAt: now, version: { increment: 1 } },
          });
          await this.audit.record(tx, {
            action: 'risk_matrix.version_retired',
            resource: { type: RESOURCE, id: matrixId },
            transition: { from: 'PUBLISHED', to: 'RETIRED' },
            metadata: {
              action: 'superseded',
              versionId: previous.id,
              versionNumber: previous.number,
              supersededBy: row.number,
            },
          });
        }
      }

      const { count } = await tx.riskMatrixVersion.updateMany({
        where: { id: versionId, version: input.version, status: row.status },
        data: {
          status: rule.to,
          ...(input.action === 'publish'
            ? { publishedAt: now, publishedBy: actor.userId }
            : { retiredAt: now }),
          version: { increment: 1 },
        },
      });
      if (count === 0) throw stale();
      await this.audit.record(
        tx,
        RISK_MATRIX_WORKFLOW.auditEntry(rule, { type: RESOURCE, id: matrixId }, input.reason, {
          versionId,
          versionNumber: row.number,
        }),
      );
      return this.toVersionView(actor, await this.requireVersion(tx, actor, matrixId, versionId));
    });
  }

  // ---------------------------------------------------------------- reading

  private async requireVisible(
    tx: TenantTransaction,
    actor: Actor,
    id: string,
  ): Promise<MatrixRow> {
    const row = await tx.riskMatrix.findFirst({
      where: { AND: [{ id }, visibleTo(actor.scopeOf(READ))] },
      include: MATRIX_INCLUDE,
    });
    if (!row) throw notFound('Risk matrix');
    return row;
  }

  /** A matrix the caller sees (404 otherwise) and manages (403 otherwise). */
  private async requireManaged(tx: TenantTransaction, actor: Actor, id: string) {
    const row = await this.requireVisible(tx, actor, id);
    if (!covers(actor.scopeOf(MANAGE), row)) {
      throw forbidden('Changing this matrix needs risk-matrix:manage on its place');
    }
    return row;
  }

  private async requireVersion(
    tx: TenantTransaction,
    actor: Actor,
    matrixId: string,
    versionId: string,
  ): Promise<VersionRow> {
    const row = await tx.riskMatrixVersion.findFirst({
      where: { id: versionId, matrixId, matrix: visibleTo(actor.scopeOf(READ)) },
      include: VERSION_INCLUDE,
    });
    if (!row) throw notFound('Risk matrix version');
    return row;
  }

  private toSummary(actor: Actor, row: MatrixRow): RiskMatrixSummary {
    const published = row.versions.find((version) => version.status === 'PUBLISHED');
    const draft = row.versions.find((version) => version.status === 'DRAFT');
    return {
      id: row.id,
      site: siteView(row.site),
      published: published?.publishedAt
        ? {
            id: published.id,
            number: published.number,
            publishedAt: published.publishedAt.toISOString(),
          }
        : null,
      draft: draft ? { id: draft.id, number: draft.number } : null,
      canManage: covers(actor.scopeOf(MANAGE), row),
    };
  }

  private toView(actor: Actor, row: MatrixRow): RiskMatrixView {
    return {
      ...this.toSummary(actor, row),
      createdAt: row.createdAt.toISOString(),
      versions: row.versions.map(summaryOf),
    };
  }

  private toVersionView(actor: Actor, row: VersionRow): RiskMatrixVersionView {
    const definition = definitionOf(row.definition);
    const gaps = row.status === 'DRAFT' ? riskMatrixGaps(definition) : [];
    const manages = covers(actor.scopeOf(MANAGE), row.matrix);
    return {
      ...summaryOf(row),
      matrixId: row.matrixId,
      site: siteView(row.matrix.site),
      definition,
      gaps,
      version: row.version,
      // Publishing is offered only once nothing is missing; the service checks it again.
      availableActions: RISK_MATRIX_WORKFLOW.available(row.status, {}, (permission) =>
        covers(actor.scopeOf(permission), row.matrix),
      ).filter((action) => action !== 'publish' || gaps.length === 0),
      canEdit: row.status === 'DRAFT' && manages,
    };
  }
}
