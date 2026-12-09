import { HttpStatus, Injectable } from '@nestjs/common';
import {
  AUDIT_FINDING_ACTIONABLE,
  AUDIT_FINDING_CLASSES,
  AUDIT_FINDINGS_LIMIT,
  AUDIT_NUMBER_DEFAULTS,
  AUDIT_STATUSES,
  type AuditAction,
  type AuditBlocker,
  auditBlockers,
  type AuditCandidate,
  type AuditConclusionRequest,
  auditConclusionSchema,
  type AuditErrorReason,
  type AuditFindingClass,
  type AuditFindingView,
  type AuditHistoryEntry,
  type AuditListQuery,
  type AuditPerson,
  type AuditPlanningOptions,
  type AuditSite,
  type AuditStatus,
  type AuditSummary,
  type AuditTemplateRef,
  type AuditTransitionRequest,
  type AuditView,
  type ChecklistDefinition,
  checklistPointCount,
  type CreateAuditFindingRequest,
  createAuditFindingSchema,
  type CreateAuditRequest,
  createAuditSchema,
  dependentAuditors,
  ERROR_CODES,
  type Paginated,
  type PdfParams,
  PERMISSIONS,
  todayIn,
  type UpdateAuditFindingRequest,
  updateAuditFindingSchema,
  type UpdateAuditRequest,
  type WithdrawAuditFindingRequest,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { ChecklistsService, type ChecklistReference } from '../checklists/checklists.service.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { NumberingService } from '../numbering/numbering.service.js';
import { pdfAuditEntry, pdfAuthorship, pdfContext } from '../pdf/pdf.js';
import { renderRecordPdf } from '../pdf/record-pdf.js';
import { PeopleService } from '../people/people.service.js';
import { activeHoldersOn, loadGrants, type SiteLocation } from '../rbac/access-scope.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import { auditPdf } from './audit-pdf.js';
import { AUDIT_WORKFLOW } from './audit.workflow.js';

const READ = PERMISSIONS.AUDIT_READ;
const MANAGE = PERMISSIONS.AUDIT_MANAGE;
const PERFORM = PERMISSIONS.AUDIT_PERFORM;
const RESOURCE = 'audit';
const UNIQUE_VIOLATION = 'P2002';
const HISTORY_LIMIT = 500;
const CANDIDATE_LIMIT = 500;
const SITE_LIMIT = 500;

const notFound = (what: string) => new AppException(ERROR_CODES.NOT_FOUND, `${what} not found`);
const failure = (
  reason: AuditErrorReason,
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
const notLead = () =>
  failure('not_lead_auditor', 'Only the lead auditor does this', HttpStatus.FORBIDDEN);
const notOnTeam = () =>
  failure('not_on_team', 'Only the audit team records findings', HttpStatus.FORBIDDEN);
const notRecordable = () =>
  failure('not_recordable', 'Findings and conclusion are written while the audit is in progress');
const isUniqueViolation = (error: unknown) =>
  (error as { code?: string }).code === UNIQUE_VIOLATION;
const asStatus = (value: string | null): AuditStatus | null =>
  value !== null && (AUDIT_STATUSES as readonly string[]).includes(value)
    ? (value as AuditStatus)
    : null;

/** A `date` column holds the day at UTC midnight. */
const toDay = (date: Date) => date.toISOString().slice(0, 10);
const fromDay = (day: string) => new Date(`${day}T00:00:00.000Z`);

const PERSON = { select: { id: true, email: true } } as const;
const INCLUDE = {
  site: {
    select: {
      name: true,
      timeZone: true,
      companyId: true,
      auditOwnSiteAllowed: true,
      company: { select: { name: true } },
    },
  },
  lead: PERSON,
  creator: PERSON,
  members: {
    where: { removedAt: null },
    include: { user: PERSON },
    orderBy: { addedAt: 'asc' },
  },
} as const;

interface AuditRow {
  id: string;
  number: string;
  status: AuditStatus;
  siteId: string;
  templateId: string;
  checklistVersionId: string | null;
  title: string;
  scope: string;
  plannedDate: Date;
  leadAuditorId: string;
  conclusion: string | null;
  createdAt: Date;
  updatedAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
  closedAt: Date | null;
  cancelledAt: Date | null;
  version: number;
  site: {
    name: string;
    timeZone: string;
    companyId: string;
    auditOwnSiteAllowed: boolean;
    company: { name: string };
  };
  lead: AuditPerson;
  creator: AuditPerson;
  members: { userId: string; user: AuditPerson }[];
}

interface SiteRow {
  id: string;
  name: string;
  companyId: string;
  timeZone: string;
  archivedAt: Date | null;
  auditOwnSiteAllowed: boolean;
  company: { name: string };
}

type FindingCounts = Record<AuditFindingClass, number>;
const noFindings = (): FindingCounts =>
  Object.fromEntries(AUDIT_FINDING_CLASSES.map((value) => [value, 0])) as FindingCounts;

const locationOf = (row: { siteId: string; site: { companyId: string } }): SiteLocation => ({
  id: row.siteId,
  companyId: row.site.companyId,
});

/** Audits are seen on the sites where one reads or manages them. */
function auditsVisibleTo(actor: Actor): object {
  return {
    OR: [READ, MANAGE].map((permission) => ({
      site: { is: actor.scopeOf(permission).siteFilter() },
    })),
  };
}

/** The lead and the members still on the team. */
const teamOf = (row: Pick<AuditRow, 'leadAuditorId' | 'members'>): string[] => [
  row.leadAuditorId,
  ...row.members.map((member) => member.userId),
];

/** A point of the grid, with its position (1-based). */
function positionOf(
  definition: ChecklistDefinition | null,
  pointId: string,
): { section: number; point: number } | null {
  for (const [s, section] of (definition?.sections ?? []).entries()) {
    const p = section.points.findIndex((point) => point.id === pointId);
    if (p >= 0) return { section: s + 1, point: p + 1 };
  }
  return null;
}

/**
 * Internal audits (lot P3-09).
 *
 * An audit is located on a site: whoever holds `audit:read` or `audit:manage` there sees
 * it; elsewhere it does not exist (404). `audit:manage` plans it — title, scope, day,
 * grid (a checklist template with a published version, read through `ChecklistsService`)
 * and team: a lead and members, active accounts holding `audit:perform` and `audit:read`
 * on the site. Unless the site allows it, nobody whose person record works on the site is
 * on the team (people are read through `PeopleService`); the database checks it too.
 *
 * The lead starts the audit, which freezes the grid; the team records findings; the lead
 * writes the conclusion and completes it. Completed, it is read-only and a manager closes
 * it. Its findings, but strengths, are sources of corrective actions, whatever its status
 * after completion.
 */
@Injectable()
export class AuditsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly numbering: NumberingService,
    private readonly checklists: ChecklistsService,
    private readonly people: PeopleService,
  ) {}

  list(actor: Actor, query: AuditListQuery): Promise<Paginated<AuditSummary>> {
    return this.db.run(async (tx) => {
      const where = {
        AND: [
          auditsVisibleTo(actor),
          query.status ? { status: query.status } : {},
          query.siteId ? { siteId: query.siteId } : {},
          query.year
            ? {
                plannedDate: {
                  gte: fromDay(`${query.year}-01-01`),
                  lt: fromDay(`${query.year + 1}-01-01`),
                },
              }
            : {},
          query.mine
            ? {
                OR: [
                  { leadAuditorId: actor.userId },
                  { members: { some: { userId: actor.userId, removedAt: null } } },
                ],
              }
            : {},
          query.search
            ? {
                OR: [
                  { number: { contains: query.search, mode: 'insensitive' as const } },
                  { title: { contains: query.search, mode: 'insensitive' as const } },
                ],
              }
            : {},
        ],
      };
      const [rows, total] = await Promise.all([
        tx.audit.findMany({
          where,
          include: INCLUDE,
          orderBy: [{ plannedDate: 'asc' }, { number: 'asc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        tx.audit.count({ where }),
      ]);
      const [templates, counts] = await Promise.all([
        this.checklists.references(rows.map((row) => row.templateId)),
        this.findingCounts(
          tx,
          rows.map((row) => row.id),
        ),
      ]);
      return {
        items: rows.map((row) => this.toSummary(row, templates, counts.get(row.id))),
        page: query.page,
        pageSize: query.pageSize,
        total,
      };
    });
  }

  get(actor: Actor, id: string): Promise<AuditView> {
    return this.db.run(async (tx) =>
      this.toView(tx, actor, await this.requireVisible(tx, actor, id)),
    );
  }

  /** Active sites where the caller may plan audits, by name. */
  planningSites(actor: Actor): Promise<AuditSite[]> {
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

  /** What may be chosen to plan an audit on a site: grids and auditors. */
  planningOptions(actor: Actor, siteId: string): Promise<AuditPlanningOptions> {
    return this.db.run(async (tx) => {
      const site = await this.requireManagedSite(tx, actor, siteId);
      const [templates, auditors] = await Promise.all([
        this.checklists.publishedForSite(site.id),
        this.eligibleAuditors(tx, site),
      ]);
      const sites = await this.people.sitesOfAccounts(auditors.map((auditor) => auditor.id));
      const dependent = new Set(
        dependentAuditors(
          auditors.map((auditor) => auditor.id),
          sites,
          site,
        ),
      );
      return {
        templates: templates.map((template) => ({
          id: template.id,
          number: template.number,
          title: template.title,
          versionNumber: template.versionNumber,
          points: checklistPointCount(template.definition),
        })),
        auditors: auditors.map((auditor): AuditCandidate => ({
          ...auditor,
          independent: !dependent.has(auditor.id),
        })),
        auditOwnSiteAllowed: site.auditOwnSiteAllowed,
      };
    });
  }

  create(actor: Actor, raw: CreateAuditRequest): Promise<AuditView> {
    const input = createAuditSchema.parse(raw);
    const { id: clientId } = input;
    return this.db.run(async (tx) => {
      if (clientId) {
        const existing = await tx.audit.findUnique({ where: { id: clientId } });
        if (existing) {
          // A retried creation (lost answer) gives the same audit back to its author.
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
          'The grid does not apply to this site or has no published version',
        );
      }
      const team = [input.leadAuditorId, ...input.memberIds];
      await this.assertAuditors(tx, team, site);
      await this.assertIndependent(team, site);

      const id = clientId ?? uuidv7();
      const number = await this.numbering.next(tx, RESOURCE, AUDIT_NUMBER_DEFAULTS);
      try {
        await tx.audit.create({
          data: {
            id,
            tenantId: actor.tenantId,
            number,
            siteId: site.id,
            templateId: template.id,
            title: input.title,
            scope: input.scope,
            plannedDate: fromDay(input.plannedDate),
            leadAuditorId: input.leadAuditorId,
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        // Identifier used in another tenant (invisible here) or by a concurrent creation.
        if (clientId && isUniqueViolation(error)) throw idTaken();
        throw error;
      }
      if (input.memberIds.length > 0) {
        await tx.auditMember.createMany({
          data: input.memberIds.map((userId) => ({
            id: uuidv7(),
            tenantId: actor.tenantId,
            auditId: id,
            userId,
            addedBy: actor.userId,
          })),
        });
      }
      await this.audit.record(tx, {
        action: 'audit.created',
        resource: { type: RESOURCE, id },
        metadata: {
          number,
          siteId: site.id,
          templateId: template.id,
          templateNumber: template.number,
          plannedDate: input.plannedDate,
          leadAuditorId: input.leadAuditorId,
          memberIds: input.memberIds,
        },
      });
      return this.toView(tx, actor, await this.requireVisible(tx, actor, id));
    });
  }

  /** The plan of a planned audit: title, scope, day, team; audited before and after. */
  update(actor: Actor, id: string, input: UpdateAuditRequest): Promise<AuditView> {
    return this.db.run(async (tx) => {
      const row = await this.requireManaged(tx, actor, id);
      if (row.version !== input.version) throw stale();
      if (row.status !== 'PLANNED') {
        throw failure('not_editable', 'Only a planned audit changes its plan');
      }
      const currentMembers = row.members.map((member) => member.userId);
      const before = {
        title: row.title,
        scope: row.scope,
        plannedDate: toDay(row.plannedDate),
        leadAuditorId: row.leadAuditorId,
        memberIds: currentMembers,
      };
      const after = {
        title: input.title ?? before.title,
        scope: input.scope ?? before.scope,
        plannedDate: input.plannedDate ?? before.plannedDate,
        leadAuditorId: input.leadAuditorId ?? before.leadAuditorId,
        memberIds:
          input.memberIds ?? currentMembers.filter((userId) => userId !== input.leadAuditorId),
      };
      if (after.memberIds.includes(after.leadAuditorId)) {
        throw failure(
          'auditor_not_eligible',
          'The lead auditor is not also a member',
          HttpStatus.BAD_REQUEST,
        );
      }
      if (after.plannedDate !== before.plannedDate) {
        this.assertNotPast(after.plannedDate, row.site.timeZone);
      }
      const added = after.memberIds.filter((userId) => !currentMembers.includes(userId));
      const removed = currentMembers.filter((userId) => !after.memberIds.includes(userId));
      const team = [after.leadAuditorId, ...after.memberIds];
      const site = { id: row.siteId, companyId: row.site.companyId };
      const newcomers = [
        ...(after.leadAuditorId !== before.leadAuditorId ? [after.leadAuditorId] : []),
        ...added,
      ];
      await this.assertAuditors(tx, newcomers, site);
      await this.assertIndependent(team, {
        id: row.siteId,
        auditOwnSiteAllowed: row.site.auditOwnSiteAllowed,
      });

      const now = this.clock.now();
      // Members leaving first: the new lead may be one of them.
      if (removed.length > 0) {
        await tx.auditMember.updateMany({
          where: { auditId: id, userId: { in: removed }, removedAt: null },
          data: { removedAt: now, removedBy: actor.userId },
        });
      }
      const { count } = await tx.audit.updateMany({
        where: { id, version: input.version },
        data: {
          title: after.title,
          scope: after.scope,
          plannedDate: fromDay(after.plannedDate),
          leadAuditorId: after.leadAuditorId,
          version: { increment: 1 },
        },
      });
      if (count === 0) throw stale();
      if (added.length > 0) {
        await tx.auditMember.createMany({
          data: added.map((userId) => ({
            id: uuidv7(),
            tenantId: actor.tenantId,
            auditId: id,
            userId,
            addedBy: actor.userId,
            addedAt: now,
          })),
        });
      }
      await this.audit.record(tx, {
        action: 'audit.updated',
        resource: { type: RESOURCE, id },
        metadata: { number: row.number, before, after },
      });
      return this.toView(tx, actor, await this.requireVisible(tx, actor, id));
    });
  }

  transition(actor: Actor, id: string, input: AuditTransitionRequest): Promise<AuditView> {
    return this.db.run(async (tx) => {
      const row = await this.requireVisible(tx, actor, id);
      const location = locationOf(row);
      const rule = AUDIT_WORKFLOW.authorize({
        from: row.status,
        action: input.action,
        reason: input.reason,
        context: { isLead: row.leadAuditorId === actor.userId },
        holds: (permission) => actor.scopeOf(permission).coversSite(location),
      });
      if (row.version !== input.version) throw stale();
      const now = this.clock.now();
      let effects: object;
      let findings: number | null = null;
      if (input.action === 'start') {
        const template = await this.checklists.publishedOn(row.templateId, row.siteId);
        if (!template) {
          throw failure('template_unavailable', 'The grid has no published version any more');
        }
        // The rule of the site, or a person record, may have changed since the planning.
        await this.assertIndependent(teamOf(row), {
          id: row.siteId,
          auditOwnSiteAllowed: row.site.auditOwnSiteAllowed,
        });
        effects = { checklistVersionId: template.versionId, startedAt: now };
      } else if (input.action === 'complete') {
        const blockers = auditBlockers(row);
        if (blockers.length > 0) {
          throw failure('audit_incomplete', 'The audit needs a conclusion', HttpStatus.CONFLICT, {
            blockers,
          });
        }
        findings = await tx.auditFinding.count({ where: { auditId: id, withdrawnAt: null } });
        effects = { completedAt: now };
      } else if (input.action === 'close') {
        effects = { closedAt: now };
      } else {
        effects = { cancelledAt: now };
      }
      const { count } = await tx.audit.updateMany({
        where: { id, version: input.version, status: rule.from },
        data: { status: rule.to, ...effects, version: { increment: 1 } },
      });
      if (count === 0) throw stale();
      await this.audit.record(
        tx,
        AUDIT_WORKFLOW.auditEntry(rule, { type: RESOURCE, id }, input.reason, {
          number: row.number,
          siteId: row.siteId,
          ...(findings === null ? {} : { findings }),
        }),
      );
      return this.toView(tx, actor, await this.requireVisible(tx, actor, id));
    });
  }

  /** The lead's conclusion, while the audit is in progress. */
  conclude(actor: Actor, id: string, raw: AuditConclusionRequest): Promise<AuditView> {
    const input = auditConclusionSchema.parse(raw);
    return this.db.run(async (tx) => {
      const row = await this.requireVisible(tx, actor, id);
      if (!this.actsAsLead(actor, row)) throw notLead();
      if (row.status !== 'IN_PROGRESS') throw notRecordable();
      if (row.version !== input.version) throw stale();
      const { count } = await tx.audit.updateMany({
        where: { id, version: input.version, status: 'IN_PROGRESS' },
        data: { conclusion: input.conclusion, version: { increment: 1 } },
      });
      if (count === 0) throw stale();
      await this.audit.record(tx, {
        action: 'audit.conclusion_saved',
        resource: { type: RESOURCE, id },
        metadata: { number: row.number, written: input.conclusion !== null },
      });
      return this.toView(tx, actor, await this.requireVisible(tx, actor, id));
    });
  }

  /** A finding of a member of the team, while the audit is in progress. */
  addFinding(actor: Actor, id: string, raw: CreateAuditFindingRequest): Promise<AuditView> {
    const input = createAuditFindingSchema.parse(raw);
    return this.db.run(async (tx) => {
      const row = await this.requireRecording(tx, actor, id);
      if (input.id) {
        const existing = await tx.auditFinding.findUnique({ where: { id: input.id } });
        if (existing) {
          // A retried recording gives the same audit back to its author.
          if (existing.createdBy !== actor.userId || existing.auditId !== id) throw idTaken();
          return this.toView(tx, actor, row);
        }
      }
      await this.assertPoint(row, input.pointId);
      const rows = await tx.auditFinding.count({ where: { auditId: id } });
      if (rows >= AUDIT_FINDINGS_LIMIT) {
        throw failure('too_many_findings', `An audit carries at most ${AUDIT_FINDINGS_LIMIT}`);
      }
      const findingId = input.id ?? uuidv7();
      const rank = rows + 1;
      try {
        await tx.auditFinding.create({
          data: {
            id: findingId,
            tenantId: actor.tenantId,
            auditId: id,
            rank,
            classification: input.classification,
            pointId: input.pointId,
            description: input.description,
            requirement: input.requirement,
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        // A concurrent finding took the rank, or the identifier is used elsewhere.
        if (isUniqueViolation(error)) throw input.id ? idTaken() : stale();
        throw error;
      }
      await this.audit.record(tx, {
        action: 'audit.finding_recorded',
        resource: { type: RESOURCE, id },
        metadata: {
          number: row.number,
          findingId,
          reference: `${row.number}-${rank}`,
          classification: input.classification,
        },
      });
      return this.toView(tx, actor, await this.requireVisible(tx, actor, id));
    });
  }

  updateFinding(
    actor: Actor,
    id: string,
    findingId: string,
    raw: UpdateAuditFindingRequest,
  ): Promise<AuditView> {
    const input = updateAuditFindingSchema.parse(raw);
    return this.db.run(async (tx) => {
      const row = await this.requireRecording(tx, actor, id);
      const finding = await this.requireFinding(tx, id, findingId);
      if (finding.withdrawnAt !== null) {
        throw failure('already_withdrawn', 'The finding is withdrawn');
      }
      if (finding.version !== input.version) throw stale();
      if (input.pointId !== undefined) await this.assertPoint(row, input.pointId);
      const before = {
        classification: finding.classification,
        pointId: finding.pointId,
        requirement: finding.requirement,
      };
      const { count } = await tx.auditFinding.updateMany({
        where: { id: findingId, version: input.version, withdrawnAt: null },
        data: {
          ...(input.classification !== undefined ? { classification: input.classification } : {}),
          ...(input.pointId !== undefined ? { pointId: input.pointId } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.requirement !== undefined ? { requirement: input.requirement } : {}),
          version: { increment: 1 },
        },
      });
      if (count === 0) throw stale();
      await this.audit.record(tx, {
        action: 'audit.finding_updated',
        resource: { type: RESOURCE, id },
        metadata: {
          number: row.number,
          findingId,
          reference: `${row.number}-${finding.rank}`,
          before,
          after: {
            classification: input.classification ?? before.classification,
            pointId: input.pointId === undefined ? before.pointId : input.pointId,
            requirement: input.requirement === undefined ? before.requirement : input.requirement,
          },
        },
      });
      return this.toView(tx, actor, await this.requireVisible(tx, actor, id));
    });
  }

  /** A finding taken back while the audit is in progress: it stays, marked withdrawn. */
  withdrawFinding(
    actor: Actor,
    id: string,
    findingId: string,
    input: WithdrawAuditFindingRequest,
  ): Promise<AuditView> {
    return this.db.run(async (tx) => {
      const row = await this.requireRecording(tx, actor, id);
      const finding = await this.requireFinding(tx, id, findingId);
      if (finding.withdrawnAt !== null) {
        throw failure('already_withdrawn', 'The finding is already withdrawn');
      }
      if (finding.version !== input.version) throw stale();
      const { count } = await tx.auditFinding.updateMany({
        where: { id: findingId, version: input.version, withdrawnAt: null },
        data: {
          withdrawnAt: this.clock.now(),
          withdrawnBy: actor.userId,
          version: { increment: 1 },
        },
      });
      if (count === 0) throw stale();
      await this.audit.record(tx, {
        action: 'audit.finding_withdrawn',
        resource: { type: RESOURCE, id },
        metadata: {
          number: row.number,
          findingId,
          reference: `${row.number}-${finding.rank}`,
          classification: finding.classification,
        },
      });
      return this.toView(tx, actor, await this.requireVisible(tx, actor, id));
    });
  }

  /** What happened to an audit, oldest first, read from the audit log. */
  history(actor: Actor, id: string): Promise<AuditHistoryEntry[]> {
    return this.db.run(async (tx) => {
      await this.requireVisible(tx, actor, id);
      return this.readHistory(tx, id);
    });
  }

  /** The audit report as a PDF, with what the caller sees; audited. */
  async pdf(
    actor: Actor,
    id: string,
    params: PdfParams,
  ): Promise<{ number: string; content: Uint8Array }> {
    const read = await this.db.run(async (tx) => {
      const view = await this.toView(tx, actor, await this.requireVisible(tx, actor, id));
      const history = await this.readHistory(tx, id);
      const authorship = await pdfAuthorship(tx, actor);
      await this.audit.record(tx, pdfAuditEntry('audit', id, params));
      return { view, history, authorship, now: this.clock.now() };
    });
    const record = auditPdf(read.view, read.history, pdfContext(params.locale), read);
    return { number: read.view.number, content: await renderRecordPdf(record) };
  }

  /**
   * A finding as the source of a corrective action (`CapaService`): what the caller sees
   * of it, or 404. It takes actions once the audit is completed, closed or not, unless it
   * is withdrawn or a strength.
   */
  actionSource(
    actor: Actor,
    findingId: string,
  ): Promise<{ id: string; number: string; siteId: string; settled: boolean }> {
    return this.db.run(async (tx) => {
      const finding = await tx.auditFinding.findFirst({
        where: { id: findingId, audit: { is: auditsVisibleTo(actor) } },
        select: {
          id: true,
          rank: true,
          classification: true,
          withdrawnAt: true,
          audit: { select: { number: true, siteId: true, status: true } },
        },
      });
      if (!finding) throw notFound('Finding');
      return {
        id: finding.id,
        number: `${finding.audit.number}-${finding.rank}`,
        siteId: finding.audit.siteId,
        settled: !this.actionable(finding.audit.status, finding),
      };
    });
  }

  // ---------------------------------------------------------------- rules

  private actionable(
    status: AuditStatus,
    finding: { classification: AuditFindingClass; withdrawnAt: Date | null },
  ): boolean {
    return (
      (status === 'COMPLETED' || status === 'CLOSED') &&
      finding.withdrawnAt === null &&
      AUDIT_FINDING_ACTIONABLE.includes(finding.classification)
    );
  }

  /** The lead of an audit who still holds `audit:perform` on its site. */
  private actsAsLead(actor: Actor, row: AuditRow): boolean {
    return row.leadAuditorId === actor.userId && actor.scopeOf(PERFORM).coversSite(locationOf(row));
  }

  /** A member of the team (or its lead) who still holds `audit:perform` on its site. */
  private actsOnTeam(actor: Actor, row: AuditRow): boolean {
    return teamOf(row).includes(actor.userId) && actor.scopeOf(PERFORM).coversSite(locationOf(row));
  }

  /** An audit is never planned in the past of the site's calendar. */
  private assertNotPast(day: string, timeZone: string): void {
    if (day < todayIn(timeZone, this.clock.now())) {
      throw failure('date_in_past', 'The day is over on the site', HttpStatus.BAD_REQUEST);
    }
  }

  /** A point of the frozen grid, or none. */
  private async assertPoint(row: AuditRow, pointId: string | null): Promise<void> {
    if (pointId === null) return;
    if (!positionOf(await this.frozenDefinition(row), pointId)) {
      throw failure('unknown_point', 'The point is not on the grid', HttpStatus.BAD_REQUEST);
    }
  }

  /** Active accounts that perform and read audits on a site. */
  private async eligibleAuditors(
    tx: TenantTransaction,
    site: SiteLocation,
  ): Promise<AuditPerson[]> {
    const [performers, readers] = await Promise.all([
      activeHoldersOn(tx, PERFORM, site, CANDIDATE_LIMIT),
      activeHoldersOn(tx, READ, site, CANDIDATE_LIMIT),
    ]);
    const reading = new Set(readers.map((reader) => reader.id));
    return performers.filter((person) => reading.has(person.id));
  }

  /** Each auditor is an active account that performs and reads audits on the site. */
  private async assertAuditors(
    tx: TenantTransaction,
    userIds: readonly string[],
    site: SiteLocation,
  ): Promise<void> {
    const refused: string[] = [];
    for (const userId of new Set(userIds)) {
      const user = await tx.user.findFirst({
        where: { id: userId, status: 'ACTIVE', archivedAt: null },
        select: { id: true },
      });
      const grants = user ? await loadGrants(tx, user.id) : undefined;
      if (!grants?.scopeOf(PERFORM).coversSite(site) || !grants.scopeOf(READ).coversSite(site)) {
        refused.push(userId);
      }
    }
    if (refused.length > 0) {
      throw failure(
        'auditor_not_eligible',
        'An auditor must be an active account that performs and reads audits here',
        HttpStatus.BAD_REQUEST,
        { userIds: refused },
      );
    }
  }

  /** Separation of duties: nobody on the team audits their own site, unless allowed. */
  private async assertIndependent(
    team: readonly string[],
    site: { id: string; auditOwnSiteAllowed: boolean },
  ): Promise<void> {
    if (site.auditOwnSiteAllowed) return;
    const dependent = dependentAuditors(team, await this.people.sitesOfAccounts(team), site);
    if (dependent.length > 0) {
      throw failure(
        'auditor_not_independent',
        'An auditor does not audit their own site',
        HttpStatus.CONFLICT,
        { userIds: dependent },
      );
    }
  }

  // -------------------------------------------------------------- reading

  private async frozenDefinition(row: AuditRow): Promise<ChecklistDefinition> {
    const content = row.checklistVersionId
      ? await this.checklists.versionContent(row.checklistVersionId)
      : null;
    if (!content) throw new Error('A started audit has a frozen grid');
    return content.definition;
  }

  private async findingCounts(
    tx: TenantTransaction,
    auditIds: readonly string[],
  ): Promise<Map<string, FindingCounts>> {
    if (auditIds.length === 0) return new Map();
    const groups = await tx.auditFinding.groupBy({
      by: ['auditId', 'classification'],
      where: { auditId: { in: [...auditIds] }, withdrawnAt: null },
      _count: { _all: true },
    });
    const counts = new Map<string, FindingCounts>();
    for (const group of groups) {
      const entry = counts.get(group.auditId) ?? noFindings();
      entry[group.classification] = group._count._all;
      counts.set(group.auditId, entry);
    }
    return counts;
  }

  private async readHistory(tx: TenantTransaction, id: string): Promise<AuditHistoryEntry[]> {
    const events = await tx.auditEvent.findMany({
      where: { resourceType: RESOURCE, resourceId: id },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
      include: { actor: { select: { email: true } } },
      take: HISTORY_LIMIT,
    });
    return events.map((event) => {
      const metadata = (event.metadata ?? {}) as { reference?: unknown };
      return {
        id: event.id,
        occurredAt: event.occurredAt.toISOString(),
        action: event.action,
        actorEmail: event.actor?.email ?? null,
        fromStatus: asStatus(event.fromStatus),
        toStatus: asStatus(event.toStatus),
        reason: event.reason,
        findingReference: typeof metadata.reference === 'string' ? metadata.reference : null,
      };
    });
  }

  /** A site where the caller plans audits; elsewhere, the answer of an unknown site. */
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
        auditOwnSiteAllowed: true,
        company: { select: { name: true } },
      },
    });
    if (!site) throw notFound('Site');
    return site;
  }

  private async requireVisible(tx: TenantTransaction, actor: Actor, id: string): Promise<AuditRow> {
    const row = await tx.audit.findFirst({
      where: { AND: [{ id }, auditsVisibleTo(actor)] },
      include: INCLUDE,
    });
    if (!row) throw notFound('Audit');
    return row;
  }

  /** An audit the caller sees and manages; seen but not managed: 403. */
  private async requireManaged(tx: TenantTransaction, actor: Actor, id: string): Promise<AuditRow> {
    const row = await this.requireVisible(tx, actor, id);
    if (!actor.scopeOf(MANAGE).coversSite(locationOf(row))) {
      throw forbidden('Changing an audit needs audit:manage on its site');
    }
    return row;
  }

  /** An audit in progress of whose team the caller is. */
  private async requireRecording(
    tx: TenantTransaction,
    actor: Actor,
    id: string,
  ): Promise<AuditRow> {
    const row = await this.requireVisible(tx, actor, id);
    if (!this.actsOnTeam(actor, row)) throw notOnTeam();
    if (row.status !== 'IN_PROGRESS') throw notRecordable();
    return row;
  }

  private async requireFinding(tx: TenantTransaction, auditId: string, findingId: string) {
    const finding = await tx.auditFinding.findFirst({ where: { id: findingId, auditId } });
    if (!finding) throw notFound('Finding');
    return finding;
  }

  private toSummary(
    row: AuditRow,
    templates: Map<string, ChecklistReference>,
    counts: FindingCounts | undefined,
  ): AuditSummary {
    const template: AuditTemplateRef = templates.get(row.templateId) ?? {
      id: row.templateId,
      number: '—',
      title: { fr: '—', en: '—' },
    };
    return {
      id: row.id,
      number: row.number,
      status: row.status,
      title: row.title,
      site: {
        id: row.siteId,
        name: row.site.name,
        companyName: row.site.company.name,
        timeZone: row.site.timeZone,
      },
      template,
      lead: row.lead,
      plannedDate: toDay(row.plannedDate),
      findings: counts ?? noFindings(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async toView(tx: TenantTransaction, actor: Actor, row: AuditRow): Promise<AuditView> {
    const location = locationOf(row);
    const [templates, checklist, findingRows, counts] = await Promise.all([
      this.checklists.references([row.templateId]),
      row.checklistVersionId
        ? this.checklists.versionContent(row.checklistVersionId)
        : row.status === 'PLANNED'
          ? this.checklists.publishedOn(row.templateId, row.siteId).then(
              (template) =>
                template && {
                  id: template.versionId,
                  number: template.versionNumber,
                  definition: template.definition,
                },
            )
          : Promise.resolve(null),
      tx.auditFinding.findMany({
        where: { auditId: row.id },
        include: { author: PERSON },
        orderBy: { rank: 'asc' },
      }),
      this.findingCounts(tx, [row.id]),
    ]);
    const findingList: AuditFindingView[] = findingRows.map((finding) => {
      const position =
        finding.pointId === null
          ? null
          : positionOf(checklist?.definition ?? null, finding.pointId);
      return {
        id: finding.id,
        reference: `${row.number}-${finding.rank}`,
        classification: finding.classification,
        pointId: finding.pointId,
        section: position?.section ?? null,
        point: position?.point ?? null,
        description: finding.description,
        requirement: finding.requirement,
        version: finding.version,
        createdBy: finding.author,
        createdAt: finding.createdAt.toISOString(),
        withdrawnAt: finding.withdrawnAt?.toISOString() ?? null,
        actionable: this.actionable(row.status, finding),
      };
    });
    const blockers: AuditBlocker[] = row.status === 'IN_PROGRESS' ? auditBlockers(row) : [];
    const availableActions = AUDIT_WORKFLOW.available(
      row.status,
      { isLead: row.leadAuditorId === actor.userId },
      (permission) => actor.scopeOf(permission).coversSite(location),
    ).filter((action: AuditAction) => {
      if (action === 'start') return checklist !== null;
      if (action === 'complete') return blockers.length === 0;
      return true;
    });
    const recording = row.status === 'IN_PROGRESS';
    return {
      ...this.toSummary(row, templates, counts.get(row.id)),
      version: row.version,
      scope: row.scope,
      members: row.members.map((member) => member.user),
      conclusion: row.conclusion,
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
      findingList,
      blockers,
      availableActions,
      canRecord: recording && this.actsOnTeam(actor, row),
      canConclude: recording && this.actsAsLead(actor, row),
      canEdit: row.status === 'PLANNED' && actor.scopeOf(MANAGE).coversSite(location),
    };
  }
}
