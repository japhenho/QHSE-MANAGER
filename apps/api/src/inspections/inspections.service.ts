import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type ChecklistDefinition,
  type ChecklistPoint,
  checklistPointCount,
  type CreateInspectionRequest,
  ERROR_CODES,
  INSPECTION_NUMBER_DEFAULTS,
  INSPECTION_PENDING_STATUSES,
  INSPECTION_STATUSES,
  type InspectionAction,
  inspectionAnswerValueSchema,
  type InspectionAnswerValue,
  type InspectionAnswerView,
  type InspectionBlocker,
  inspectionBlockers,
  type InspectionErrorReason,
  type InspectionFindingView,
  type InspectionHistoryEntry,
  type InspectionListQuery,
  type InspectionPerson,
  type InspectionPlanningOptions,
  type InspectionSite,
  type InspectionStatus,
  type InspectionSummary,
  type InspectionTemplateRef,
  type InspectionTransitionRequest,
  type InspectionView,
  answerFits,
  isInspectionOverdue,
  isOutOfRange,
  localizedLabelsSchema,
  nonCompliantPoints,
  type Paginated,
  PERMISSIONS,
  type SaveInspectionAnswerRequest,
  saveInspectionAnswerSchema,
  todayIn,
  type UpdateInspectionRequest,
} from '@qhse/shared';
import type { ExportParams } from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { ChecklistsService, type ChecklistReference } from '../checklists/checklists.service.js';
import type { IndicatorScope, IndicatorRecords } from '../common/indicator.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import {
  assertExportable,
  exportAuditEntry,
  exportContext,
  type ExportTable,
} from '../exports/exports.js';
import { NumberingService } from '../numbering/numbering.service.js';
import { activeHoldersOn, loadGrants, type SiteLocation } from '../rbac/access-scope.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import { inspectionTable } from './inspection-export.js';
import { INSPECTION_WORKFLOW } from './inspection.workflow.js';

const READ = PERMISSIONS.INSPECTION_READ;
const MANAGE = PERMISSIONS.INSPECTION_MANAGE;
const PERFORM = PERMISSIONS.INSPECTION_PERFORM;
const EXPORT = PERMISSIONS.INSPECTION_EXPORT;
const RESOURCE = 'inspection';
const UNIQUE_VIOLATION = 'P2002';
const HISTORY_LIMIT = 500;
const CANDIDATE_LIMIT = 500;
const SITE_LIMIT = 500;
/** Saving an answer is traced, but is not part of the history shown: the answer says it. */
const ANSWER_SAVED = 'inspection.answer_saved';

export const notFound = (what: string) =>
  new AppException(ERROR_CODES.NOT_FOUND, `${what} not found`);
export const failure = (
  reason: InspectionErrorReason,
  message: string,
  status: HttpStatus.CONFLICT | HttpStatus.BAD_REQUEST | HttpStatus.FORBIDDEN = HttpStatus.CONFLICT,
  extra: Record<string, unknown> = {},
) =>
  new AppException(
    status === HttpStatus.CONFLICT
      ? ERROR_CODES.CONFLICT
      : status === HttpStatus.FORBIDDEN
        ? ERROR_CODES.FORBIDDEN
        : ERROR_CODES.BAD_REQUEST,
    message,
    { status, details: { reason, ...extra } },
  );
const forbidden = (message: string) => new AppException(ERROR_CODES.FORBIDDEN, message);
const idTaken = () => failure('id_taken', 'This identifier is already used');
const stale = () => failure('stale_version', 'The record was modified meanwhile; reload it');
export const notInspector = () =>
  failure('not_inspector', 'Only the inspector does this', HttpStatus.FORBIDDEN);
export const notAnswerable = () =>
  failure('not_answerable', 'An inspection is answered only while it is in progress');
const isUniqueViolation = (error: unknown) =>
  (error as { code?: string }).code === UNIQUE_VIOLATION;
const asStatus = (value: string | null): InspectionStatus | null =>
  value !== null && (INSPECTION_STATUSES as readonly string[]).includes(value)
    ? (value as InspectionStatus)
    : null;

/** A `date` column holds the day at UTC midnight. */
const toDay = (date: Date) => date.toISOString().slice(0, 10);
const fromDay = (day: string) => new Date(`${day}T00:00:00.000Z`);

const PERSON = { select: { id: true, email: true } } as const;
const INCLUDE = {
  site: {
    select: { name: true, timeZone: true, companyId: true, company: { select: { name: true } } },
  },
  inspector: PERSON,
  creator: PERSON,
  _count: { select: { findings: true } },
} as const;

/** A completed inspection as a work permit refers to it. */
export interface CompletedInspection {
  id: string;
  number: string;
  completedAt: Date;
}

export interface InspectionRow {
  id: string;
  number: string;
  status: InspectionStatus;
  siteId: string;
  templateId: string;
  checklistVersionId: string | null;
  inspectorId: string;
  plannedDate: Date;
  createdAt: Date;
  updatedAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
  closedAt: Date | null;
  cancelledAt: Date | null;
  version: number;
  site: { name: string; timeZone: string; companyId: string; company: { name: string } };
  inspector: InspectionPerson;
  creator: InspectionPerson;
  _count: { findings: number };
}

interface SiteRow {
  id: string;
  name: string;
  companyId: string;
  timeZone: string;
  archivedAt: Date | null;
  company: { name: string };
}

export const locationOf = (row: { siteId: string; site: { companyId: string } }): SiteLocation => ({
  id: row.siteId,
  companyId: row.site.companyId,
});

/** Visibility of inspections, shared with the photo service: the sites where one reads. */
export function inspectionsVisibleTo(actor: Actor): object {
  return {
    OR: [READ, MANAGE].map((permission) => ({
      site: { is: actor.scopeOf(permission).siteFilter() },
    })),
  };
}

/** The inspector of an inspection who still holds `inspection:perform` on its site. */
export function actsAsInspector(
  actor: Actor,
  row: { inspectorId: string; siteId: string; site: { companyId: string } },
): boolean {
  return row.inspectorId === actor.userId && actor.scopeOf(PERFORM).coversSite(locationOf(row));
}

/** A point of a version's definition, with its position (1-based). */
export function findPoint(
  definition: ChecklistDefinition,
  pointId: string,
): { point: ChecklistPoint; section: number; rank: number } | null {
  for (const [s, section] of definition.sections.entries()) {
    const p = section.points.findIndex((point) => point.id === pointId);
    const point = section.points[p];
    if (point) return { point, section: s + 1, rank: p + 1 };
  }
  return null;
}

const answerOf = (value: unknown): InspectionAnswerValue =>
  inspectionAnswerValueSchema.parse(value);

/**
 * Inspections (lot P2-11).
 *
 * An inspection is located on a site: whoever holds `inspection:read` or
 * `inspection:manage` there sees it; elsewhere it does not exist (404). `inspection:manage`
 * plans it from a template that applies to the site and has a published version, for an
 * inspector holding `inspection:perform` and `inspection:read` on the site. The template is
 * read through `ChecklistsService`: this module never reads the checklist tables.
 *
 * The inspector starts it, which freezes the published version; then saves the answers
 * one at a time (each saved at once, so a lost connection or a reload loses nothing), adds
 * photos, and completes it once nothing blocks — the database checks it too. Each "not
 * compliant" answer then becomes a finding, which may be the source of a corrective
 * action. A completed inspection is read-only; a manager closes it.
 */
@Injectable()
export class InspectionsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly numbering: NumberingService,
    private readonly checklists: ChecklistsService,
  ) {}

  /**
   * Completed (or closed) inspections of a checklist template on a site, as a work permit
   * refers to them before activation (lot P3-06); with `id`, only that one. Newest first.
   * No visibility check: the permit checks its own scope and the site.
   */
  completedForPermit(filter: {
    siteId: string;
    templateId: string;
    id?: string;
  }): Promise<CompletedInspection[]> {
    return this.db.run(async (tx) => {
      const rows = await tx.inspection.findMany({
        where: {
          siteId: filter.siteId,
          templateId: filter.templateId,
          status: { in: ['COMPLETED', 'CLOSED'] },
          completedAt: { not: null },
          ...(filter.id ? { id: filter.id } : {}),
        },
        select: { id: true, number: true, completedAt: true },
        orderBy: [{ completedAt: 'desc' }, { id: 'desc' }],
        take: 50,
      });
      return rows.map((row) => ({
        id: row.id,
        number: row.number,
        completedAt: row.completedAt as Date,
      }));
    });
  }

  /** An inspection's number, as a work permit shows it; null when unknown. */
  numberOf(id: string): Promise<string | null> {
    return this.db.run(async (tx) => {
      const row = await tx.inspection.findUnique({ where: { id }, select: { number: true } });
      return row?.number ?? null;
    });
  }

  /**
   * Indicator measure `INSPECTIONS_PLANNED` (P2-13): inspections planned in the months of
   * the scope (planned days of their site's calendar), not cancelled; with `completed`,
   * only those completed (or closed after completion).
   */
  async countByMonthForIndicator(
    scope: IndicatorScope,
    filter: { completed: boolean },
  ): Promise<Map<string, number>> {
    if (scope.siteIds.length === 0) return new Map();
    return this.db.run(async (tx) => {
      const rows = await tx.$queryRaw<{ period: string; count: number }[]>`
        SELECT to_char(i.planned_date, 'YYYY-MM') AS period, count(*)::int AS count
          FROM inspections i
         WHERE i.site_id = ANY(${scope.siteIds}::uuid[])
           AND i.status <> 'CANCELLED'
           AND to_char(i.planned_date, 'YYYY-MM') BETWEEN ${scope.from} AND ${scope.to}
           AND (NOT ${filter.completed}::boolean OR i.status IN ('COMPLETED', 'CLOSED'))
         GROUP BY 1`;
      return new Map(rows.map((row) => [row.period, row.count]));
    });
  }

  /** The inspections `countByMonthForIndicator` counts, by planned date, at most `limit`. */
  async recordsForIndicator(
    scope: IndicatorScope,
    filter: { completed: boolean },
    limit: number,
  ): Promise<IndicatorRecords> {
    if (scope.siteIds.length === 0) return { total: 0, items: [] };
    return this.db.run(async (tx) => {
      const rows = await tx.$queryRaw<
        {
          id: string;
          number: string;
          status: string;
          site_code: string;
          time_zone: string;
          planned: string;
          total: number;
        }[]
      >`
        SELECT i.id, i.number, i.status::text AS status, s.code AS site_code, s.time_zone,
               to_char(i.planned_date, 'YYYY-MM-DD') AS planned,
               (count(*) OVER ())::int AS total
          FROM inspections i
          JOIN sites s ON s.tenant_id = i.tenant_id AND s.id = i.site_id
         WHERE i.site_id = ANY(${scope.siteIds}::uuid[])
           AND i.status <> 'CANCELLED'
           AND to_char(i.planned_date, 'YYYY-MM') BETWEEN ${scope.from} AND ${scope.to}
           AND (NOT ${filter.completed}::boolean OR i.status IN ('COMPLETED', 'CLOSED'))
         ORDER BY i.planned_date, i.number
         LIMIT ${limit}`;
      return {
        total: rows[0]?.total ?? 0,
        items: rows.map((row) => ({
          type: 'INSPECTION' as const,
          id: row.id,
          number: row.number,
          title: null,
          status: row.status,
          siteCode: row.site_code,
          date: row.planned,
          timeZone: row.time_zone,
        })),
      };
    });
  }

  list(actor: Actor, query: InspectionListQuery): Promise<Paginated<InspectionSummary>> {
    return this.db.run(async (tx) => {
      const where = await this.listWhere(tx, actor, query);
      const [rows, total] = await Promise.all([
        tx.inspection.findMany({
          where,
          include: INCLUDE,
          orderBy: [{ plannedDate: 'asc' }, { number: 'asc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        tx.inspection.count({ where }),
      ]);
      const templates = await this.checklists.references(rows.map((row) => row.templateId));
      const now = this.clock.now();
      return {
        items: rows.map((row) => this.toSummary(row, templates, now)),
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
    query: InspectionListQuery,
    params: ExportParams,
  ): Promise<{ table: ExportTable; at: Date }> {
    return this.db.run(async (tx) => {
      const where = {
        AND: [
          await this.listWhere(tx, actor, query),
          { site: { is: actor.scopeOf(EXPORT).siteFilter() } },
        ],
      };
      assertExportable(await tx.inspection.count({ where }));
      const rows = await tx.inspection.findMany({
        where,
        include: INCLUDE,
        orderBy: [{ plannedDate: 'asc' }, { number: 'asc' }],
      });
      await this.audit.record(tx, exportAuditEntry('inspections', params, query, rows.length));
      const templates = await this.checklists.references(rows.map((row) => row.templateId));
      const now = this.clock.now();
      const summaries = rows.map((row) => this.toSummary(row, templates, now));
      return { table: inspectionTable(summaries, exportContext(params.locale)), at: now };
    });
  }

  /** What the list shows with these filters (shared by the list and its export). */
  private async listWhere(
    tx: TenantTransaction,
    actor: Actor,
    query: InspectionListQuery,
  ): Promise<object> {
    return {
      AND: [
        inspectionsVisibleTo(actor),
        query.status ? { status: query.status } : {},
        query.siteId ? { siteId: query.siteId } : {},
        query.mine ? { inspectorId: actor.userId } : {},
        query.active ? { status: { in: ['PLANNED' as const, 'IN_PROGRESS' as const] } } : {},
        query.overdue ? await this.overdueFilter(tx) : {},
        query.search ? { number: { contains: query.search, mode: 'insensitive' as const } } : {},
      ],
    };
  }

  get(actor: Actor, id: string): Promise<InspectionView> {
    return this.db.run(async (tx) =>
      this.toView(tx, actor, await this.requireVisible(tx, actor, id)),
    );
  }

  /**
   * Offline pack of a site (lot P5-03): the planned or in-progress inspections of the
   * site assigned to the caller, with their checklist and answers. `null` without
   * `inspection:perform` on the site. At most `limit + 1` (the caller refuses beyond
   * `limit`). The site is located by the caller; this method only filters.
   */
  async assignedForOffline(
    actor: Actor,
    site: SiteLocation,
    limit: number,
  ): Promise<InspectionView[] | null> {
    if (!actor.scopeOf(PERFORM).coversSite(site)) return null;
    return this.db.run(async (tx) => {
      const rows = await tx.inspection.findMany({
        where: {
          AND: [
            inspectionsVisibleTo(actor),
            { siteId: site.id, inspectorId: actor.userId },
            { status: { in: [...INSPECTION_PENDING_STATUSES] } },
          ],
        },
        include: INCLUDE,
        orderBy: [{ plannedDate: 'asc' }, { number: 'asc' }],
        take: limit + 1,
      });
      const views: InspectionView[] = [];
      for (const row of rows) views.push(await this.toView(tx, actor, row));
      return views;
    });
  }

  /** Active sites where the caller may plan inspections, by name. */
  planningSites(actor: Actor): Promise<InspectionSite[]> {
    return this.db.run(async (tx) => {
      const sites = await tx.site.findMany({
        where: { AND: [{ archivedAt: null }, actor.scopeOf(MANAGE).siteFilter()] },
        select: { id: true, name: true, timeZone: true, company: { select: { name: true } } },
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

  /** What may be chosen to plan an inspection on a site: templates and inspectors. */
  planningOptions(actor: Actor, siteId: string): Promise<InspectionPlanningOptions> {
    return this.db.run(async (tx) => {
      const site = await this.requireManagedSite(tx, actor, siteId);
      const [templates, inspectors] = await Promise.all([
        this.checklists.publishedForSite(site.id),
        this.eligibleInspectors(tx, site),
      ]);
      return {
        templates: templates.map((template) => ({
          id: template.id,
          number: template.number,
          title: template.title,
          versionNumber: template.versionNumber,
          points: checklistPointCount(template.definition),
        })),
        inspectors,
      };
    });
  }

  create(actor: Actor, input: CreateInspectionRequest): Promise<InspectionView> {
    const { id: clientId } = input;
    return this.db.run(async (tx) => {
      if (clientId) {
        const existing = await tx.inspection.findUnique({ where: { id: clientId } });
        if (existing) {
          // A retried creation (lost answer) gives the same inspection back to its author.
          if (existing.createdBy !== actor.userId) throw idTaken();
          return this.toView(tx, actor, await this.requireVisible(tx, actor, existing.id));
        }
      }
      const site = await this.requireManagedSite(tx, actor, input.siteId);
      if (site.archivedAt !== null) throw failure('site_archived', 'The site is archived');
      this.assertNotPast(input.plannedDate, site.timeZone);
      const template = await this.checklists.publishedOn(input.templateId, site.id);
      if (!template) {
        throw failure(
          'template_unavailable',
          'The template does not apply to this site or has no published version',
        );
      }
      await this.assertInspector(tx, input.inspectorId, site);

      const id = clientId ?? uuidv7();
      const number = await this.numbering.next(tx, RESOURCE, INSPECTION_NUMBER_DEFAULTS);
      try {
        await tx.inspection.create({
          data: {
            id,
            tenantId: actor.tenantId,
            number,
            siteId: site.id,
            templateId: template.id,
            inspectorId: input.inspectorId,
            plannedDate: fromDay(input.plannedDate),
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        // Identifier used in another tenant (invisible here) or by a concurrent creation.
        if (clientId && isUniqueViolation(error)) throw idTaken();
        throw error;
      }
      await this.audit.record(tx, {
        action: 'inspection.created',
        resource: { type: RESOURCE, id },
        metadata: {
          number,
          siteId: site.id,
          templateId: template.id,
          templateNumber: template.number,
          inspectorId: input.inspectorId,
          plannedDate: input.plannedDate,
        },
      });
      return this.toView(tx, actor, await this.requireVisible(tx, actor, id));
    });
  }

  /** Another inspector or another day, while planned; audited before and after. */
  update(actor: Actor, id: string, input: UpdateInspectionRequest): Promise<InspectionView> {
    return this.db.run(async (tx) => {
      const row = await this.requireManaged(tx, actor, id);
      if (row.version !== input.version) throw stale();
      if (row.status !== 'PLANNED') {
        throw failure('not_editable', 'Only a planned inspection changes inspector or day');
      }
      const before = { inspectorId: row.inspectorId, plannedDate: toDay(row.plannedDate) };
      const after = {
        inspectorId: input.inspectorId ?? before.inspectorId,
        plannedDate: input.plannedDate ?? before.plannedDate,
      };
      if (after.plannedDate !== before.plannedDate) {
        this.assertNotPast(after.plannedDate, row.site.timeZone);
      }
      if (after.inspectorId !== before.inspectorId) {
        await this.assertInspector(tx, after.inspectorId, locationOf(row));
      }
      const { count } = await tx.inspection.updateMany({
        where: { id, version: input.version },
        data: {
          inspectorId: after.inspectorId,
          plannedDate: fromDay(after.plannedDate),
          version: { increment: 1 },
        },
      });
      if (count === 0) throw stale();
      await this.audit.record(tx, {
        action: 'inspection.updated',
        resource: { type: RESOURCE, id },
        metadata: { number: row.number, before, after },
      });
      return this.toView(tx, actor, await this.requireVisible(tx, actor, id));
    });
  }

  transition(
    actor: Actor,
    id: string,
    input: InspectionTransitionRequest,
  ): Promise<InspectionView> {
    return this.db.run(async (tx) => {
      const row = await this.requireVisible(tx, actor, id);
      const location = locationOf(row);
      const rule = INSPECTION_WORKFLOW.authorize({
        from: row.status,
        action: input.action,
        reason: input.reason,
        context: { isInspector: row.inspectorId === actor.userId },
        holds: (permission) => actor.scopeOf(permission).coversSite(location),
      });
      if (row.version !== input.version) throw stale();
      const now = this.clock.now();
      let effects: object;
      let findings: ReturnType<typeof nonCompliantPoints> = [];
      let answers = new Map<string, { answer: InspectionAnswerValue; comment: string | null }>();
      if (input.action === 'start') {
        const template = await this.checklists.publishedOn(row.templateId, row.siteId);
        if (!template) {
          throw failure('template_unavailable', 'The template has no published version any more');
        }
        effects = { checklistVersionId: template.versionId, startedAt: now };
      } else if (input.action === 'complete') {
        const definition = await this.frozenDefinition(row);
        answers = await this.answersOf(tx, row.id);
        const blockers = inspectionBlockers(
          definition,
          new Map([...answers].map(([pointId, saved]) => [pointId, saved.answer])),
          await this.photographed(tx, row.id),
        );
        if (blockers.length > 0) {
          throw failure(
            'inspection_incomplete',
            'Some required points lack an answer or a photo',
            HttpStatus.CONFLICT,
            { blockers },
          );
        }
        findings = nonCompliantPoints(
          definition,
          new Map([...answers].map(([pointId, saved]) => [pointId, saved.answer])),
        );
        effects = { completedAt: now };
      } else if (input.action === 'close') {
        effects = { closedAt: now };
      } else {
        effects = { cancelledAt: now };
      }
      const { count } = await tx.inspection.updateMany({
        where: { id, version: input.version, status: rule.from },
        data: { status: rule.to, ...effects, version: { increment: 1 } },
      });
      if (count === 0) throw stale();
      if (findings.length > 0) {
        await tx.inspectionFinding.createMany({
          data: findings.map((finding, index) => ({
            id: uuidv7(),
            tenantId: actor.tenantId,
            inspectionId: id,
            rank: index + 1,
            pointId: finding.point.id,
            sectionRank: finding.section,
            pointRank: finding.rank,
            labels: finding.point.labels,
            comment: answers.get(finding.point.id)?.comment ?? null,
          })),
        });
      }
      await this.audit.record(
        tx,
        INSPECTION_WORKFLOW.auditEntry(rule, { type: RESOURCE, id }, input.reason, {
          number: row.number,
          siteId: row.siteId,
          ...(input.action === 'complete' ? { findings: findings.length } : {}),
        }),
      );
      return this.toView(tx, actor, await this.requireVisible(tx, actor, id));
    });
  }

  /**
   * One answer of the inspector, saved on its own: the client sends each answer as soon as
   * it is given. `version` is that of the answer read (null when there was none): a
   * concurrent change is refused rather than overwritten.
   */
  saveAnswer(
    actor: Actor,
    id: string,
    pointId: string,
    raw: SaveInspectionAnswerRequest,
  ): Promise<InspectionAnswerView> {
    const input = saveInspectionAnswerSchema.parse(raw);
    return this.db.run(async (tx) => {
      const row = await this.requireVisible(tx, actor, id);
      if (!actsAsInspector(actor, row)) throw notInspector();
      if (row.status !== 'IN_PROGRESS') throw notAnswerable();
      const found = findPoint(await this.frozenDefinition(row), pointId);
      if (!found) throw notFound('Point');
      if (!answerFits(found.point, input.answer)) {
        throw failure(
          'answer_mismatch',
          `The point asks for an answer of type ${found.point.response.type}`,
          HttpStatus.BAD_REQUEST,
        );
      }
      const existing = await tx.inspectionAnswer.findUnique({
        where: { inspectionId_pointId: { inspectionId: id, pointId } },
        select: { id: true, version: true },
      });
      const now = this.clock.now();
      if (existing) {
        if (input.version !== existing.version) throw stale();
        const { count } = await tx.inspectionAnswer.updateMany({
          where: { id: existing.id, version: existing.version },
          data: {
            answer: input.answer,
            comment: input.comment,
            answeredBy: actor.userId,
            answeredAt: now,
            version: { increment: 1 },
          },
        });
        if (count === 0) throw stale();
      } else {
        if (input.version !== null) throw stale();
        try {
          await tx.inspectionAnswer.create({
            data: {
              id: uuidv7(),
              tenantId: actor.tenantId,
              inspectionId: id,
              pointId,
              answer: input.answer,
              comment: input.comment,
              answeredBy: actor.userId,
              answeredAt: now,
            },
          });
        } catch (error) {
          // A concurrent first answer to the same point won.
          if (isUniqueViolation(error)) throw stale();
          throw error;
        }
      }
      await this.audit.record(tx, {
        action: ANSWER_SAVED,
        resource: { type: RESOURCE, id },
        metadata: {
          number: row.number,
          pointId,
          type: input.answer.type,
          version: (existing?.version ?? 0) + 1,
        },
      });
      const saved = await tx.inspectionAnswer.findUniqueOrThrow({
        where: { inspectionId_pointId: { inspectionId: id, pointId } },
        include: { author: PERSON },
      });
      return {
        pointId,
        answer: answerOf(saved.answer),
        comment: saved.comment,
        outOfRange: isOutOfRange(found.point, input.answer),
        version: saved.version,
        answeredAt: saved.answeredAt.toISOString(),
        answeredBy: saved.author,
      };
    });
  }

  /** What happened to an inspection, oldest first, read from the audit log. */
  history(actor: Actor, id: string): Promise<InspectionHistoryEntry[]> {
    return this.db.run(async (tx) => {
      await this.requireVisible(tx, actor, id);
      const events = await tx.auditEvent.findMany({
        where: { resourceType: RESOURCE, resourceId: id, action: { not: ANSWER_SAVED } },
        orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
        include: { actor: { select: { email: true } } },
        take: HISTORY_LIMIT,
      });
      return events.map((event) => ({
        id: event.id,
        occurredAt: event.occurredAt.toISOString(),
        action: event.action,
        actorEmail: event.actor?.email ?? null,
        fromStatus: asStatus(event.fromStatus),
        toStatus: asStatus(event.toStatus),
        reason: event.reason,
      }));
    });
  }

  /**
   * A finding as the source of a corrective action (`CapaService`): what the caller sees
   * of it, or 404. Settled once its inspection is closed.
   */
  actionSource(
    actor: Actor,
    findingId: string,
  ): Promise<{ id: string; number: string; siteId: string; settled: boolean }> {
    return this.db.run(async (tx) => {
      const finding = await tx.inspectionFinding.findFirst({
        where: { id: findingId, inspection: { is: inspectionsVisibleTo(actor) } },
        select: {
          id: true,
          rank: true,
          inspection: { select: { number: true, siteId: true, status: true } },
        },
      });
      if (!finding) throw notFound('Finding');
      return {
        id: finding.id,
        number: `${finding.inspection.number}-${finding.rank}`,
        siteId: finding.inspection.siteId,
        settled: finding.inspection.status !== 'COMPLETED',
      };
    });
  }

  // ---------------------------------------------------------------- rules

  /**
   * Late inspections: still to be done, planned before today — today being, for each time
   * zone of the tenant's sites, the date on that zone's clocks.
   */
  private async overdueFilter(tx: TenantTransaction): Promise<object> {
    const zones = await tx.site.findMany({ select: { timeZone: true }, distinct: ['timeZone'] });
    const now = this.clock.now();
    return {
      status: { in: [...INSPECTION_PENDING_STATUSES] },
      OR: zones.map(({ timeZone }) => ({
        site: { is: { timeZone } },
        plannedDate: { lt: fromDay(todayIn(timeZone, now)) },
      })),
    };
  }

  /** An inspection is never planned in the past of the site's calendar. */
  private assertNotPast(day: string, timeZone: string): void {
    if (day < todayIn(timeZone, this.clock.now())) {
      throw failure('date_in_past', 'The day is over on the site', HttpStatus.BAD_REQUEST);
    }
  }

  /** Active accounts that perform and read inspections on a site. */
  private async eligibleInspectors(
    tx: TenantTransaction,
    site: SiteLocation,
  ): Promise<InspectionPerson[]> {
    const [performers, readers] = await Promise.all([
      activeHoldersOn(tx, PERFORM, site, CANDIDATE_LIMIT),
      activeHoldersOn(tx, READ, site, CANDIDATE_LIMIT),
    ]);
    const reading = new Set(readers.map((reader) => reader.id));
    return performers.filter((person) => reading.has(person.id));
  }

  /** The inspector is an active account that performs and reads inspections on the site. */
  private async assertInspector(tx: TenantTransaction, userId: string, site: SiteLocation) {
    const user = await tx.user.findFirst({
      where: { id: userId, status: 'ACTIVE', archivedAt: null },
      select: { id: true },
    });
    const grants = user ? await loadGrants(tx, user.id) : undefined;
    if (!grants?.scopeOf(PERFORM).coversSite(site) || !grants.scopeOf(READ).coversSite(site)) {
      throw failure(
        'inspector_not_eligible',
        'The inspector must be an active account that performs and reads inspections here',
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  // -------------------------------------------------------------- reading

  /** The content of the frozen version of a started inspection. */
  async frozenDefinition(row: { checklistVersionId: string | null }): Promise<ChecklistDefinition> {
    const content = row.checklistVersionId
      ? await this.checklists.versionContent(row.checklistVersionId)
      : null;
    if (!content) throw new Error('A started inspection has a frozen checklist version');
    return content.definition;
  }

  private async answersOf(
    tx: TenantTransaction,
    inspectionId: string,
  ): Promise<Map<string, { answer: InspectionAnswerValue; comment: string | null }>> {
    const rows = await tx.inspectionAnswer.findMany({
      where: { inspectionId },
      select: { pointId: true, answer: true, comment: true },
    });
    return new Map(
      rows.map((row) => [row.pointId, { answer: answerOf(row.answer), comment: row.comment }]),
    );
  }

  /** Points of an inspection with at least one photo not removed. */
  private async photographed(tx: TenantTransaction, inspectionId: string): Promise<Set<string>> {
    const rows = await tx.inspectionPhoto.findMany({
      where: { inspectionId, archivedAt: null },
      select: { pointId: true },
      distinct: ['pointId'],
    });
    return new Set(rows.map((row) => row.pointId));
  }

  /** A site where the caller plans inspections; elsewhere, the answer of an unknown site. */
  private async requireManagedSite(
    tx: TenantTransaction,
    actor: Actor,
    siteId: string,
  ): Promise<SiteRow> {
    const site = await tx.site.findFirst({
      where: { AND: [{ id: siteId }, actor.scopeOf(MANAGE).siteFilter()] },
      select: {
        id: true,
        name: true,
        companyId: true,
        timeZone: true,
        archivedAt: true,
        company: { select: { name: true } },
      },
    });
    if (!site) throw notFound('Site');
    return site;
  }

  async requireVisible(tx: TenantTransaction, actor: Actor, id: string): Promise<InspectionRow> {
    const row = await tx.inspection.findFirst({
      where: { AND: [{ id }, inspectionsVisibleTo(actor)] },
      include: INCLUDE,
    });
    if (!row) throw notFound('Inspection');
    return row;
  }

  /** An inspection the caller sees and manages; seen but not managed: 403. */
  private async requireManaged(
    tx: TenantTransaction,
    actor: Actor,
    id: string,
  ): Promise<InspectionRow> {
    const row = await this.requireVisible(tx, actor, id);
    if (!actor.scopeOf(MANAGE).coversSite(locationOf(row))) {
      throw forbidden('Changing an inspection needs inspection:manage on its site');
    }
    return row;
  }

  private toSummary(
    row: InspectionRow,
    templates: Map<string, ChecklistReference>,
    now: Date,
  ): InspectionSummary {
    const plannedDate = toDay(row.plannedDate);
    const template: InspectionTemplateRef = templates.get(row.templateId) ?? {
      id: row.templateId,
      number: '—',
      title: { fr: '—', en: '—' },
    };
    return {
      id: row.id,
      number: row.number,
      status: row.status,
      site: {
        id: row.siteId,
        name: row.site.name,
        companyName: row.site.company.name,
        timeZone: row.site.timeZone,
      },
      template,
      inspector: row.inspector,
      plannedDate,
      overdue: isInspectionOverdue({ status: row.status, plannedDate }, row.site.timeZone, now),
      findings: row._count.findings,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async toView(
    tx: TenantTransaction,
    actor: Actor,
    row: InspectionRow,
  ): Promise<InspectionView> {
    const location = locationOf(row);
    const [templates, checklist, answerRows, findingRows, photographed] = await Promise.all([
      this.checklists.references([row.templateId]),
      row.checklistVersionId
        ? this.checklists.versionContent(row.checklistVersionId)
        : this.checklists.publishedOn(row.templateId, row.siteId).then(
            (template) =>
              template && {
                id: template.versionId,
                number: template.versionNumber,
                definition: template.definition,
              },
          ),
      tx.inspectionAnswer.findMany({
        where: { inspectionId: row.id },
        include: { author: PERSON },
        orderBy: [{ answeredAt: 'asc' }, { id: 'asc' }],
      }),
      tx.inspectionFinding.findMany({
        where: { inspectionId: row.id },
        orderBy: { rank: 'asc' },
      }),
      this.photographed(tx, row.id),
    ]);
    const answers: InspectionAnswerView[] = answerRows.map((saved) => {
      const answer = answerOf(saved.answer);
      const found = checklist ? findPoint(checklist.definition, saved.pointId) : null;
      return {
        pointId: saved.pointId,
        answer,
        comment: saved.comment,
        outOfRange: found ? isOutOfRange(found.point, answer) : false,
        version: saved.version,
        answeredAt: saved.answeredAt.toISOString(),
        answeredBy: saved.author,
      };
    });
    const blockers: InspectionBlocker[] =
      row.status === 'IN_PROGRESS' && checklist
        ? inspectionBlockers(
            checklist.definition,
            new Map(answers.map((saved) => [saved.pointId, saved.answer])),
            photographed,
          )
        : [];
    const findingList: InspectionFindingView[] = findingRows.map((finding) => ({
      id: finding.id,
      reference: `${row.number}-${finding.rank}`,
      pointId: finding.pointId,
      section: finding.sectionRank,
      point: finding.pointRank,
      labels: localizedLabelsSchema.parse(finding.labels),
      comment: finding.comment,
    }));
    const availableActions = INSPECTION_WORKFLOW.available(
      row.status,
      { isInspector: row.inspectorId === actor.userId },
      (permission) => actor.scopeOf(permission).coversSite(location),
    ).filter((action: InspectionAction) => {
      if (action === 'start') return checklist !== null;
      if (action === 'complete') return blockers.length === 0;
      return true;
    });
    return {
      ...this.toSummary(row, templates, this.clock.now()),
      version: row.version,
      createdAt: row.createdAt.toISOString(),
      createdBy: row.creator.email,
      startedAt: row.startedAt?.toISOString() ?? null,
      completedAt: row.completedAt?.toISOString() ?? null,
      closedAt: row.closedAt?.toISOString() ?? null,
      cancelledAt: row.cancelledAt?.toISOString() ?? null,
      checklist: checklist && {
        versionId: checklist.id,
        versionNumber: checklist.number,
        definition: checklist.definition,
      },
      answers,
      blockers,
      findingList,
      availableActions,
      canAnswer: row.status === 'IN_PROGRESS' && actsAsInspector(actor, row),
      canEdit: row.status === 'PLANNED' && actor.scopeOf(MANAGE).coversSite(location),
    };
  }
}
