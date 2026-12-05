import { HttpStatus, Injectable } from '@nestjs/common';
import {
  ERROR_CODES,
  INVESTIGATION_NUMBER_DEFAULTS,
  INVESTIGATION_STATUSES,
  type InvestigationErrorReason,
  type InvestigationHistoryEntry,
  type InvestigationListQuery,
  type InvestigationPerson,
  type InvestigationStatus,
  type InvestigationSummary,
  type InvestigationTeamRequest,
  type InvestigationTimelineEntry,
  type InvestigationTransitionRequest,
  type InvestigationView,
  type IncidentStatus,
  missingInvestigationFields,
  type OpenInvestigationRequest,
  type Paginated,
  type PermissionKey,
  PERMISSIONS,
  type UpdateInvestigationRequest,
  utcToZonedLocal,
  zonedLocalToUtc,
  type PdfParams,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { NumberingService } from '../numbering/numbering.service.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import {
  INVESTIGATION_WORKFLOW,
  type InvestigationTransitionContext,
} from './investigation.workflow.js';
import { investigationPdf } from './investigation-pdf.js';
import { pdfAuditEntry, pdfAuthorship, pdfContext } from '../pdf/pdf.js';
import { renderRecordPdf } from '../pdf/record-pdf.js';

const READ = PERMISSIONS.INCIDENT_READ;
const MANAGE = PERMISSIONS.INVESTIGATION_MANAGE;
const APPROVE = PERMISSIONS.INVESTIGATION_APPROVE;
/** Permissions that show the investigations of a site to whoever holds one there. */
const SEEING: readonly PermissionKey[] = [READ, MANAGE, APPROVE];
const UNIQUE_VIOLATION = 'P2002';
const HISTORY_LIMIT = 500;
const CANDIDATE_LIMIT = 500;

const notFound = (what: string) => new AppException(ERROR_CODES.NOT_FOUND, `${what} not found`);
const failure = (
  reason: InvestigationErrorReason,
  message: string,
  status: HttpStatus.CONFLICT | HttpStatus.BAD_REQUEST = HttpStatus.CONFLICT,
  extra: Record<string, unknown> = {},
) =>
  new AppException(
    status === HttpStatus.CONFLICT ? ERROR_CODES.CONFLICT : ERROR_CODES.BAD_REQUEST,
    message,
    { status, details: { reason, ...extra } },
  );
const forbidden = (message: string) => new AppException(ERROR_CODES.FORBIDDEN, message);
const stale = () => failure('stale_version', 'The investigation was modified meanwhile; reload it');
const notEditable = () => failure('not_editable', 'The investigation changes only in progress');
const isUniqueViolation = (error: unknown) =>
  (error as { code?: string }).code === UNIQUE_VIOLATION;
const asStatus = (value: string | null): InvestigationStatus | null =>
  value !== null && (INVESTIGATION_STATUSES as readonly string[]).includes(value)
    ? (value as InvestigationStatus)
    : null;

const PERSON = { select: { id: true, email: true } } as const;
const INCLUDE = {
  incident: {
    select: {
      id: true,
      number: true,
      status: true,
      title: true,
      description: true,
      occurredAt: true,
      siteId: true,
      site: {
        select: {
          name: true,
          timeZone: true,
          companyId: true,
          investigationSelfApprovalAllowed: true,
          company: { select: { name: true } },
        },
      },
    },
  },
  lead: PERSON,
  approver: PERSON,
  members: {
    select: { userId: true, removedAt: true, user: PERSON },
    orderBy: { addedAt: 'asc' },
  },
} as const;

interface InvestigationRow {
  id: string;
  number: string;
  status: InvestigationStatus;
  incidentId: string;
  leadId: string;
  timeline: unknown;
  immediateCauses: unknown;
  rootCauses: unknown;
  conclusions: string | null;
  createdAt: Date;
  updatedAt: Date;
  submittedAt: Date | null;
  approvedAt: Date | null;
  version: number;
  incident: {
    id: string;
    number: string;
    status: IncidentStatus;
    title: string | null;
    description: string | null;
    occurredAt: Date | null;
    siteId: string;
    site: {
      name: string;
      timeZone: string;
      companyId: string;
      investigationSelfApprovalAllowed: boolean;
      company: { name: string };
    };
  };
  lead: InvestigationPerson;
  approver: InvestigationPerson | null;
  members: { userId: string; removedAt: Date | null; user: InvestigationPerson }[];
}

interface IncidentRef {
  id: string;
  number: string;
  status: IncidentStatus;
  siteId: string;
  site: { companyId: string; timeZone: string };
}

/** Stored form of a fact of the timeline. */
interface StoredFact {
  at: string;
  text: string;
}

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
const facts = (value: unknown): StoredFact[] =>
  Array.isArray(value)
    ? value.filter(
        (item): item is StoredFact =>
          typeof item === 'object' &&
          item !== null &&
          typeof (item as StoredFact).at === 'string' &&
          typeof (item as StoredFact).text === 'string',
      )
    : [];

const locationOf = (incident: { siteId: string; site: { companyId: string } }) => ({
  id: incident.siteId,
  companyId: incident.site.companyId,
});

/**
 * Investigations seen by a caller: those of the sites where they read incidents, open or
 * approve investigations; and, outside that scope, those whose team they are on, until
 * approved (the team works on it for its duration only).
 */
export function investigationsVisibleTo(actor: Actor): object {
  return {
    OR: [
      ...SEEING.map((permission) => ({
        incident: { is: { site: { is: actor.scopeOf(permission).siteFilter() } } },
      })),
      {
        status: { not: 'APPROVED' },
        OR: [
          { leadId: actor.userId },
          { members: { some: { userId: actor.userId, removedAt: null } } },
        ],
      },
    ],
  };
}

/**
 * Investigations (lot P2-05).
 *
 * One per incident, opened while the incident is under investigation by whoever holds
 * `investigation:manage` on its site, who also composes the team (a lead, members). The
 * team writes the content while it is in progress; the lead submits it; whoever holds
 * `investigation:approve` approves it (off the team, unless the site allows it) or returns
 * it with a reason. Approved, it changes no more — the database refuses it too. Every
 * change is audited in the same unit of work; the history is read from the audit log.
 */
@Injectable()
export class InvestigationsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly numbering: NumberingService,
  ) {}

  list(actor: Actor, query: InvestigationListQuery): Promise<Paginated<InvestigationSummary>> {
    const search = query.search;
    const where = {
      AND: [
        investigationsVisibleTo(actor),
        query.status ? { status: query.status } : {},
        query.mine
          ? {
              OR: [
                { leadId: actor.userId },
                { members: { some: { userId: actor.userId, removedAt: null } } },
              ],
            }
          : {},
        search
          ? {
              OR: [
                { number: { contains: search, mode: 'insensitive' as const } },
                {
                  incident: { is: { number: { contains: search, mode: 'insensitive' as const } } },
                },
                { incident: { is: { title: { contains: search, mode: 'insensitive' as const } } } },
              ],
            }
          : {},
      ],
    };
    return this.db.run(async (tx) => {
      const [rows, total] = await Promise.all([
        tx.investigation.findMany({
          where,
          include: {
            incident: {
              select: {
                number: true,
                title: true,
                site: { select: { name: true, timeZone: true } },
              },
            },
            lead: PERSON,
          },
          orderBy: [{ [query.sort]: query.order }, { id: 'asc' as const }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        tx.investigation.count({ where }),
      ]);
      return {
        items: rows.map((row) => ({
          id: row.id,
          number: row.number,
          status: row.status,
          incidentId: row.incidentId,
          incidentNumber: row.incident.number,
          incidentTitle: row.incident.title,
          siteName: row.incident.site.name,
          siteTimeZone: row.incident.site.timeZone,
          lead: row.lead,
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
        })),
        page: query.page,
        pageSize: query.pageSize,
        total,
      };
    });
  }

  get(actor: Actor, id: string): Promise<InvestigationView> {
    return this.db.run(async (tx) => this.toView(actor, await this.requireVisible(tx, actor, id)));
  }

  /** Opens the investigation of an incident under investigation, with its team. */
  open(actor: Actor, input: OpenInvestigationRequest): Promise<InvestigationView> {
    return this.db.run(async (tx) => {
      const incident = await this.requireManagedIncident(tx, actor, input.incidentId);
      const existing = await tx.investigation.findFirst({
        where: { incidentId: incident.id },
        select: { id: true },
      });
      // The same identifier on the same incident: the client's retry.
      if (existing && input.id === existing.id) {
        return this.toView(actor, await this.requireVisible(tx, actor, existing.id));
      }
      if (existing) throw failure('investigation_exists', 'This incident has its investigation');
      if (incident.status !== 'INVESTIGATING') {
        throw failure('incident_not_investigating', 'The incident is not under investigation');
      }
      await this.assertAvailable(tx, [input.leadId, ...input.memberIds]);

      const id = input.id ?? uuidv7();
      const number = await this.numbering.next(tx, 'investigation', INVESTIGATION_NUMBER_DEFAULTS);
      try {
        await tx.investigation.create({
          data: {
            id,
            tenantId: actor.tenantId,
            number,
            incidentId: incident.id,
            leadId: input.leadId,
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw failure('investigation_exists', 'This incident has its investigation');
        }
        throw error;
      }
      if (input.memberIds.length > 0) {
        await tx.investigationMember.createMany({
          data: input.memberIds.map((userId) => ({
            id: uuidv7(),
            tenantId: actor.tenantId,
            investigationId: id,
            userId,
            addedBy: actor.userId,
          })),
        });
      }
      await this.audit.record(tx, {
        action: 'investigation.opened',
        resource: { type: 'investigation', id },
        metadata: {
          number,
          incidentId: incident.id,
          incidentNumber: incident.number,
          leadId: input.leadId,
          memberIds: input.memberIds,
        },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  /** The whole team, while in progress, by whoever manages investigations on the site. */
  setTeam(actor: Actor, id: string, input: InvestigationTeamRequest): Promise<InvestigationView> {
    return this.db.run(async (tx) => {
      const row = await this.requireVisible(tx, actor, id);
      if (!actor.scopeOf(MANAGE).coversSite(locationOf(row.incident))) {
        throw forbidden('Composing the team needs investigation:manage on the site');
      }
      if (row.status !== 'IN_PROGRESS') throw notEditable();
      if (row.version !== input.version) throw stale();
      await this.assertAvailable(tx, [input.leadId, ...input.memberIds]);

      const before = this.activeMemberIds(row);
      const wanted = new Set(input.memberIds);
      const removed = before.filter((userId) => !wanted.has(userId));
      const added = input.memberIds.filter((userId) => !before.includes(userId));

      const { count } = await tx.investigation.updateMany({
        where: { id, version: input.version, status: 'IN_PROGRESS' },
        data: { leadId: input.leadId, version: { increment: 1 } },
      });
      if (count === 0) throw stale();
      if (removed.length > 0) {
        await tx.investigationMember.updateMany({
          where: { investigationId: id, userId: { in: removed }, removedAt: null },
          data: { removedAt: this.clock.now(), removedBy: actor.userId },
        });
      }
      if (added.length > 0) {
        await tx.investigationMember.createMany({
          data: added.map((userId) => ({
            id: uuidv7(),
            tenantId: actor.tenantId,
            investigationId: id,
            userId,
            addedBy: actor.userId,
          })),
        });
      }
      await this.audit.record(tx, {
        action: 'investigation.team_changed',
        resource: { type: 'investigation', id },
        metadata: {
          number: row.number,
          before: { leadId: row.leadId, memberIds: before },
          after: { leadId: input.leadId, memberIds: input.memberIds },
        },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  /** The content, by the team, while in progress. A list given replaces the stored one. */
  update(actor: Actor, id: string, input: UpdateInvestigationRequest): Promise<InvestigationView> {
    return this.db.run(async (tx) => {
      const row = await this.requireVisible(tx, actor, id);
      if (!this.isActiveOnTeam(actor, row)) {
        throw forbidden('Only the team of the investigation writes its content');
      }
      if (row.status !== 'IN_PROGRESS') throw notEditable();
      if (row.version !== input.version) throw stale();

      const { version, timeline, immediateCauses, rootCauses, conclusions } = input;
      const changes = {
        ...(timeline === undefined
          ? {}
          : { timeline: this.storedTimeline(timeline, row.incident.site.timeZone) }),
        ...(immediateCauses === undefined ? {} : { immediateCauses }),
        ...(rootCauses === undefined ? {} : { rootCauses }),
        ...(conclusions === undefined ? {} : { conclusions }),
      };
      const { count } = await tx.investigation.updateMany({
        where: { id, version, status: 'IN_PROGRESS' },
        data: { ...changes, version: { increment: 1 } },
      });
      if (count === 0) throw stale();
      await this.audit.record(tx, {
        action: 'investigation.updated',
        resource: { type: 'investigation', id },
        metadata: { number: row.number, fields: Object.keys(changes).sort() },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  transition(
    actor: Actor,
    id: string,
    input: InvestigationTransitionRequest,
  ): Promise<InvestigationView> {
    return this.db.run(async (tx) => {
      const row = await this.requireVisible(tx, actor, id);
      const location = locationOf(row.incident);
      const rule = INVESTIGATION_WORKFLOW.authorize({
        from: row.status,
        action: input.action,
        reason: input.reason,
        context: this.contextOf(actor, row),
        holds: (permission) => actor.scopeOf(permission).coversSite(location),
      });
      if (row.version !== input.version) throw stale();
      if (rule.to === 'SUBMITTED') {
        const missing = missingInvestigationFields(this.content(row));
        if (missing.length > 0) {
          throw failure('incomplete', 'Required content is missing', HttpStatus.CONFLICT, {
            fields: missing,
          });
        }
      }

      const now = this.clock.now();
      const { count } = await tx.investigation.updateMany({
        where: { id, version: input.version, status: rule.from },
        data: {
          status: rule.to,
          ...(rule.to === 'SUBMITTED' ? { submittedAt: now } : {}),
          ...(rule.to === 'APPROVED'
            ? { approvedAt: now, approvedBy: actor.userId }
            : { approvedAt: null, approvedBy: null }),
          version: { increment: 1 },
        },
      });
      if (count === 0) throw stale();
      await this.audit.record(
        tx,
        INVESTIGATION_WORKFLOW.auditEntry(rule, { type: 'investigation', id }, input.reason, {
          number: row.number,
          incidentId: row.incidentId,
        }),
      );
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  /**
   * The printed record (lot P2-16): what the caller may read of the file at this instant,
   * as the detail route shows it, with its history; the generation is audited in the same
   * unit of work. The PDF is laid out once the unit of work is over.
   */
  async pdf(
    actor: Actor,
    id: string,
    params: PdfParams,
  ): Promise<{ number: string; content: Uint8Array }> {
    const read = await this.db.run(async (tx) => {
      // Read before the audit entry below: the history stops at this generation.
      const view = await this.get(actor, id);
      const history = await this.history(actor, id);
      const authorship = await pdfAuthorship(tx, actor);
      await this.audit.record(tx, pdfAuditEntry('investigation', id, params));
      return { view, history, authorship, now: this.clock.now() };
    });
    const record = investigationPdf(read.view, read.history, pdfContext(params.locale), read);
    return { number: read.view.number, content: await renderRecordPdf(record) };
  }

  /** What happened to an investigation, oldest first, read from the audit log. */
  history(actor: Actor, id: string): Promise<InvestigationHistoryEntry[]> {
    return this.db.run(async (tx) => {
      await this.requireVisible(tx, actor, id);
      const events = await tx.auditEvent.findMany({
        where: { resourceType: 'investigation', resourceId: id },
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
   * Active accounts that may join the team of an incident's investigation, whatever their
   * scope (an expert of another site may investigate), by e-mail.
   */
  teamCandidates(actor: Actor, incidentId: string): Promise<InvestigationPerson[]> {
    return this.db.run(async (tx) => {
      await this.requireManagedIncident(tx, actor, incidentId);
      return tx.user.findMany({
        where: { status: 'ACTIVE', archivedAt: null },
        select: { id: true, email: true },
        orderBy: [{ email: 'asc' }, { id: 'asc' }],
        take: CANDIDATE_LIMIT,
      });
    });
  }

  // ---------------------------------------------------------------- rules

  private contextOf(actor: Actor, row: InvestigationRow): InvestigationTransitionContext {
    return {
      isLead: row.leadId === actor.userId,
      // Whoever was ever on the team counts: leaving it does not make an approver.
      isOnTeam: row.leadId === actor.userId || row.members.some((m) => m.userId === actor.userId),
      selfApprovalAllowed: row.incident.site.investigationSelfApprovalAllowed,
      incidentInvestigating: row.incident.status === 'INVESTIGATING',
    };
  }

  /** Facts at UTC instants, in time order; a time the site's clocks never show is refused. */
  private storedTimeline(
    timeline: NonNullable<UpdateInvestigationRequest['timeline']>,
    timeZone: string,
  ): { at: string; text: string }[] {
    return timeline
      .map((entry, index) => {
        const at = zonedLocalToUtc(entry.atLocal, timeZone);
        if (!at) {
          throw failure(
            'nonexistent_local_time',
            'This time does not exist on the clocks of the site',
            HttpStatus.BAD_REQUEST,
            { index },
          );
        }
        return { at: at.toISOString(), text: entry.text };
      })
      .sort((a, b) => a.at.localeCompare(b.at));
  }

  private isActiveOnTeam(actor: Actor, row: InvestigationRow): boolean {
    return row.leadId === actor.userId || this.activeMemberIds(row).includes(actor.userId);
  }

  private activeMemberIds(row: InvestigationRow): string[] {
    return row.members.filter((m) => m.removedAt === null).map((m) => m.userId);
  }

  /** Every account named exists, is active and not archived. */
  private async assertAvailable(tx: TenantTransaction, userIds: string[]): Promise<void> {
    const found = await tx.user.findMany({
      where: { id: { in: userIds }, status: 'ACTIVE', archivedAt: null },
      select: { id: true },
    });
    const available = new Set(found.map((user) => user.id));
    const unavailable = userIds.filter((userId) => !available.has(userId));
    if (unavailable.length > 0) {
      throw failure(
        'user_unavailable',
        'An account of the team is unknown or inactive',
        HttpStatus.BAD_REQUEST,
        { userIds: unavailable },
      );
    }
  }

  // -------------------------------------------------------------- reading

  /** An incident of a site where the caller manages investigations; else unknown. */
  private async requireManagedIncident(
    tx: TenantTransaction,
    actor: Actor,
    incidentId: string,
  ): Promise<IncidentRef> {
    const incident = await tx.incident.findFirst({
      where: {
        id: incidentId,
        status: { not: 'DRAFT' },
        site: { is: actor.scopeOf(MANAGE).siteFilter() },
      },
      select: {
        id: true,
        number: true,
        status: true,
        siteId: true,
        site: { select: { companyId: true, timeZone: true } },
      },
    });
    if (!incident) throw notFound('Incident');
    return incident;
  }

  private async requireVisible(
    tx: TenantTransaction,
    actor: Actor,
    id: string,
  ): Promise<InvestigationRow> {
    const row = await tx.investigation.findFirst({
      where: { AND: [{ id }, investigationsVisibleTo(actor)] },
      include: INCLUDE,
    });
    if (!row) throw notFound('Investigation');
    return row;
  }

  private content(row: InvestigationRow) {
    return {
      timeline: facts(row.timeline),
      immediateCauses: strings(row.immediateCauses),
      rootCauses: strings(row.rootCauses),
      conclusions: row.conclusions,
    };
  }

  private toView(actor: Actor, row: InvestigationRow): InvestigationView {
    const location = locationOf(row.incident);
    const holds = (permission: PermissionKey) => actor.scopeOf(permission).coversSite(location);
    const zone = row.incident.site.timeZone;
    const content = this.content(row);
    const timeline: InvestigationTimelineEntry[] = content.timeline.map((fact) => ({
      at: fact.at,
      atLocal: utcToZonedLocal(new Date(fact.at), zone),
      text: fact.text,
    }));
    const inProgress = row.status === 'IN_PROGRESS';
    return {
      id: row.id,
      number: row.number,
      status: row.status,
      incident: {
        id: row.incident.id,
        number: row.incident.number,
        status: row.incident.status,
        title: row.incident.title,
        description: row.incident.description,
        occurredAt: row.incident.occurredAt?.toISOString() ?? null,
        occurredAtLocal: row.incident.occurredAt
          ? utcToZonedLocal(row.incident.occurredAt, zone)
          : null,
        siteId: row.incident.siteId,
        siteName: row.incident.site.name,
        siteTimeZone: zone,
        companyName: row.incident.site.company.name,
      },
      lead: row.lead,
      members: row.members.filter((m) => m.removedAt === null).map((m) => m.user),
      timeline,
      immediateCauses: content.immediateCauses,
      rootCauses: content.rootCauses,
      conclusions: content.conclusions,
      version: row.version,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      submittedAt: row.submittedAt?.toISOString() ?? null,
      approvedAt: row.approvedAt?.toISOString() ?? null,
      approvedBy: row.approver,
      availableActions: INVESTIGATION_WORKFLOW.available(
        row.status,
        this.contextOf(actor, row),
        holds,
      ),
      canEdit: inProgress && this.isActiveOnTeam(actor, row),
      canManageTeam: inProgress && holds(MANAGE),
      missingFields: missingInvestigationFields(content),
    };
  }
}
