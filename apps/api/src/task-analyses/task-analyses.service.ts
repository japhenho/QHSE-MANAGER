import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type CreateTaskAnalysisRequest,
  ERROR_CODES,
  EMPTY_TASK_ANALYSIS_CONTENT,
  type Paginated,
  type PermissionKey,
  PERMISSIONS,
  type RiskAssessmentMatrix,
  TASK_ANALYSIS_NUMBER_DEFAULTS,
  type TaskAnalysisContent,
  taskAnalysisBlockers,
  taskAnalysisContentSchema,
  type TaskAnalysisErrorReason,
  type TaskAnalysisHistoryEntry,
  type TaskAnalysisListQuery,
  type TaskAnalysisOptions,
  type TaskAnalysisSite,
  type TaskAnalysisStatus,
  type TaskAnalysisSummary,
  type TaskAnalysisTransitionRequest,
  type TaskAnalysisView,
  type UpdateTaskAnalysisRequest,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { NumberingService } from '../numbering/numbering.service.js';
import { RisksService } from '../risks/risks.service.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import { TASK_ANALYSIS_WORKFLOW } from './task-analysis.workflow.js';

const READ = PERMISSIONS.TASK_ANALYSIS_READ;
const MANAGE = PERMISSIONS.TASK_ANALYSIS_MANAGE;
const VALIDATE = PERMISSIONS.TASK_ANALYSIS_VALIDATE;
const RESOURCE = 'task_analysis';
const UNIQUE_VIOLATION = 'P2002';
const SITE_LIMIT = 500;
const COPY_SOURCE_LIMIT = 200;
const HISTORY_LIMIT = 500;

const notFound = (what: string) => new AppException(ERROR_CODES.NOT_FOUND, `${what} not found`);
const conflict = (reason: TaskAnalysisErrorReason, message: string) =>
  new AppException(ERROR_CODES.CONFLICT, message, {
    status: HttpStatus.CONFLICT,
    details: { reason },
  });
const outsideScope = () =>
  new AppException(ERROR_CODES.FORBIDDEN, 'This action is outside the scope of your role', {
    details: { reason: 'outside_scope' },
  });
const idTaken = () => conflict('id_taken', 'This identifier is already used');
const stale = () => conflict('stale_version', 'The analysis changed since it was read');
const isUniqueViolation = (error: unknown) =>
  (error as { code?: string }).code === UNIQUE_VIOLATION;

const USER = { select: { id: true, email: true } } as const;
const SITE = {
  select: {
    id: true,
    name: true,
    timeZone: true,
    companyId: true,
    archivedAt: true,
    company: { select: { name: true } },
  },
} as const;
/** What another module (a work permit) reads of an analysis. */
export interface TaskAnalysisReference {
  id: string;
  number: string;
  title: string;
  siteId: string;
  status: TaskAnalysisStatus;
}
const REFERENCE = { id: true, number: true, title: true, siteId: true, status: true } as const;

const INCLUDE = {
  site: SITE,
  creator: USER,
  submitter: USER,
  validator: USER,
  copiedFrom: { select: { id: true, number: true } },
} as const;

interface SiteRow {
  id: string;
  name: string;
  timeZone: string;
  companyId: string;
  company: { name: string };
}

type AnalysisRow = NonNullable<Awaited<ReturnType<TaskAnalysesService['findVisible']>>>;

const toSite = (site: SiteRow): TaskAnalysisSite => ({
  id: site.id,
  name: site.name,
  companyName: site.company.name,
  timeZone: site.timeZone,
});
const locationOf = (row: { site: { id: string; companyId: string } }) => ({
  id: row.site.id,
  companyId: row.site.companyId,
});
/** Stored content, read back through the shared schema: what was written was validated. */
const contentOf = (value: unknown): TaskAnalysisContent => taskAnalysisContentSchema.parse(value);

/** Analyses on the sites where the caller reads, manages or validates them. */
function visibleTo(actor: Actor): object {
  return {
    OR: [READ, MANAGE, VALIDATE].map((permission) => ({
      site: { is: actor.scopeOf(permission).siteFilter() },
    })),
  };
}

/**
 * Task analyses, JSA/JHA (lot P3-04).
 *
 * An analysis belongs to a site: whoever reads, manages or validates analyses there sees
 * it; elsewhere it does not exist (404). `task-analysis:manage` on the site writes a draft,
 * submits it and retires a validated one; `task-analysis:validate` returns a submitted
 * analysis with a reason or validates it — never its author nor its submitter. Levels are
 * computed on the risk matrix of the site, read through `RisksService` (never its tables):
 * a draft follows the matrix in force, submission fixes the version. What the database
 * also enforces (trigger): a submitted analysis has no blocker on its matrix; only a draft
 * is edited; a validated analysis is only retired; nothing is deleted.
 */
@Injectable()
export class TaskAnalysesService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly numbering: NumberingService,
    private readonly risks: RisksService,
  ) {}

  list(actor: Actor, query: TaskAnalysisListQuery): Promise<Paginated<TaskAnalysisSummary>> {
    return this.db.run(async (tx) => {
      const search = query.search?.trim();
      const where = {
        AND: [
          visibleTo(actor),
          ...(query.status ? [{ status: query.status }] : []),
          ...(query.siteId ? [{ siteId: query.siteId }] : []),
          ...(search
            ? [
                {
                  OR: [
                    { number: { contains: search, mode: 'insensitive' as const } },
                    { title: { contains: search, mode: 'insensitive' as const } },
                  ],
                },
              ]
            : []),
        ],
      };
      const [rows, total] = await Promise.all([
        tx.taskAnalysis.findMany({
          where,
          include: { site: SITE },
          orderBy: [{ updatedAt: 'desc' }, { number: 'desc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        tx.taskAnalysis.count({ where }),
      ]);
      return {
        items: rows.map((row) => this.summaryOf(row, contentOf(row.content))),
        page: query.page,
        pageSize: query.pageSize,
        total,
      };
    });
  }

  /** Active sites where the caller writes analyses, and the validated ones to copy. */
  options(actor: Actor): Promise<TaskAnalysisOptions> {
    return this.db.run(async (tx) => {
      const [sites, sources] = await Promise.all([
        tx.site.findMany({
          where: { AND: [{ archivedAt: null }, actor.scopeOf(MANAGE).siteFilter()] },
          select: SITE.select,
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
          take: SITE_LIMIT,
        }),
        tx.taskAnalysis.findMany({
          where: { AND: [visibleTo(actor), { status: 'VALIDATED' }] },
          select: { id: true, number: true, title: true, site: { select: { name: true } } },
          orderBy: [{ number: 'asc' }],
          take: COPY_SOURCE_LIMIT,
        }),
      ]);
      return {
        sites: sites.map(toSite),
        copySources: sources.map((row) => ({
          id: row.id,
          number: row.number,
          title: row.title,
          siteName: row.site.name,
        })),
      };
    });
  }

  get(actor: Actor, id: string): Promise<TaskAnalysisView> {
    return this.db.run(async (tx) => this.toView(actor, await this.requireVisible(tx, actor, id)));
  }

  history(actor: Actor, id: string): Promise<TaskAnalysisHistoryEntry[]> {
    return this.db.run(async (tx) => {
      await this.requireVisible(tx, actor, id);
      const events = await tx.auditEvent.findMany({
        where: { resourceType: RESOURCE, resourceId: id },
        orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
        include: { actor: { select: { email: true } } },
        take: HISTORY_LIMIT,
      });
      return events.map((event) => ({
        id: event.id,
        occurredAt: event.occurredAt.toISOString(),
        action: event.action,
        actorEmail: event.actor?.email ?? null,
        fromStatus: event.fromStatus,
        toStatus: event.toStatus,
        reason: event.reason,
      }));
    });
  }

  create(actor: Actor, input: CreateTaskAnalysisRequest): Promise<TaskAnalysisView> {
    return this.db.run(async (tx) => {
      if (input.id) {
        const existing = await tx.taskAnalysis.findUnique({
          where: { id: input.id },
          select: { createdBy: true, siteId: true },
        });
        if (existing) {
          // A retried creation (lost answer) gives the same analysis back to its author.
          if (existing.createdBy !== actor.userId || existing.siteId !== input.siteId) {
            throw idTaken();
          }
          return this.toView(actor, await this.requireVisible(tx, actor, input.id));
        }
      }
      const site = await tx.site.findFirst({
        where: { AND: [{ id: input.siteId }, actor.scopeOf(MANAGE).siteFilter()] },
        select: SITE.select,
      });
      if (!site) throw notFound('Site');
      if (site.archivedAt !== null) {
        throw conflict('site_archived', 'No analysis is written on an archived site');
      }
      let content: TaskAnalysisContent = EMPTY_TASK_ANALYSIS_CONTENT;
      let source: { id: string; number: string } | null = null;
      if (input.copyOf) {
        const original = await this.requireVisible(tx, actor, input.copyOf);
        if (original.status !== 'VALIDATED') {
          throw conflict('not_copyable', 'Only a validated analysis is copied');
        }
        content = contentOf(original.content);
        source = { id: original.id, number: original.number };
      }
      const id = input.id ?? uuidv7();
      const number = await this.numbering.next(tx, 'task_analysis', TASK_ANALYSIS_NUMBER_DEFAULTS);
      try {
        await tx.taskAnalysis.create({
          data: {
            id,
            tenantId: actor.tenantId,
            number,
            siteId: site.id,
            title: input.title,
            team: input.team ?? '',
            content,
            copiedFromId: source?.id ?? null,
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        if (input.id && isUniqueViolation(error)) throw idTaken();
        throw error;
      }
      await this.audit.record(tx, {
        action: 'task_analysis.created',
        resource: { type: RESOURCE, id },
        metadata: {
          number,
          siteId: site.id,
          ...(source ? { copiedFrom: source.number } : {}),
        },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  update(actor: Actor, id: string, input: UpdateTaskAnalysisRequest): Promise<TaskAnalysisView> {
    return this.db.run(async (tx) => {
      const row = await this.requireVisible(tx, actor, id);
      if (!this.holds(actor, row, MANAGE)) throw outsideScope();
      if (row.status !== 'DRAFT') {
        throw conflict('not_editable', 'Only a draft analysis is edited');
      }
      if (row.version !== input.version) throw stale();
      const changes: { title?: string; team?: string; content?: TaskAnalysisContent } = {};
      if (input.title !== undefined && input.title !== row.title) changes.title = input.title;
      if (input.team !== undefined && input.team !== row.team) changes.team = input.team;
      if (input.content !== undefined) changes.content = input.content;
      const { count } = await tx.taskAnalysis.updateMany({
        where: { id, version: input.version, status: 'DRAFT' },
        data: { ...changes, version: { increment: 1 } },
      });
      if (count === 0) throw stale();
      await this.audit.record(tx, {
        action: 'task_analysis.updated',
        resource: { type: RESOURCE, id },
        metadata: { number: row.number, fields: Object.keys(changes).join(',') },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  transition(
    actor: Actor,
    id: string,
    input: TaskAnalysisTransitionRequest,
  ): Promise<TaskAnalysisView> {
    return this.db.run(async (tx) => {
      const row = await this.requireVisible(tx, actor, id);
      const rule = TASK_ANALYSIS_WORKFLOW.authorize({
        from: row.status as TaskAnalysisStatus,
        action: input.action,
        reason: input.reason,
        context: { isAuthor: this.isAuthor(actor, row) },
        holds: (permission) => this.holds(actor, row, permission),
      });
      if (row.version !== input.version) throw stale();
      const now = this.clock.now();
      let data: Record<string, unknown>;
      let matrixNumber: number | null = null;
      switch (rule.action) {
        case 'submit': {
          const matrix = await this.risks.matrixInForce(row.siteId);
          const blockers = taskAnalysisBlockers(matrix?.definition ?? null, contentOf(row.content));
          if (!matrix || blockers.length > 0) {
            throw new AppException(ERROR_CODES.CONFLICT, 'The analysis is not complete', {
              status: HttpStatus.CONFLICT,
              details: { reason: 'blockers', blockers: matrix ? blockers.length : 1 },
            });
          }
          matrixNumber = matrix.number;
          data = { matrixVersionId: matrix.versionId, submittedAt: now, submittedBy: actor.userId };
          break;
        }
        case 'return':
          data = { matrixVersionId: null, submittedAt: null, submittedBy: null };
          break;
        case 'validate':
          data = { validatedAt: now, validatedBy: actor.userId };
          break;
        case 'retire':
          data = { retiredAt: now, retiredBy: actor.userId };
          break;
      }
      const { count } = await tx.taskAnalysis.updateMany({
        where: { id, version: input.version, status: rule.from },
        data: { ...data, status: rule.to, version: { increment: 1 } },
      });
      if (count === 0) throw stale();
      await this.audit.record(
        tx,
        TASK_ANALYSIS_WORKFLOW.auditEntry(rule, { type: RESOURCE, id }, input.reason, {
          number: row.number,
          ...(matrixNumber === null ? {} : { matrixVersion: matrixNumber }),
        }),
      );
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  /**
   * An analysis as a work permit refers to it (lot P3-06), whatever the caller sees:
   * the permit checks its own scope and the site. Null when unknown.
   */
  forPermit(id: string): Promise<TaskAnalysisReference | null> {
    return this.db.run((tx) =>
      tx.taskAnalysis.findUnique({ where: { id }, select: REFERENCE }),
    ) as Promise<TaskAnalysisReference | null>;
  }

  /** The analyses of a site a permit may refer to: not retired, newest first. */
  ofSiteForPermit(siteId: string): Promise<TaskAnalysisReference[]> {
    return this.db.run((tx) =>
      tx.taskAnalysis.findMany({
        where: { siteId, status: { not: 'RETIRED' } },
        select: REFERENCE,
        orderBy: [{ number: 'desc' }],
        take: COPY_SOURCE_LIMIT,
      }),
    ) as Promise<TaskAnalysisReference[]>;
  }

  // ---------------------------------------------------------------- internals

  findVisible(tx: TenantTransaction, actor: Actor, id: string) {
    return tx.taskAnalysis.findFirst({
      where: { AND: [{ id }, visibleTo(actor)] },
      include: INCLUDE,
    });
  }

  private async requireVisible(
    tx: TenantTransaction,
    actor: Actor,
    id: string,
  ): Promise<AnalysisRow> {
    const row = await this.findVisible(tx, actor, id);
    if (!row) throw notFound('Task analysis');
    return row;
  }

  private holds(actor: Actor, row: AnalysisRow, permission: PermissionKey): boolean {
    return actor.scopeOf(permission).coversSite(locationOf(row));
  }

  /** The author and the submitter never validate their own analysis. */
  private isAuthor(actor: Actor, row: AnalysisRow): boolean {
    return row.createdBy === actor.userId || row.submittedBy === actor.userId;
  }

  private summaryOf(
    row: {
      id: string;
      number: string;
      title: string;
      status: string;
      updatedAt: Date;
      site: SiteRow;
    },
    content: TaskAnalysisContent,
  ): TaskAnalysisSummary {
    return {
      id: row.id,
      number: row.number,
      title: row.title,
      site: toSite(row.site),
      status: row.status as TaskAnalysisStatus,
      steps: content.steps.length,
      hazards: content.steps.reduce((total, step) => total + step.hazards.length, 0),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async toView(actor: Actor, row: AnalysisRow): Promise<TaskAnalysisView> {
    const status = row.status as TaskAnalysisStatus;
    const content = contentOf(row.content);
    const holds = (permission: PermissionKey) => this.holds(actor, row, permission);
    // A draft follows the matrix in force; afterwards, the version fixed at submission.
    const matrix: RiskAssessmentMatrix | null =
      row.matrixVersionId === null
        ? await this.risks.matrixInForce(row.siteId)
        : await this.risks.matrixVersion(row.matrixVersionId);
    const blockers =
      status === 'DRAFT' ? taskAnalysisBlockers(matrix?.definition ?? null, content) : [];
    const actions = TASK_ANALYSIS_WORKFLOW.available(
      status,
      { isAuthor: this.isAuthor(actor, row) },
      holds,
    ).filter((action) => action !== 'submit' || blockers.length === 0);
    return {
      ...this.summaryOf(row, content),
      team: row.team,
      content,
      matrix,
      blockers,
      copiedFrom: row.copiedFrom,
      createdAt: row.createdAt.toISOString(),
      createdBy: row.creator,
      submittedAt: row.submittedAt?.toISOString() ?? null,
      submittedBy: row.submitter,
      validatedAt: row.validatedAt?.toISOString() ?? null,
      validatedBy: row.validator,
      retiredAt: row.retiredAt?.toISOString() ?? null,
      version: row.version,
      availableActions: actions,
      canEdit: status === 'DRAFT' && holds(MANAGE),
    };
  }
}
