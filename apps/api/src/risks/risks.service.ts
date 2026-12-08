import { HttpStatus, Injectable } from '@nestjs/common';
import {
  assessRisk,
  type CreateRiskAssessmentRequest,
  type CreateRiskRequest,
  ERROR_CODES,
  type Paginated,
  PERMISSIONS,
  type RiskAssessmentBlocker,
  riskAssessmentBlockers,
  type RiskAssessmentMatrix,
  type RiskAssessmentStatus,
  type RiskAssessmentSummary,
  type RiskAssessmentTransitionRequest,
  type RiskAssessmentView,
  type RiskErrorReason,
  type RiskHistoryEntry,
  type RiskLevelView,
  type RiskListQuery,
  type RiskMatrixDefinition,
  riskMatrixDefinitionSchema,
  type RiskMeasure,
  riskMeasureSchema,
  RISK_NUMBER_DEFAULTS,
  type RiskRating,
  type RiskSite,
  type RiskStatus,
  type RiskSummary,
  type RiskTransitionRequest,
  type RiskView,
  resolveRiskMatrix,
  type UpdateRiskAssessmentRequest,
  type UpdateRiskRequest,
} from '@qhse/shared';
import type { ExportParams } from '@qhse/shared';
import { z } from 'zod';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import {
  assertExportable,
  exportAuditEntry,
  exportContext,
  type ExportTable,
} from '../exports/exports.js';
import { NumberingService } from '../numbering/numbering.service.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import { riskTable } from './risk-export.js';
import { RISK_ASSESSMENT_WORKFLOW, RISK_WORKFLOW } from './risk.workflow.js';

const READ = PERMISSIONS.RISK_READ;
const MANAGE = PERMISSIONS.RISK_MANAGE;
const EXPORT = PERMISSIONS.RISK_EXPORT;
const UNIQUE_VIOLATION = 'P2002';
const HISTORY_LIMIT = 500;
const SITE_LIMIT = 500;
const RESOURCE = 'risk';

const notFound = (what: string) => new AppException(ERROR_CODES.NOT_FOUND, `${what} not found`);
const failure = (reason: RiskErrorReason, message: string) =>
  new AppException(ERROR_CODES.CONFLICT, message, {
    status: HttpStatus.CONFLICT,
    details: { reason },
  });
const forbidden = (message: string) => new AppException(ERROR_CODES.FORBIDDEN, message);
const idTaken = () => failure('id_taken', 'This identifier is already used');
const stale = () => failure('stale_version', 'The record was modified meanwhile; reload it');
const notEditable = () => failure('not_editable', 'An archived risk is read-only');
const isUniqueViolation = (error: unknown) =>
  (error as { code?: string }).code === UNIQUE_VIOLATION;

const BLOCKER_MESSAGES: Record<RiskAssessmentBlocker, string> = {
  no_matrix: 'No published risk matrix applies on the site',
  assessment_incomplete: 'Both ratings, initial and residual, are needed',
  rating_out_of_range: 'A rating is outside the scales of the matrix',
  measures_required: 'This level of risk demands at least one control measure',
};

const SITE = {
  select: {
    id: true,
    name: true,
    companyId: true,
    timeZone: true,
    archivedAt: true,
    company: { select: { name: true } },
  },
} as const;
const PERSON = { select: { id: true, email: true } } as const;
const MATRIX_VERSION = {
  select: { id: true, number: true, matrixId: true, definition: true },
} as const;
const ASSESSMENT_SUMMARY = {
  id: true,
  number: true,
  status: true,
  initialLevel: true,
  residualLevel: true,
  createdAt: true,
  validatedAt: true,
  creator: PERSON,
  validator: PERSON,
  matrixVersion: MATRIX_VERSION,
} as const;
const RISK_INCLUDE = {
  site: SITE,
  creator: PERSON,
  assessments: { select: ASSESSMENT_SUMMARY, orderBy: { number: 'desc' as const } },
} as const;
const ASSESSMENT_INCLUDE = {
  creator: PERSON,
  validator: PERSON,
  matrixVersion: MATRIX_VERSION,
  risk: { select: { id: true, number: true, status: true, siteId: true, site: SITE } },
} as const;

interface SiteRow {
  id: string;
  name: string;
  companyId: string;
  timeZone: string;
  archivedAt: Date | null;
  company: { name: string };
}

interface Person {
  id: string;
  email: string;
}

interface MatrixVersionRow {
  id: string;
  number: number;
  matrixId: string;
  definition: unknown;
}

interface AssessmentSummaryRow {
  id: string;
  number: number;
  status: RiskAssessmentStatus;
  initialLevel: string | null;
  residualLevel: string | null;
  createdAt: Date;
  validatedAt: Date | null;
  creator: Person;
  validator: Person | null;
  matrixVersion: MatrixVersionRow | null;
}

interface RiskRow {
  id: string;
  number: string;
  status: RiskStatus;
  siteId: string;
  activity: string;
  hazard: string;
  consequences: string;
  createdAt: Date;
  updatedAt: Date;
  archivedAt: Date | null;
  version: number;
  site: SiteRow;
  creator: Person;
  assessments: AssessmentSummaryRow[];
}

interface AssessmentRow extends AssessmentSummaryRow {
  riskId: string;
  initialLikelihood: number | null;
  initialSeverity: number | null;
  residualLikelihood: number | null;
  residualSeverity: number | null;
  measures: unknown;
  matrixVersionId: string | null;
  version: number;
  risk: { id: string; number: string; status: RiskStatus; siteId: string; site: SiteRow };
}

/** The matrix version in force on a site, and where it comes from. */
interface ApplicableMatrix {
  matrixId: string;
  versionId: string;
  number: number;
  origin: 'site' | 'tenant';
  definition: RiskMatrixDefinition;
}

/** Stored content, read back through the shared schemas: what was written was validated. */
const definitionOf = (value: unknown): RiskMatrixDefinition =>
  riskMatrixDefinitionSchema.parse(value);
const measuresOf = (value: unknown): RiskMeasure[] => z.array(riskMeasureSchema).parse(value);

const location = (site: SiteRow) => ({ id: site.id, companyId: site.companyId });

function levelView(definition: RiskMatrixDefinition | null, code: string | null) {
  const level = definition?.levels.find((item) => item.code === code);
  return level ? ({ ...level } satisfies RiskLevelView) : null;
}

const ratingsOf = (row: AssessmentRow) => ({
  initial: { likelihood: row.initialLikelihood, severity: row.initialSeverity },
  residual: { likelihood: row.residualLikelihood, severity: row.residualSeverity },
});

/** A risk is seen by whoever reads or manages the risks of its site. */
function visibleTo(actor: Actor): object {
  return {
    OR: [READ, MANAGE].map((permission) => ({
      site: { is: actor.scopeOf(permission).siteFilter() },
    })),
  };
}

/**
 * Risk register (lot P2-09).
 *
 * A risk is located on a site: whoever holds `risk:read` or `risk:manage` there sees it;
 * elsewhere it does not exist (404). `risk:manage` on the site records it, describes it,
 * archives it and drafts its assessments; `risk:validate` validates them. Levels are
 * computed here from the matrix in force on the site (P2-08), never taken from the client.
 * A draft follows the matrix in force; validation fixes the version it was rated on, and
 * supersedes the assessment in force in the same unit of work. A validated or superseded
 * assessment never changes (database trigger), so publishing a new matrix changes none.
 */
@Injectable()
export class RisksService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly numbering: NumberingService,
  ) {}

  list(actor: Actor, query: RiskListQuery): Promise<Paginated<RiskSummary>> {
    const where = this.listWhere(actor, query);
    return this.db.run(async (tx) => {
      const [rows, total] = await Promise.all([
        tx.risk.findMany({
          where,
          include: RISK_INCLUDE,
          orderBy: [{ [query.sort]: query.order }, { id: 'asc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        tx.risk.count({ where }),
      ]);
      return {
        items: rows.map((row) => this.toSummary(row)),
        page: query.page,
        pageSize: query.pageSize,
        total,
      };
    });
  }

  /**
   * The list as a file (lot P2-15): the rows of the list with these filters, every page,
   * narrowed to the sites where the caller may export; refused over the maximum.
   */
  exportRows(
    actor: Actor,
    query: RiskListQuery,
    params: ExportParams,
  ): Promise<{ table: ExportTable; at: Date }> {
    const where = {
      AND: [this.listWhere(actor, query), { site: { is: actor.scopeOf(EXPORT).siteFilter() } }],
    };
    return this.db.run(async (tx) => {
      assertExportable(await tx.risk.count({ where }));
      const rows = await tx.risk.findMany({
        where,
        include: RISK_INCLUDE,
        orderBy: [{ [query.sort]: query.order }, { id: 'asc' }],
      });
      await this.audit.record(tx, exportAuditEntry('risks', params, query, rows.length));
      const summaries = rows.map((row) => this.toSummary(row));
      return { table: riskTable(summaries, exportContext(params.locale)), at: this.clock.now() };
    });
  }

  /** What the list shows with these filters (shared by the list and its export). */
  private listWhere(actor: Actor, query: RiskListQuery): object {
    const search = query.search
      ? {
          OR: (['number', 'hazard', 'activity'] as const).map((field) => ({
            [field]: { contains: query.search, mode: 'insensitive' as const },
          })),
        }
      : {};
    return {
      AND: [
        visibleTo(actor),
        { status: query.status },
        query.siteId ? { siteId: query.siteId } : {},
        query.residualLevel
          ? {
              assessments: {
                some: { status: 'VALIDATED' as const, residualLevel: query.residualLevel },
              },
            }
          : {},
        query.unassessed === true
          ? { assessments: { none: { status: 'VALIDATED' as const } } }
          : {},
        query.unassessed === false
          ? { assessments: { some: { status: 'VALIDATED' as const } } }
          : {},
        search,
      ],
    };
  }

  creationSites(actor: Actor): Promise<RiskSite[]> {
    return this.db.run(async (tx) => {
      const sites = await tx.site.findMany({
        where: { AND: [{ archivedAt: null }, actor.scopeOf(MANAGE).siteFilter()] },
        select: SITE.select,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: SITE_LIMIT,
      });
      return sites.map((site) => ({
        id: site.id,
        name: site.name,
        companyName: site.company.name,
        timeZone: site.timeZone,
      }));
    });
  }

  get(actor: Actor, id: string): Promise<RiskView> {
    return this.db.run(async (tx) => this.toView(actor, await this.requireVisible(tx, actor, id)));
  }

  /**
   * What the CAPA module needs to create an action from a risk: it never reads this
   * module's tables. Unknown or outside the caller's scope: 404.
   */
  actionSource(
    actor: Actor,
    id: string,
  ): Promise<{ id: string; number: string; siteId: string; settled: boolean }> {
    return this.db.run(async (tx) => {
      const risk = await tx.risk.findFirst({
        where: { AND: [{ id }, visibleTo(actor)] },
        select: { id: true, number: true, siteId: true, status: true },
      });
      if (!risk) throw notFound('Risk');
      return {
        id: risk.id,
        number: risk.number,
        siteId: risk.siteId,
        settled: risk.status === 'ARCHIVED',
      };
    });
  }

  history(actor: Actor, id: string): Promise<RiskHistoryEntry[]> {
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
          assessmentNumber:
            typeof metadata.assessmentNumber === 'number' ? metadata.assessmentNumber : null,
          fromStatus: event.fromStatus,
          toStatus: event.toStatus,
          reason: event.reason,
        };
      });
    });
  }

  create(actor: Actor, input: CreateRiskRequest): Promise<RiskView> {
    const { id: clientId } = input;
    return this.db.run(async (tx) => {
      if (clientId) {
        const existing = await tx.risk.findUnique({ where: { id: clientId } });
        if (existing) {
          // A retried creation (lost answer) gives the same risk back to its author.
          if (existing.createdBy !== actor.userId) throw idTaken();
          return this.toView(actor, await this.requireVisible(tx, actor, existing.id));
        }
      }
      const site = await tx.site.findFirst({ where: { id: input.siteId }, select: SITE.select });
      if (!site || !actor.scopeOf(MANAGE).coversSite(location(site))) throw notFound('Site');
      if (site.archivedAt !== null) throw failure('site_archived', 'The site is archived');

      const id = clientId ?? uuidv7();
      const number = await this.numbering.next(tx, 'risk', RISK_NUMBER_DEFAULTS);
      try {
        await tx.risk.create({
          data: {
            id,
            tenantId: actor.tenantId,
            number,
            siteId: site.id,
            activity: input.activity,
            hazard: input.hazard,
            consequences: input.consequences,
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        // Identifier used in another tenant (invisible here) or by a concurrent creation.
        if (clientId && isUniqueViolation(error)) throw idTaken();
        throw error;
      }
      await this.audit.record(tx, {
        action: 'risk.created',
        resource: { type: RESOURCE, id },
        metadata: { number, siteId: site.id },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  update(actor: Actor, id: string, input: UpdateRiskRequest): Promise<RiskView> {
    return this.db.run(async (tx) => {
      const risk = await this.requireManaged(tx, actor, id);
      if (risk.status !== 'ACTIVE') throw notEditable();
      if (risk.version !== input.version) throw stale();
      const fields = (['activity', 'hazard', 'consequences'] as const).filter(
        (field) => input[field] !== undefined && input[field] !== risk[field],
      );
      if (fields.length === 0) return this.toView(actor, risk);
      const { count } = await tx.risk.updateMany({
        where: { id, version: input.version, status: 'ACTIVE' },
        data: {
          ...Object.fromEntries(fields.map((field) => [field, input[field]])),
          version: { increment: 1 },
        },
      });
      if (count === 0) throw stale();
      await this.audit.record(tx, {
        action: 'risk.updated',
        resource: { type: RESOURCE, id },
        metadata: { fields },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  transition(actor: Actor, id: string, input: RiskTransitionRequest): Promise<RiskView> {
    return this.db.run(async (tx) => {
      const risk = await this.requireVisible(tx, actor, id);
      const rule = RISK_WORKFLOW.authorize({
        from: risk.status,
        action: input.action,
        reason: input.reason,
        context: {},
        holds: (permission) => actor.scopeOf(permission).coversSite(location(risk.site)),
      });
      if (risk.version !== input.version) throw stale();
      const { count } = await tx.risk.updateMany({
        where: { id, version: input.version, status: risk.status },
        data: {
          status: rule.to,
          archivedAt: rule.to === 'ARCHIVED' ? this.clock.now() : null,
          version: { increment: 1 },
        },
      });
      if (count === 0) throw stale();
      await this.audit.record(
        tx,
        RISK_WORKFLOW.auditEntry(rule, { type: RESOURCE, id }, input.reason, {}),
      );
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  // ---------------------------------------------------------------- assessments

  getAssessment(actor: Actor, riskId: string, assessmentId: string): Promise<RiskAssessmentView> {
    return this.db.run(async (tx) => {
      const row = await this.requireAssessment(tx, actor, riskId, assessmentId);
      return this.toAssessmentView(tx, actor, row);
    });
  }

  /** A draft, copied from the assessment in force if there is one. */
  createAssessment(
    actor: Actor,
    riskId: string,
    input: CreateRiskAssessmentRequest,
  ): Promise<RiskAssessmentView> {
    const { id: clientId } = input;
    return this.db.run(async (tx) => {
      const risk = await this.requireManaged(tx, actor, riskId);
      if (clientId) {
        const existing = await tx.riskAssessment.findUnique({ where: { id: clientId } });
        if (existing) {
          if (existing.createdBy !== actor.userId || existing.riskId !== riskId) throw idTaken();
          const row = await this.requireAssessment(tx, actor, riskId, existing.id);
          return this.toAssessmentView(tx, actor, row);
        }
      }
      if (risk.status !== 'ACTIVE') throw notEditable();
      if (risk.assessments.some((item) => item.status === 'DRAFT')) {
        throw failure('draft_exists', 'The risk already has an assessment draft');
      }
      const inForce = risk.assessments.find((item) => item.status === 'VALIDATED');
      const base = inForce
        ? await tx.riskAssessment.findUniqueOrThrow({ where: { id: inForce.id } })
        : null;
      const initial = {
        likelihood: base?.initialLikelihood ?? null,
        severity: base?.initialSeverity ?? null,
      };
      const residual = {
        likelihood: base?.residualLikelihood ?? null,
        severity: base?.residualSeverity ?? null,
      };
      const measures = base ? measuresOf(base.measures) : [];
      const matrix = await this.applicableMatrix(tx, risk.siteId);
      const number = Math.max(0, ...risk.assessments.map((item) => item.number)) + 1;
      const id = clientId ?? uuidv7();
      try {
        await tx.riskAssessment.create({
          data: {
            id,
            tenantId: actor.tenantId,
            riskId,
            number,
            ...this.ratingColumns(matrix, initial, residual),
            measures,
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw clientId
            ? idTaken()
            : failure('draft_exists', 'The risk already has an assessment draft');
        }
        throw error;
      }
      await this.audit.record(tx, {
        action: 'risk.assessment_created',
        resource: { type: RESOURCE, id: riskId },
        metadata: {
          assessmentId: id,
          assessmentNumber: number,
          copiedFrom: inForce?.number ?? null,
        },
      });
      const row = await this.requireAssessment(tx, actor, riskId, id);
      return this.toAssessmentView(tx, actor, row);
    });
  }

  /** Replaces the ratings and measures of a draft; the server computes the levels. */
  updateAssessment(
    actor: Actor,
    riskId: string,
    assessmentId: string,
    input: UpdateRiskAssessmentRequest,
  ): Promise<RiskAssessmentView> {
    return this.db.run(async (tx) => {
      const row = await this.requireAssessment(tx, actor, riskId, assessmentId);
      if (!actor.scopeOf(MANAGE).coversSite(location(row.risk.site))) {
        throw forbidden('Assessing this risk needs risk:manage on its site');
      }
      if (row.risk.status !== 'ACTIVE') throw notEditable();
      if (row.status !== 'DRAFT') throw failure('not_draft', 'Only a draft can change');
      if (row.version !== input.version) throw stale();
      const matrix = await this.applicableMatrix(tx, row.risk.siteId);
      if (
        matrix &&
        riskAssessmentBlockers(matrix.definition, input).includes('rating_out_of_range')
      ) {
        throw failure('rating_out_of_range', BLOCKER_MESSAGES.rating_out_of_range);
      }
      const { count } = await tx.riskAssessment.updateMany({
        where: { id: assessmentId, version: input.version, status: 'DRAFT' },
        data: {
          ...this.ratingColumns(matrix, input.initial, input.residual),
          measures: input.measures,
          version: { increment: 1 },
        },
      });
      if (count === 0) throw stale();
      await this.audit.record(tx, {
        action: 'risk.assessment_updated',
        resource: { type: RESOURCE, id: riskId },
        metadata: {
          assessmentId,
          assessmentNumber: row.number,
          matrixVersionId: matrix?.versionId ?? null,
          measures: input.measures.length,
        },
      });
      const updated = await this.requireAssessment(tx, actor, riskId, assessmentId);
      return this.toAssessmentView(tx, actor, updated);
    });
  }

  /**
   * Validates a draft on the matrix in force now: its levels are computed again, the
   * version is fixed, and the assessment in force until now is superseded.
   */
  transitionAssessment(
    actor: Actor,
    riskId: string,
    assessmentId: string,
    input: RiskAssessmentTransitionRequest,
  ): Promise<RiskAssessmentView> {
    return this.db.run(async (tx) => {
      const row = await this.requireAssessment(tx, actor, riskId, assessmentId);
      const rule = RISK_ASSESSMENT_WORKFLOW.authorize({
        from: row.status,
        action: input.action,
        reason: input.reason,
        context: {},
        holds: (permission) => actor.scopeOf(permission).coversSite(location(row.risk.site)),
      });
      if (row.risk.status !== 'ACTIVE') throw notEditable();
      if (row.version !== input.version) throw stale();
      const matrix = await this.applicableMatrix(tx, row.risk.siteId);
      const ratings = ratingsOf(row);
      const [blocker] = riskAssessmentBlockers(matrix?.definition ?? null, {
        ...ratings,
        measures: measuresOf(row.measures),
      });
      if (blocker || !matrix) {
        const reason = blocker ?? 'no_matrix';
        throw failure(reason, BLOCKER_MESSAGES[reason]);
      }
      const now = this.clock.now();

      // The assessment in force until now is superseded first: one in force at most.
      const previous = await tx.riskAssessment.findFirst({
        where: { riskId, status: 'VALIDATED' },
        select: { id: true, number: true },
      });
      if (previous) {
        await tx.riskAssessment.update({
          where: { id: previous.id },
          data: { status: 'SUPERSEDED', supersededAt: now, version: { increment: 1 } },
        });
        await this.audit.record(tx, {
          action: 'risk.assessment_superseded',
          resource: { type: RESOURCE, id: riskId },
          transition: { from: 'VALIDATED', to: 'SUPERSEDED' },
          metadata: {
            assessmentId: previous.id,
            assessmentNumber: previous.number,
            supersededBy: row.number,
          },
        });
      }

      const columns = this.ratingColumns(matrix, ratings.initial, ratings.residual);
      const { count } = await tx.riskAssessment.updateMany({
        where: { id: assessmentId, version: input.version, status: 'DRAFT' },
        data: {
          ...columns,
          status: rule.to,
          validatedAt: now,
          validatedBy: actor.userId,
          version: { increment: 1 },
        },
      });
      if (count === 0) throw stale();
      await this.audit.record(
        tx,
        RISK_ASSESSMENT_WORKFLOW.auditEntry(rule, { type: RESOURCE, id: riskId }, input.reason, {
          assessmentId,
          assessmentNumber: row.number,
          matrixVersionId: matrix.versionId,
          initialLevel: columns.initialLevel,
          residualLevel: columns.residualLevel,
        }),
      );
      const updated = await this.requireAssessment(tx, actor, riskId, assessmentId);
      return this.toAssessmentView(tx, actor, updated);
    });
  }

  /**
   * The matrix version in force on a site, if any, for another domain that rates on it
   * (task analyses, P3-04). No visibility check: the caller already located its record.
   */
  matrixInForce(siteId: string): Promise<RiskAssessmentMatrix | null> {
    return this.db.run((tx) => this.applicableMatrix(tx, siteId));
  }

  /** A matrix version by its identifier, with where it applies; `null` if unknown. */
  matrixVersion(versionId: string): Promise<RiskAssessmentMatrix | null> {
    return this.db.run(async (tx) => {
      const row = await tx.riskMatrixVersion.findUnique({
        where: { id: versionId },
        select: { ...MATRIX_VERSION.select, matrix: { select: { siteId: true } } },
      });
      if (!row) return null;
      return {
        matrixId: row.matrixId,
        versionId: row.id,
        number: row.number,
        origin: row.matrix.siteId === null ? 'tenant' : 'site',
        definition: definitionOf(row.definition),
      };
    });
  }

  // ---------------------------------------------------------------- internals

  /** The version published on the site's own matrix, otherwise on the tenant's. */
  private async applicableMatrix(
    tx: TenantTransaction,
    siteId: string,
  ): Promise<ApplicableMatrix | null> {
    const published = await tx.riskMatrixVersion.findMany({
      where: { status: 'PUBLISHED', matrix: { OR: [{ siteId: null }, { siteId }] } },
      select: {
        id: true,
        number: true,
        matrixId: true,
        definition: true,
        matrix: { select: { siteId: true } },
      },
    });
    const applies = resolveRiskMatrix(
      published.map((row) => ({ siteId: row.matrix.siteId, row })),
      siteId,
    );
    if (!applies) return null;
    return {
      matrixId: applies.row.matrixId,
      versionId: applies.row.id,
      number: applies.row.number,
      origin: applies.origin,
      definition: definitionOf(applies.row.definition),
    };
  }

  /** The columns of a rating pair, with its levels computed on the matrix (if any). */
  private ratingColumns(
    matrix: ApplicableMatrix | null,
    initial: RiskRating,
    residual: RiskRating,
  ) {
    const levels = matrix ? assessRisk(matrix.definition, initial, residual) : null;
    return {
      initialLikelihood: initial.likelihood,
      initialSeverity: initial.severity,
      residualLikelihood: residual.likelihood,
      residualSeverity: residual.severity,
      initialLevel: levels?.initial?.code ?? null,
      residualLevel: levels?.residual?.code ?? null,
      matrixVersionId: matrix?.versionId ?? null,
    };
  }

  private async requireVisible(tx: TenantTransaction, actor: Actor, id: string): Promise<RiskRow> {
    const row = await tx.risk.findFirst({
      where: { AND: [{ id }, visibleTo(actor)] },
      include: RISK_INCLUDE,
    });
    if (!row) throw notFound('Risk');
    return row;
  }

  /** A risk the caller sees (404 otherwise) and manages (403 otherwise). */
  private async requireManaged(tx: TenantTransaction, actor: Actor, id: string) {
    const row = await this.requireVisible(tx, actor, id);
    if (!actor.scopeOf(MANAGE).coversSite(location(row.site))) {
      throw forbidden('Changing this risk needs risk:manage on its site');
    }
    return row;
  }

  private async requireAssessment(
    tx: TenantTransaction,
    actor: Actor,
    riskId: string,
    assessmentId: string,
  ): Promise<AssessmentRow> {
    const row = await tx.riskAssessment.findFirst({
      where: { id: assessmentId, riskId, risk: visibleTo(actor) },
      include: ASSESSMENT_INCLUDE,
    });
    if (!row) throw notFound('Risk assessment');
    return row;
  }

  private assessmentSummary(row: AssessmentSummaryRow): RiskAssessmentSummary {
    const definition = row.matrixVersion ? definitionOf(row.matrixVersion.definition) : null;
    return {
      id: row.id,
      number: row.number,
      status: row.status,
      initialLevel: levelView(definition, row.initialLevel),
      residualLevel: levelView(definition, row.residualLevel),
      createdAt: row.createdAt.toISOString(),
      createdBy: row.creator,
      validatedAt: row.validatedAt?.toISOString() ?? null,
      validatedBy: row.validator,
    };
  }

  private toSummary(row: RiskRow): RiskSummary {
    const inForce = row.assessments.find((item) => item.status === 'VALIDATED');
    const levels = inForce ? this.assessmentSummary(inForce) : null;
    return {
      id: row.id,
      number: row.number,
      status: row.status,
      siteId: row.siteId,
      siteName: row.site.name,
      siteTimeZone: row.site.timeZone,
      activity: row.activity,
      hazard: row.hazard,
      initialLevel: levels?.initialLevel ?? null,
      residualLevel: levels?.residualLevel ?? null,
      assessedAt: levels?.validatedAt ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private toView(actor: Actor, row: RiskRow): RiskView {
    const manages = actor.scopeOf(MANAGE).coversSite(location(row.site));
    return {
      ...this.toSummary(row),
      consequences: row.consequences,
      companyName: row.site.company.name,
      createdBy: row.creator,
      archivedAt: row.archivedAt?.toISOString() ?? null,
      version: row.version,
      assessments: row.assessments.map((item) => this.assessmentSummary(item)),
      availableActions: RISK_WORKFLOW.available(row.status, {}, (permission) =>
        actor.scopeOf(permission).coversSite(location(row.site)),
      ),
      canManage: manages && row.status === 'ACTIVE',
    };
  }

  private async toAssessmentView(
    tx: TenantTransaction,
    actor: Actor,
    row: AssessmentRow,
  ): Promise<RiskAssessmentView> {
    const ratings = ratingsOf(row);
    const measures = measuresOf(row.measures);
    const draft = row.status === 'DRAFT';
    const site = location(row.risk.site);
    const active = row.risk.status === 'ACTIVE';

    // A draft is shown on the matrix in force now; a validated one on its own version.
    let matrix: RiskAssessmentMatrix | null = null;
    if (draft) {
      matrix = await this.applicableMatrix(tx, row.risk.siteId);
    } else if (row.matrixVersion) {
      const origin = await tx.riskMatrix.findUniqueOrThrow({
        where: { id: row.matrixVersion.matrixId },
        select: { siteId: true },
      });
      matrix = {
        matrixId: row.matrixVersion.matrixId,
        versionId: row.matrixVersion.id,
        number: row.matrixVersion.number,
        origin: origin.siteId === null ? 'tenant' : 'site',
        definition: definitionOf(row.matrixVersion.definition),
      };
    }
    const levels = matrix ? assessRisk(matrix.definition, ratings.initial, ratings.residual) : null;
    const blockers = draft
      ? riskAssessmentBlockers(matrix?.definition ?? null, { ...ratings, measures })
      : [];
    return {
      ...this.assessmentSummary(row),
      // A draft's levels follow the matrix in force; a validated one keeps its own.
      ...(draft
        ? {
            initialLevel: levels?.initial ? { ...levels.initial } : null,
            residualLevel: levels?.residual ? { ...levels.residual } : null,
          }
        : {}),
      riskId: row.riskId,
      riskNumber: row.risk.number,
      ...ratings,
      measures,
      matrix,
      blockers,
      siteTimeZone: row.risk.site.timeZone,
      version: row.version,
      availableActions: active
        ? RISK_ASSESSMENT_WORKFLOW.available(row.status, {}, (permission) =>
            actor.scopeOf(permission).coversSite(site),
          ).filter((action) => action !== 'validate' || blockers.length === 0)
        : [],
      canEdit: draft && active && actor.scopeOf(MANAGE).coversSite(site),
    };
  }
}
