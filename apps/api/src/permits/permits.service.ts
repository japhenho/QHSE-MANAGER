import { HttpStatus, Injectable } from '@nestjs/common';
import {
  approvalConflict,
  type CreateIsolationPointRequest,
  type CreatePermitValues,
  type Eligibility,
  ERROR_CODES,
  ISOLATION_POINTS_MAX,
  isolationAllowedOnPermit,
  type IsolationPointAction,
  type IsolationPointStatus,
  type IsolationPointTransitionRequest,
  type IsolationPointView,
  type LocalizedLabels,
  lockoutCleared,
  lockoutVerified,
  type OfflinePermit,
  type Paginated,
  type PdfParams,
  type PermissionKey,
  PERMISSIONS,
  PERMIT_EXPIRING_STATUSES,
  PERMIT_NUMBER_DEFAULTS,
  type PermitActivationCondition,
  PERMIT_ACTIVATION_REFUSALS,
  type PermitApprovalFact,
  type PermitConditionCheck,
  type PermitErrorReason,
  type PermitHistoryEntry,
  type PermitListQuery,
  type PermitOptions,
  type PermitPersonRef,
  type PermitSite,
  type PermitStatus,
  type PermitSummary,
  type PermitTransitionRequest,
  type PermitTypeDefinition,
  permitTypeDefinitionSchema,
  type PermitView,
  type PermitWorkerCheck,
  type UpdateIsolationPointRequest,
  type UpdatePermitRequest,
  pendingApprovalStep,
  permitBlockers,
  permitExtensionAllowed,
  permitStatusAt,
  permitsOverlap,
  SIMOPS_CONCURRENT_STATUSES,
  SIMOPS_DECIDING_STATUSES,
  simopsAccepted,
  type SimopsDecision,
  type SimopsDecisionRequest,
  type SimopsOverlapView,
  todayIn,
  utcToZonedLocal,
  zonedLocalToUtc,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { ContractorsService } from '../contractors/contractors.service.js';
import { InspectionsService } from '../inspections/inspections.service.js';
import { NumberingService } from '../numbering/numbering.service.js';
import { type PersonPlacement, PeopleService } from '../people/people.service.js';
import { pdfAuditEntry, pdfAuthorship, pdfContext } from '../pdf/pdf.js';
import { renderRecordPdf } from '../pdf/record-pdf.js';
import { QualificationTypesService } from '../qualifications/qualification-types.service.js';
import type { SiteLocation } from '../rbac/access-scope.js';
import { QualificationsService } from '../qualifications/qualifications.service.js';
import { TaskAnalysesService } from '../task-analyses/task-analyses.service.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import { PERMIT_WORKFLOW } from './permit.workflow.js';
import { ISOLATION_POINT_WORKFLOW } from './permit-isolation.workflow.js';
import { permitPdf } from './permit-pdf.js';
import { PermitTypesService } from './permit-types.service.js';
import { PermitZonesService } from './permit-zones.service.js';

const READ = PERMISSIONS.PERMIT_READ;
const MANAGE = PERMISSIONS.PERMIT_MANAGE;
const APPROVE = PERMISSIONS.PERMIT_APPROVE;
const SIMOPS = PERMISSIONS.PERMIT_SIMOPS;
const RESOURCE = 'permit';
const UNIQUE_VIOLATION = 'P2002';
const SITE_LIMIT = 500;
const PEOPLE_LIMIT = 500;
const HISTORY_LIMIT = 500;

const failure = (
  reason: PermitErrorReason,
  message: string,
  status: HttpStatus = HttpStatus.CONFLICT,
  details: Record<string, unknown> = {},
) =>
  new AppException(
    status === HttpStatus.BAD_REQUEST ? ERROR_CODES.BAD_REQUEST : ERROR_CODES.CONFLICT,
    message,
    { status, details: { reason, ...details } },
  );
const notFound = (what: string) => new AppException(ERROR_CODES.NOT_FOUND, `${what} not found`);
const forbidden = (reason: PermitErrorReason, message: string) =>
  new AppException(ERROR_CODES.FORBIDDEN, message, { details: { reason } });
const stale = () => failure('stale_version', 'The permit changed since it was read');
const isolationNotAllowed = () =>
  failure('isolation_not_allowed', 'This lockout action is not possible at the permit status');
const idTaken = () => failure('id_taken', 'This identifier is already used');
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
/** Isolation points in the order they were listed (several may share an instant). */
const POINT_ORDER: { createdAt?: 'asc'; id?: 'asc' }[] = [{ createdAt: 'asc' }, { id: 'asc' }];
const INCLUDE = {
  site: SITE,
  type: { select: { id: true, code: true, title: true } },
  typeVersion: { select: { id: true, number: true, definition: true } },
  creator: USER,
  approvals: {
    select: { id: true, stepId: true, approverId: true, approvedAt: true, approver: USER },
    orderBy: { approvedAt: 'asc' },
  },
  isolationPoints: {
    include: { applier: USER, verifier: USER, remover: USER },
    orderBy: POINT_ORDER,
  },
  zone: { select: { id: true, code: true, name: true } },
} as const;
/** Latest decisions first; several may share an instant (identifiers are time-ordered). */
const DECISION_ORDER: { decidedAt?: 'desc'; id?: 'desc' }[] = [
  { decidedAt: 'desc' },
  { id: 'desc' },
];
/** A pair of permits as decisions store it: identifiers in order. */
const pairOf = (a: string, b: string) =>
  a < b ? { firstPermitId: a, secondPermitId: b } : { firstPermitId: b, secondPermitId: a };

interface SiteRow {
  id: string;
  name: string;
  timeZone: string;
  companyId: string;
  archivedAt: Date | null;
  company: { name: string };
}

type PermitRow = NonNullable<Awaited<ReturnType<PermitsService['findVisible']>>>;
type StoredStatus = Exclude<PermitStatus, 'EXPIRED'>;

const toSite = (site: SiteRow): PermitSite => ({
  id: site.id,
  name: site.name,
  companyName: site.company.name,
  timeZone: site.timeZone,
});
const definitionOf = (value: unknown): PermitTypeDefinition =>
  permitTypeDefinitionSchema.parse(value);
const personRef = (person: PersonPlacement): PermitPersonRef => ({
  id: person.id,
  number: person.number,
  name: `${person.lastName} ${person.firstName}`.trim(),
});

/** Permits on the sites where the caller reads, manages or approves them. */
function visibleTo(actor: Actor): object {
  return {
    OR: [READ, MANAGE, APPROVE].map((permission) => ({
      site: { is: actor.scopeOf(permission).siteFilter() },
    })),
  };
}

/** The list filter of a status, `EXPIRED` and the expiring ones read against `now`. */
/** Permits a field device reads offline: in progress at the server's clock. */
const OFFLINE_PERMIT_STATUSES: readonly PermitStatus[] = ['APPROVED', 'ACTIVE', 'SUSPENDED'];

/** A permit as read offline: the fields that offer actions are left out. */
function forOffline({
  availableActions: _actions,
  canEdit: _edit,
  canAddIsolationPoint: _isolation,
  canDecideSimops: _simops,
  ...permit
}: PermitView): OfflinePermit {
  return permit;
}

function statusWhere(status: PermitStatus, now: Date): object {
  if (status === 'EXPIRED') {
    return { status: { in: [...PERMIT_EXPIRING_STATUSES] }, endsAt: { lte: now } };
  }
  if (PERMIT_EXPIRING_STATUSES.includes(status)) return { status, endsAt: { gt: now } };
  return { status };
}

interface DraftValues {
  location?: string;
  description?: string;
  startsAt?: Date | null;
  endsAt?: Date | null;
  responsiblePersonId?: string | null;
  workerIds?: string[];
  taskAnalysisId?: string | null;
  zoneId?: string | null;
}

interface ActivationChecks {
  conditions: PermitConditionCheck[];
  workers: Map<string, Eligibility>;
}

/**
 * Work permits (lot P3-06).
 *
 * A permit belongs to a site: whoever reads, manages or approves permits there sees it;
 * elsewhere it does not exist (404). `permit:manage` requests (draft, submission),
 * activates, suspends, resumes, extends and completes; the permission of the pending
 * approval step approves or rejects; `permit:approve` closes. The type, its versions and
 * the resolution site → tenant are this module's; people, qualifications and fitness,
 * task analyses and inspections are read through the public services of their modules.
 * `EXPIRED` is the status at the server's instant of a permit approved, active or
 * suspended past its end; it is never stored, and such a permit is only closed.
 */
@Injectable()
export class PermitsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly numbering: NumberingService,
    private readonly types: PermitTypesService,
    private readonly people: PeopleService,
    private readonly qualifications: QualificationsService,
    private readonly qualificationTypes: QualificationTypesService,
    private readonly analyses: TaskAnalysesService,
    private readonly inspections: InspectionsService,
    private readonly zones: PermitZonesService,
    private readonly contractors: ContractorsService,
  ) {}

  list(actor: Actor, query: PermitListQuery): Promise<Paginated<PermitSummary>> {
    return this.db.run(async (tx) => {
      const now = this.clock.now();
      const search = query.search?.trim();
      const where = {
        AND: [
          visibleTo(actor),
          ...(query.status ? [statusWhere(query.status, now)] : []),
          ...(query.siteId ? [{ siteId: query.siteId }] : []),
          ...(search
            ? [
                {
                  OR: [
                    { number: { contains: search, mode: 'insensitive' as const } },
                    { location: { contains: search, mode: 'insensitive' as const } },
                    { description: { contains: search, mode: 'insensitive' as const } },
                  ],
                },
              ]
            : []),
        ],
      };
      const [rows, total] = await Promise.all([
        tx.permit.findMany({
          where,
          include: INCLUDE,
          orderBy: [{ updatedAt: 'desc' }, { number: 'desc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        tx.permit.count({ where }),
      ]);
      return {
        items: rows.map((row) => this.summaryOf(row, now)),
        page: query.page,
        pageSize: query.pageSize,
        total,
      };
    });
  }

  /** Active sites where the caller requests permits. */
  sites(actor: Actor): Promise<PermitSite[]> {
    return this.db.run(async (tx) => {
      const rows = await tx.site.findMany({
        where: { AND: [{ archivedAt: null }, actor.scopeOf(MANAGE).siteFilter()] },
        select: SITE.select,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: SITE_LIMIT,
      });
      return rows.map(toSite);
    });
  }

  /** What a draft on a site may refer to: types offered, people, task analyses. */
  options(actor: Actor, siteId: string): Promise<PermitOptions> {
    return this.db.run(async (tx) => {
      const site = await this.requireManagedSite(tx, actor, siteId);
      const [types, people, analyses, zones] = await Promise.all([
        this.types.resolvedForSite(site.id),
        this.people.activeOnSite(site.id, PEOPLE_LIMIT),
        this.analyses.ofSiteForPermit(site.id),
        this.zones.activeOnSite(site.id),
      ]);
      return {
        types: types.map((type) => ({
          id: type.id,
          code: type.code,
          title: type.title,
          versionNumber: type.versionNumber,
        })),
        people: people.map(personRef),
        taskAnalyses: analyses.map(({ id, number, title, status }) => ({
          id,
          number,
          title,
          status,
        })),
        zones,
      };
    });
  }

  /**
   * Offline pack of a site (lot P5-03): permits approved, active or suspended at the
   * server's clock, with their isolation points, to read on the work site. No action is
   * offered offline: the action fields are left out. `null` without `permit:read` on the
   * site. At most `limit + 1` (the caller refuses beyond `limit`).
   */
  async inProgressForOffline(
    actor: Actor,
    site: SiteLocation,
    limit: number,
  ): Promise<OfflinePermit[] | null> {
    if (!actor.scopeOf(READ).coversSite(site)) return null;
    return this.db.run(async (tx) => {
      const now = this.clock.now();
      const rows = await tx.permit.findMany({
        where: {
          AND: [
            { siteId: site.id },
            { OR: OFFLINE_PERMIT_STATUSES.map((status) => statusWhere(status, now)) },
          ],
        },
        include: INCLUDE,
        orderBy: [{ startsAt: 'asc' }, { number: 'asc' }],
        take: limit + 1,
      });
      const permits: OfflinePermit[] = [];
      for (const row of rows) permits.push(forOffline(await this.toView(actor, row)));
      return permits;
    });
  }

  get(actor: Actor, id: string): Promise<PermitView> {
    return this.db.run(async (tx) => this.toView(actor, await this.requireVisible(tx, actor, id)));
  }

  history(actor: Actor, id: string): Promise<PermitHistoryEntry[]> {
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
          fromStatus: event.fromStatus,
          toStatus: event.toStatus,
          reason: event.reason,
          stepNumber: typeof metadata.stepNumber === 'number' ? metadata.stepNumber : null,
          equipment: typeof metadata.equipment === 'string' ? metadata.equipment : null,
          otherNumber: typeof metadata.otherNumber === 'string' ? metadata.otherNumber : null,
        };
      });
    });
  }

  create(actor: Actor, input: CreatePermitValues): Promise<PermitView> {
    return this.db.run(async (tx) => {
      if (input.id) {
        const existing = await tx.permit.findUnique({
          where: { id: input.id },
          select: { createdBy: true, siteId: true },
        });
        if (existing) {
          // A retried creation (lost answer) gives the same permit back to its requester.
          if (existing.createdBy !== actor.userId || existing.siteId !== input.siteId) {
            throw idTaken();
          }
          return this.toView(actor, await this.requireVisible(tx, actor, input.id));
        }
      }
      const site = await this.requireManagedSite(tx, actor, input.siteId);
      const types = await this.types.resolvedForSite(site.id);
      const type = types.find((item) => item.id === input.permitTypeId);
      if (!type) {
        throw failure('type_unavailable', 'This permit type is not offered on the site');
      }
      const values = await this.draftValues(site, input);
      const id = input.id ?? uuidv7();
      const number = await this.numbering.next(tx, 'permit', PERMIT_NUMBER_DEFAULTS);
      try {
        await tx.permit.create({
          data: {
            id,
            tenantId: actor.tenantId,
            number,
            siteId: site.id,
            typeId: type.id,
            location: values.location ?? '',
            description: values.description ?? '',
            startsAt: values.startsAt ?? null,
            endsAt: values.endsAt ?? null,
            responsiblePersonId: values.responsiblePersonId ?? null,
            workerIds: values.workerIds ?? [],
            taskAnalysisId: values.taskAnalysisId ?? null,
            zoneId: values.zoneId ?? null,
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        if (input.id && isUniqueViolation(error)) throw idTaken();
        throw error;
      }
      await this.audit.record(tx, {
        action: 'permit.created',
        resource: { type: RESOURCE, id },
        metadata: { number, siteId: site.id, typeCode: type.code },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  update(actor: Actor, id: string, input: UpdatePermitRequest): Promise<PermitView> {
    return this.db.run(async (tx) => {
      const row = await this.requireVisible(tx, actor, id);
      if (!this.holds(actor, row, MANAGE)) throw forbidden('outside_scope', 'Outside your scope');
      if (row.status !== 'DRAFT') {
        throw failure('not_editable', 'Only a draft permit is edited');
      }
      if (row.version !== input.version) throw stale();
      const values = await this.draftValues(row.site, input);
      const startsAt = values.startsAt === undefined ? row.startsAt : values.startsAt;
      const endsAt = values.endsAt === undefined ? row.endsAt : values.endsAt;
      if (startsAt && endsAt && startsAt.getTime() >= endsAt.getTime()) {
        throw failure('invalid_period', 'The end comes before the start', HttpStatus.BAD_REQUEST);
      }
      const { count } = await tx.permit.updateMany({
        where: { id, version: input.version, status: 'DRAFT' },
        data: { ...values, version: { increment: 1 } },
      });
      if (count === 0) throw stale();
      await this.audit.record(tx, {
        action: 'permit.updated',
        resource: { type: RESOURCE, id },
        metadata: { number: row.number, fields: Object.keys(values).join(',') },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  transition(actor: Actor, id: string, input: PermitTransitionRequest): Promise<PermitView> {
    return this.db.run(async (tx) => {
      const row = await this.requireVisible(tx, actor, id);
      const now = this.clock.now();
      const from = permitStatusAt(row.status as StoredStatus, row.endsAt, now);
      const definition = row.typeVersion ? definitionOf(row.typeVersion.definition) : null;
      const approvals = row.approvals as PermitApprovalFact[];
      const pending =
        from === 'SUBMITTED' && definition
          ? pendingApprovalStep(definition.approvals.steps, approvals)
          : null;
      if ((input.action === 'approve' || input.action === 'reject') && pending) {
        if (!this.holds(actor, row, pending.step.permission)) {
          throw new AppException(ERROR_CODES.FORBIDDEN, 'You do not approve this step', {
            details: { reason: 'transition_forbidden' },
          });
        }
      }
      const rule = PERMIT_WORKFLOW.authorize({
        from,
        action: input.action,
        reason: input.reason,
        context: { mayApprove: this.mayApprove(actor, row, definition, pending) },
        holds: (permission) => this.holds(actor, row, permission),
      });
      if (row.version !== input.version) throw stale();
      const step = { number: 0 };
      let data: Record<string, unknown> = {};
      let to: StoredStatus = rule.to as StoredStatus;
      const metadata: Record<string, string | number | boolean | null> = { number: row.number };
      switch (rule.action) {
        case 'submit': {
          const types = await this.types.resolvedForSite(row.siteId);
          const type = types.find((item) => item.id === row.typeId) ?? null;
          const zoneRequired = (await this.zones.activeOnSite(row.siteId)).length > 0;
          const blockers = permitBlockers(type?.definition ?? null, row, zoneRequired);
          if (!type || blockers.length > 0) {
            throw failure('blockers', 'The permit is not complete', HttpStatus.CONFLICT, {
              blockers: blockers.map((blocker) => blocker.kind),
            });
          }
          await this.assertReferences(row.site, row);
          metadata.typeVersion = type.versionNumber;
          data = { typeVersionId: type.versionId, submittedAt: now, submittedBy: actor.userId };
          break;
        }
        case 'approve': {
          if (!pending) throw stale();
          step.number = pending.index + 1;
          metadata.stepNumber = step.number;
          await tx.permitApproval.create({
            data: {
              id: uuidv7(),
              tenantId: actor.tenantId,
              permitId: id,
              stepId: pending.step.id,
              approverId: actor.userId,
              approvedAt: now,
            },
          });
          const remaining = pendingApprovalStep(definition?.approvals.steps ?? [], [
            ...approvals,
            { stepId: pending.step.id, approverId: actor.userId },
          ]);
          if (remaining) to = 'SUBMITTED';
          else data = { approvedAt: now };
          break;
        }
        case 'reject':
          data = { rejectedAt: now };
          break;
        case 'activate':
        case 'resume': {
          const inspectionId =
            rule.action === 'activate' ? (input.inspectionId ?? null) : row.inspectionId;
          const checks = await this.activationChecks(row, definition, now, inspectionId);
          const unmet = checks.conditions.filter((check) => !check.met);
          const first = unmet[0];
          if (first) {
            throw failure(
              PERMIT_ACTIVATION_REFUSALS[first.condition] as PermitErrorReason,
              'A condition of activation is not met',
              HttpStatus.CONFLICT,
              { unmet: unmet.map((check) => check.condition) },
            );
          }
          data =
            rule.action === 'activate'
              ? { activatedAt: now, activatedBy: actor.userId, inspectionId }
              : { resumedAt: now };
          break;
        }
        case 'suspend':
          data = { suspendedAt: now };
          break;
        case 'extend': {
          const newEnd = this.instant(input.endsAtLocal ?? '', row.site);
          if (
            !definition ||
            !row.endsAt ||
            !permitExtensionAllowed({
              definition,
              extensionCount: row.extensionCount,
              currentEnd: row.endsAt,
              newEnd,
              now,
            })
          ) {
            throw failure('extension_refused', 'This extension is not allowed by the type');
          }
          metadata.previousEnd = row.endsAt.toISOString();
          metadata.newEnd = newEnd.toISOString();
          data = { endsAt: newEnd, extensionCount: { increment: 1 }, extendedAt: now };
          break;
        }
        case 'complete':
          data = { completedAt: now };
          break;
        case 'close':
          if (!lockoutCleared(this.pointsOf(row))) {
            throw failure('isolation_not_removed', 'Isolation points are still applied');
          }
          metadata.expired = from === 'EXPIRED';
          data = { closedAt: now, closedBy: actor.userId };
          break;
      }
      const { count } = await tx.permit.updateMany({
        where: { id, version: input.version, status: row.status },
        data: { ...data, status: to, version: { increment: 1 } },
      });
      if (count === 0) throw stale();
      if (rule.action === 'approve' && to === 'SUBMITTED') {
        await this.audit.record(tx, {
          action: 'permit.approval_recorded',
          resource: { type: RESOURCE, id },
          metadata,
        });
      } else {
        await this.audit.record(
          tx,
          PERMIT_WORKFLOW.auditEntry(rule, { type: RESOURCE, id }, input.reason, metadata),
        );
      }
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  /** Lists an isolation point while the permit is prepared (`permit:manage`). */
  addIsolationPoint(
    actor: Actor,
    id: string,
    input: CreateIsolationPointRequest,
  ): Promise<PermitView> {
    return this.db.run(async (tx) => {
      const row = await this.requireVisible(tx, actor, id);
      if (input.id) {
        const existing = await tx.permitIsolationPoint.findUnique({
          where: { id: input.id },
          select: { permitId: true, createdBy: true },
        });
        if (existing) {
          // A retried addition (lost answer) gives the same permit back to its author.
          if (existing.permitId !== id || existing.createdBy !== actor.userId) throw idTaken();
          return this.toView(actor, row);
        }
      }
      if (!this.holds(actor, row, MANAGE)) throw forbidden('outside_scope', 'Outside your scope');
      const now = this.clock.now();
      if (!isolationAllowedOnPermit('edit', this.statusOf(row, now))) throw isolationNotAllowed();
      if (row.isolationPoints.length >= ISOLATION_POINTS_MAX) {
        throw failure('isolation_points_limit', 'The permit has its maximum of isolation points');
      }
      const pointId = input.id ?? uuidv7();
      try {
        await tx.permitIsolationPoint.create({
          data: {
            id: pointId,
            tenantId: actor.tenantId,
            permitId: id,
            equipment: input.equipment,
            energy: input.energy,
            method: input.method,
            lockNumber: input.lockNumber?.trim() ? input.lockNumber : null,
            createdAt: now,
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        if (input.id && isUniqueViolation(error)) throw idTaken();
        throw error;
      }
      await this.audit.record(tx, {
        action: 'permit.isolation_added',
        resource: { type: RESOURCE, id },
        metadata: { number: row.number, pointId, equipment: input.equipment, energy: input.energy },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  /** Changes a planned isolation point while the permit is prepared (`permit:manage`). */
  updateIsolationPoint(
    actor: Actor,
    id: string,
    pointId: string,
    input: UpdateIsolationPointRequest,
  ): Promise<PermitView> {
    return this.db.run(async (tx) => {
      const row = await this.requireVisible(tx, actor, id);
      const point = this.requirePoint(row, pointId);
      if (!this.holds(actor, row, MANAGE)) throw forbidden('outside_scope', 'Outside your scope');
      if (point.status !== 'PLANNED') {
        throw failure('not_editable', 'Only a planned isolation point is edited');
      }
      if (!isolationAllowedOnPermit('edit', this.statusOf(row, this.clock.now()))) {
        throw isolationNotAllowed();
      }
      if (point.version !== input.version) throw stale();
      const { count } = await tx.permitIsolationPoint.updateMany({
        where: { id: pointId, version: input.version, status: 'PLANNED' },
        data: {
          equipment: input.equipment,
          energy: input.energy,
          method: input.method,
          lockNumber: input.lockNumber?.trim() ? input.lockNumber : null,
          version: { increment: 1 },
        },
      });
      if (count === 0) throw stale();
      await this.audit.record(tx, {
        action: 'permit.isolation_updated',
        resource: { type: RESOURCE, id },
        metadata: { number: row.number, pointId, equipment: input.equipment, energy: input.energy },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  /**
   * Applies, verifies (someone other than who applied it), removes or cancels an isolation
   * point; recorded in the permit's history.
   */
  transitionIsolationPoint(
    actor: Actor,
    id: string,
    pointId: string,
    input: IsolationPointTransitionRequest,
  ): Promise<PermitView> {
    return this.db.run(async (tx) => {
      const row = await this.requireVisible(tx, actor, id);
      const point = this.requirePoint(row, pointId);
      const rule = ISOLATION_POINT_WORKFLOW.authorize({
        from: point.status as IsolationPointStatus,
        action: input.action,
        reason: input.reason,
        context: { notApplier: point.appliedBy !== actor.userId },
        holds: (permission) => this.holds(actor, row, permission),
      });
      const now = this.clock.now();
      if (!isolationAllowedOnPermit(rule.action, this.statusOf(row, now))) {
        throw isolationNotAllowed();
      }
      if (point.version !== input.version) throw stale();
      const data =
        rule.action === 'apply'
          ? { appliedAt: now, appliedBy: actor.userId }
          : rule.action === 'verify'
            ? { verifiedAt: now, verifiedBy: actor.userId }
            : rule.action === 'remove'
              ? { removedAt: now, removedBy: actor.userId }
              : { cancelledAt: now, cancelledBy: actor.userId };
      const { count } = await tx.permitIsolationPoint.updateMany({
        where: { id: pointId, version: input.version, status: point.status },
        data: { ...data, status: rule.to, version: { increment: 1 } },
      });
      if (count === 0) throw stale();
      await this.audit.record(
        tx,
        ISOLATION_POINT_WORKFLOW.auditEntry(rule, { type: RESOURCE, id }, input.reason, {
          number: row.number,
          pointId,
          equipment: point.equipment,
        }),
      );
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  /**
   * Decides about the overlap with another permit of the zone (`permit:simops`), with a
   * reason: the decision holds for the pair and is recorded in the history of both.
   */
  decideSimops(actor: Actor, id: string, input: SimopsDecisionRequest): Promise<PermitView> {
    return this.db.run(async (tx) => {
      const row = await this.requireVisible(tx, actor, id);
      if (!this.holds(actor, row, SIMOPS)) throw forbidden('outside_scope', 'Outside your scope');
      const now = this.clock.now();
      const status = this.statusOf(row, now);
      if (!SIMOPS_DECIDING_STATUSES.includes(status)) {
        throw failure('simops_not_allowed', 'No coactivity decision at the permit status');
      }
      const overlap = (await this.overlapsOf(tx, row, now)).find(
        (item) => item.permit.id === input.otherPermitId,
      );
      if (!overlap) {
        throw failure('not_overlapping', 'The other permit does not overlap this one');
      }
      await tx.permitSimopsDecision.create({
        data: {
          id: uuidv7(),
          tenantId: actor.tenantId,
          ...pairOf(id, overlap.permit.id),
          decision: input.decision,
          reason: input.reason,
          decidedBy: actor.userId,
          decidedAt: now,
        },
      });
      const action =
        input.decision === 'ACCEPTED' ? 'permit.simops_accepted' : 'permit.simops_refused';
      for (const [permit, other] of [
        [{ id, number: row.number, status }, overlap.permit],
        [overlap.permit, { id, number: row.number }],
      ] as const) {
        await this.audit.record(tx, {
          action,
          resource: { type: RESOURCE, id: permit.id },
          transition: { from: permit.status, to: permit.status, reason: input.reason },
          metadata: { number: permit.number, otherPermitId: other.id, otherNumber: other.number },
        });
      }
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  /**
   * The printed permit: what the caller may read of it at this instant, with its history;
   * the generation is audited in the same unit of work, laid out after it.
   */
  async pdf(
    actor: Actor,
    id: string,
    params: PdfParams,
  ): Promise<{ number: string; content: Uint8Array }> {
    const read = await this.db.run(async (tx) => {
      const view = await this.get(actor, id);
      const history = await this.history(actor, id);
      const authorship = await pdfAuthorship(tx, actor);
      await this.audit.record(tx, pdfAuditEntry('permit', id, params));
      return { view, history, authorship, now: this.clock.now() };
    });
    const record = permitPdf(read.view, read.history, pdfContext(params.locale), read);
    return { number: read.view.number, content: await renderRecordPdf(record) };
  }

  // ---------------------------------------------------------------- internals

  findVisible(tx: TenantTransaction, actor: Actor, id: string) {
    return tx.permit.findFirst({ where: { AND: [{ id }, visibleTo(actor)] }, include: INCLUDE });
  }

  private async requireVisible(tx: TenantTransaction, actor: Actor, id: string) {
    const row = await this.findVisible(tx, actor, id);
    if (!row) throw notFound('Permit');
    return row;
  }

  private async requireManagedSite(
    tx: TenantTransaction,
    actor: Actor,
    siteId: string,
  ): Promise<SiteRow> {
    const site = await tx.site.findFirst({
      where: { AND: [{ id: siteId }, actor.scopeOf(MANAGE).siteFilter()] },
      select: SITE.select,
    });
    if (!site) throw notFound('Site');
    if (site.archivedAt !== null) {
      throw failure('site_archived', 'No permit is requested on an archived site');
    }
    return site;
  }

  /**
   * Other permits of the zone whose period crosses this one at `now`, with the latest
   * decision about each pair. The zone belongs to the permit's site: whoever sees the
   * permit sees them.
   */
  private async overlapsOf(
    tx: TenantTransaction,
    row: PermitRow,
    now: Date,
  ): Promise<(SimopsOverlapView & { permit: { status: PermitStatus } })[]> {
    if (!row.zoneId || !row.startsAt || !row.endsAt) return [];
    const candidates = await tx.permit.findMany({
      where: {
        zoneId: row.zoneId,
        id: { not: row.id },
        status: { in: SIMOPS_CONCURRENT_STATUSES.filter((item) => item !== 'EXPIRED') },
        startsAt: { lt: row.endsAt },
        endsAt: { gt: row.startsAt },
      },
      select: {
        id: true,
        number: true,
        status: true,
        location: true,
        startsAt: true,
        endsAt: true,
        zoneId: true,
      },
      orderBy: [{ startsAt: 'asc' }, { number: 'asc' }],
    });
    const self = { ...row, status: this.statusOf(row, now) };
    const overlapping = candidates.flatMap((other) => {
      const facts = {
        ...other,
        status: permitStatusAt(other.status as StoredStatus, other.endsAt, now),
      };
      return other.startsAt && other.endsAt && permitsOverlap(self, facts, now)
        ? [{ ...facts, startsAt: other.startsAt, endsAt: other.endsAt }]
        : [];
    });
    if (overlapping.length === 0) return [];
    const decisions = await tx.permitSimopsDecision.findMany({
      where: { OR: overlapping.map((other) => pairOf(row.id, other.id)) },
      include: { decider: USER },
      orderBy: DECISION_ORDER,
    });
    return overlapping.map((other) => {
      const pair = pairOf(row.id, other.id);
      const latest = decisions.find(
        (item) =>
          item.firstPermitId === pair.firstPermitId && item.secondPermitId === pair.secondPermitId,
      );
      return {
        permit: {
          id: other.id,
          number: other.number,
          status: other.status,
          location: other.location,
          startsAt: other.startsAt.toISOString(),
          endsAt: other.endsAt.toISOString(),
        },
        decision: latest
          ? {
              decision: latest.decision as SimopsDecision,
              reason: latest.reason,
              decidedBy: latest.decider,
              decidedAt: latest.decidedAt.toISOString(),
            }
          : null,
      };
    });
  }

  private statusOf(row: PermitRow, now: Date): PermitStatus {
    return permitStatusAt(row.status as StoredStatus, row.endsAt, now);
  }

  private pointsOf(row: PermitRow): { status: IsolationPointStatus }[] {
    return row.isolationPoints.map((point) => ({ status: point.status as IsolationPointStatus }));
  }

  private requirePoint(row: PermitRow, pointId: string): PermitRow['isolationPoints'][number] {
    const point = row.isolationPoints.find((item) => item.id === pointId);
    if (!point) throw notFound('Isolation point');
    return point;
  }

  private holds(actor: Actor, row: PermitRow, permission: PermissionKey): boolean {
    return actor.scopeOf(permission).coversSite({ id: row.siteId, companyId: row.site.companyId });
  }

  private mayApprove(
    actor: Actor,
    row: PermitRow,
    definition: PermitTypeDefinition | null,
    pending: ReturnType<typeof pendingApprovalStep>,
  ): boolean {
    if (!definition || !pending || !this.holds(actor, row, pending.step.permission)) return false;
    return (
      approvalConflict({
        userId: actor.userId,
        requesterIds: [row.createdBy, ...(row.submittedBy ? [row.submittedBy] : [])],
        separationOfDuties: definition.approvals.separationOfDuties,
        pendingStepId: pending.step.id,
        approvals: row.approvals,
      }) === null
    );
  }

  /** A wall-clock time of the site, as an instant; refused when it does not exist there. */
  private instant(local: string, site: { timeZone: string }): Date {
    const instant = zonedLocalToUtc(local, site.timeZone);
    if (!instant) {
      throw failure(
        'nonexistent_local_time',
        'This time does not exist on the clocks of the site',
        HttpStatus.BAD_REQUEST,
      );
    }
    return instant;
  }

  /** The fields of a draft, converted and checked against the site. */
  private async draftValues(
    site: SiteRow,
    fields: Partial<Omit<CreatePermitValues, 'id' | 'siteId' | 'permitTypeId'>>,
  ): Promise<DraftValues> {
    const values: DraftValues = {};
    if (fields.location !== undefined) values.location = fields.location;
    if (fields.description !== undefined) values.description = fields.description;
    if (fields.startsAtLocal !== undefined) {
      values.startsAt =
        fields.startsAtLocal === null ? null : this.instant(fields.startsAtLocal, site);
    }
    if (fields.endsAtLocal !== undefined) {
      values.endsAt = fields.endsAtLocal === null ? null : this.instant(fields.endsAtLocal, site);
    }
    if (values.startsAt && values.endsAt && values.startsAt >= values.endsAt) {
      throw failure('invalid_period', 'The end comes before the start', HttpStatus.BAD_REQUEST);
    }
    if (fields.responsiblePersonId !== undefined) {
      values.responsiblePersonId = fields.responsiblePersonId;
    }
    if (fields.workerIds !== undefined) values.workerIds = fields.workerIds;
    if (fields.taskAnalysisId !== undefined) values.taskAnalysisId = fields.taskAnalysisId;
    if (fields.zoneId !== undefined) values.zoneId = fields.zoneId;
    await this.assertReferences(site, values);
    return values;
  }

  /** People active on the site; a task analysis of the site, not retired; an active zone. */
  private async assertReferences(
    site: { id: string },
    values: {
      responsiblePersonId?: string | null;
      workerIds?: readonly string[];
      taskAnalysisId?: string | null;
      zoneId?: string | null;
    },
  ): Promise<void> {
    if (values.zoneId) {
      const zones = await this.zones.activeOnSite(site.id);
      if (!zones.some((zone) => zone.id === values.zoneId)) {
        throw failure(
          'invalid_reference',
          'The zone is not an active zone of the site',
          HttpStatus.CONFLICT,
          {
            field: 'zoneId',
          },
        );
      }
    }
    const personIds = [
      ...(values.responsiblePersonId ? [values.responsiblePersonId] : []),
      ...(values.workerIds ?? []),
    ];
    const people = await this.people.placesOf(personIds);
    for (const personId of personIds) {
      const person = people.get(personId);
      if (!person || person.archived || person.site.id !== site.id) {
        throw failure(
          'invalid_reference',
          'A person is not active on the site',
          HttpStatus.CONFLICT,
          {
            field: personId === values.responsiblePersonId ? 'responsiblePersonId' : 'workerIds',
          },
        );
      }
    }
    if (values.taskAnalysisId) {
      const analysis = await this.analyses.forPermit(values.taskAnalysisId);
      if (!analysis || analysis.siteId !== site.id || analysis.status === 'RETIRED') {
        throw failure(
          'invalid_reference',
          'The task analysis is not usable on the site',
          HttpStatus.CONFLICT,
          {
            field: 'taskAnalysisId',
          },
        );
      }
    }
  }

  /** Every condition of the version, as it holds at `at`. */
  private async activationChecks(
    row: PermitRow,
    definition: PermitTypeDefinition | null,
    at: Date,
    inspectionId: string | null,
  ): Promise<ActivationChecks> {
    const zone = row.site.timeZone;
    const required = definition?.qualificationTypeIds ?? [];
    const workers = await this.qualifications.eligibilityOn(
      row.workerIds,
      required,
      todayIn(zone, at),
      zone,
    );
    const conditions: PermitConditionCheck[] = [];
    const check = (condition: PermitActivationCondition, met: boolean) =>
      conditions.push({ condition, met });
    check('not_started', row.startsAt !== null && at.getTime() >= row.startsAt.getTime());
    check(
      'workers_eligible',
      row.workerIds.length > 0 && row.workerIds.every((id) => workers.get(id)?.eligible === true),
    );
    if (definition?.contractorsClearedRequired) {
      // Performers employed by a contractor work for one cleared on the site's day (P3-12).
      const places = await this.people.placesOf(row.workerIds);
      const employers = [...places.values()].flatMap((person) =>
        person.contractorId ? [person.contractorId] : [],
      );
      const standing = await this.contractors.standingOn(employers, todayIn(zone, at));
      check(
        'contractors_cleared',
        employers.every((id) => standing.get(id)?.cleared === true),
      );
    }
    if (definition?.taskAnalysisRequired) {
      const analysis = row.taskAnalysisId
        ? await this.analyses.forPermit(row.taskAnalysisId)
        : null;
      check(
        'task_analysis_validated',
        analysis !== null && analysis.siteId === row.siteId && analysis.status === 'VALIDATED',
      );
    }
    if (definition?.checklistTemplateId) {
      const found = inspectionId
        ? await this.inspections.completedForPermit({
            siteId: row.siteId,
            templateId: definition.checklistTemplateId,
            id: inspectionId,
          })
        : [];
      check(
        'checklist_completed',
        found.some(
          (inspection) =>
            row.approvedAt !== null && inspection.completedAt.getTime() >= row.approvedAt.getTime(),
        ),
      );
    }
    if (definition?.lockoutRequired) check('lockout_verified', lockoutVerified(this.pointsOf(row)));
    if (row.zoneId) {
      const overlaps = await this.db.run((tx) => this.overlapsOf(tx, row, at));
      check(
        'simops_accepted',
        simopsAccepted(
          overlaps.map((overlap) => ({ decision: overlap.decision?.decision ?? null })),
        ),
      );
    }
    return { conditions, workers };
  }

  private summaryOf(row: PermitRow, now: Date): PermitSummary {
    return {
      id: row.id,
      number: row.number,
      site: toSite(row.site),
      type: {
        id: row.type.id,
        code: row.type.code,
        title: row.type.title as LocalizedLabels,
        versionId: row.typeVersion?.id ?? null,
        versionNumber: row.typeVersion?.number ?? null,
      },
      location: row.location,
      status: permitStatusAt(row.status as StoredStatus, row.endsAt, now),
      startsAt: row.startsAt?.toISOString() ?? null,
      endsAt: row.endsAt?.toISOString() ?? null,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async toView(actor: Actor, row: PermitRow): Promise<PermitView> {
    const now = this.clock.now();
    const summary = this.summaryOf(row, now);
    const status = summary.status;
    const holds = (permission: PermissionKey) => this.holds(actor, row, permission);
    let definition: PermitTypeDefinition | null = null;
    if (row.typeVersion) {
      definition = definitionOf(row.typeVersion.definition);
    } else {
      // A draft follows the version published now, if the type is still offered.
      const offered = (await this.types.resolvedForSite(row.siteId)).find(
        (type) => type.id === row.typeId,
      );
      if (offered) {
        definition = offered.definition;
        summary.type.versionId = offered.versionId;
        summary.type.versionNumber = offered.versionNumber;
      }
    }
    const personIds = [
      ...(row.responsiblePersonId ? [row.responsiblePersonId] : []),
      ...row.workerIds,
    ];
    const live = !['COMPLETED', 'CLOSED', 'REJECTED', 'EXPIRED'].includes(status);
    const [people, analysis, inspectionNumber, required, overlaps, zoneRequired] =
      await Promise.all([
        this.people.placesOf(personIds),
        row.taskAnalysisId ? this.analyses.forPermit(row.taskAnalysisId) : Promise.resolve(null),
        row.inspectionId ? this.inspections.numberOf(row.inspectionId) : Promise.resolve(null),
        this.qualificationTypes.describe(definition?.qualificationTypeIds ?? []),
        live ? this.db.run((tx) => this.overlapsOf(tx, row, now)) : Promise.resolve([]),
        status === 'DRAFT'
          ? this.zones.activeOnSite(row.siteId).then((zones) => zones.length > 0)
          : Promise.resolve(false),
      ]);
    const activating = status === 'APPROVED' || status === 'SUSPENDED';
    let activation: PermitView['activation'] = null;
    let workerChecks = new Map<string, Eligibility>();
    if (activating) {
      const inspectionId = status === 'SUSPENDED' ? row.inspectionId : null;
      const checks = await this.activationChecks(row, definition, now, inspectionId);
      workerChecks = checks.workers;
      const inspections =
        status === 'APPROVED' && definition?.checklistTemplateId && row.approvedAt
          ? (
              await this.inspections.completedForPermit({
                siteId: row.siteId,
                templateId: definition.checklistTemplateId,
              })
            ).filter((item) => row.approvedAt && item.completedAt >= row.approvedAt)
          : [];
      activation = {
        // On activation the inspection is chosen with the action: its condition is shown
        // as met once one is offered.
        conditions: checks.conditions.map((check) =>
          check.condition === 'checklist_completed' && status === 'APPROVED'
            ? { ...check, met: inspections.length > 0 }
            : check,
        ),
        inspections: inspections.map((item) => ({
          id: item.id,
          number: item.number,
          completedAt: item.completedAt.toISOString(),
        })),
      };
    }
    const workerCheck = (id: string): PermitWorkerCheck | null => {
      const eligibility = workerChecks.get(id);
      return eligibility
        ? { personId: id, fit: eligibility.fit, missingTypeIds: eligibility.missingTypeIds }
        : null;
    };
    const unknownPerson = (id: string): PermitPersonRef => ({ id, number: '', name: '' });
    const pending =
      status === 'SUBMITTED' && definition
        ? pendingApprovalStep(definition.approvals.steps, row.approvals)
        : null;
    const blockers = status === 'DRAFT' ? permitBlockers(definition, row, zoneRequired) : [];
    const steps = definition?.approvals.steps ?? [];
    const actions = PERMIT_WORKFLOW.available(
      status,
      { mayApprove: this.mayApprove(actor, row, definition, pending) },
      holds,
    ).filter((action) => {
      if (action === 'submit') return blockers.length === 0;
      if (action === 'close') return lockoutCleared(this.pointsOf(row));
      if (action === 'extend') {
        return definition !== null && row.extensionCount < definition.extensions.maxCount;
      }
      return true;
    });
    return {
      ...summary,
      description: row.description,
      startsAtLocal: row.startsAt ? utcToZonedLocal(row.startsAt, row.site.timeZone) : null,
      endsAtLocal: row.endsAt ? utcToZonedLocal(row.endsAt, row.site.timeZone) : null,
      responsible: row.responsiblePersonId
        ? (() => {
            const person = people.get(row.responsiblePersonId);
            return person ? personRef(person) : unknownPerson(row.responsiblePersonId);
          })()
        : null,
      workers: row.workerIds.map((workerId) => {
        const person = people.get(workerId);
        return {
          ...(person ? personRef(person) : unknownPerson(workerId)),
          check: workerCheck(workerId),
        };
      }),
      taskAnalysis: analysis
        ? {
            id: analysis.id,
            number: analysis.number,
            title: analysis.title,
            status: analysis.status,
          }
        : null,
      inspection:
        row.inspectionId && inspectionNumber
          ? { id: row.inspectionId, number: inspectionNumber }
          : null,
      definition,
      requiredQualifications: (definition?.qualificationTypeIds ?? []).flatMap((typeId) => {
        const type = required.get(typeId);
        return type ? [{ id: type.id, code: type.code, labels: type.labels }] : [];
      }),
      steps: steps.map((item, index) => ({
        id: item.id,
        number: index + 1,
        permission: item.permission,
        count: item.count,
        given: row.approvals.filter((approval) => approval.stepId === item.id).length,
      })),
      approvals: row.approvals.map((approval) => ({
        id: approval.id,
        stepId: approval.stepId,
        stepNumber: steps.findIndex((item) => item.id === approval.stepId) + 1,
        approver: approval.approver,
        approvedAt: approval.approvedAt.toISOString(),
      })),
      blockers,
      activation,
      isolationPoints: row.isolationPoints.map((point, index): IsolationPointView => ({
        id: point.id,
        position: index + 1,
        equipment: point.equipment,
        energy: point.energy as IsolationPointView['energy'],
        method: point.method,
        lockNumber: point.lockNumber,
        status: point.status as IsolationPointStatus,
        appliedAt: point.appliedAt?.toISOString() ?? null,
        appliedBy: point.applier,
        verifiedAt: point.verifiedAt?.toISOString() ?? null,
        verifiedBy: point.verifier,
        removedAt: point.removedAt?.toISOString() ?? null,
        removedBy: point.remover,
        cancelledAt: point.cancelledAt?.toISOString() ?? null,
        version: point.version,
        availableActions: ISOLATION_POINT_WORKFLOW.available(
          point.status as IsolationPointStatus,
          { notApplier: point.appliedBy !== actor.userId },
          holds,
        ).filter((action: IsolationPointAction) => isolationAllowedOnPermit(action, status)),
        canEdit:
          point.status === 'PLANNED' && holds(MANAGE) && isolationAllowedOnPermit('edit', status),
      })),
      canAddIsolationPoint:
        holds(MANAGE) &&
        isolationAllowedOnPermit('edit', status) &&
        row.isolationPoints.length < ISOLATION_POINTS_MAX,
      zone: row.zone,
      overlaps: overlaps.map(({ permit, decision }) => ({ permit, decision })),
      canDecideSimops:
        overlaps.length > 0 && holds(SIMOPS) && SIMOPS_DECIDING_STATUSES.includes(status),
      extensionCount: row.extensionCount,
      createdAt: row.createdAt.toISOString(),
      createdBy: row.creator,
      submittedAt: row.submittedAt?.toISOString() ?? null,
      approvedAt: row.approvedAt?.toISOString() ?? null,
      activatedAt: row.activatedAt?.toISOString() ?? null,
      completedAt: row.completedAt?.toISOString() ?? null,
      closedAt: row.closedAt?.toISOString() ?? null,
      version: row.version,
      availableActions: actions,
      canEdit: status === 'DRAFT' && holds(MANAGE),
    };
  }
}
