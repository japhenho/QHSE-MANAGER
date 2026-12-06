import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type AddTrainingParticipantRequest,
  type CreateTrainingSessionRequest,
  ERROR_CODES,
  type LocalizedLabels,
  type Paginated,
  type PdfParams,
  type PermissionKey,
  PERMISSIONS,
  type RecordTrainingParticipantRequest,
  type RemoveTrainingParticipantRequest,
  qualificationEnd,
  todayIn,
  TRAINING_PARTICIPANTS_LIMIT,
  TRAINING_SESSION_NUMBER_DEFAULTS,
  type TrainingAttendance,
  type TrainingCandidate,
  type TrainingParticipantView,
  trainingPassed,
  type TrainingResult,
  type TrainingSessionListQuery,
  type TrainingSessionOptions,
  type TrainingSessionStatus,
  type TrainingSessionSummary,
  type TrainingSessionTransitionRequest,
  type TrainingSessionView,
  type TrainingSite,
  trainingSessionBlockers,
  type UpdateTrainingSessionRequest,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { NumberingService } from '../numbering/numbering.service.js';
import { type PersonPlacement, PeopleService } from '../people/people.service.js';
import { pdfAuditEntry, pdfAuthorship, pdfContext } from '../pdf/pdf.js';
import { renderRecordPdf } from '../pdf/record-pdf.js';
import { QualificationsService, fromDay, toDay } from '../qualifications/qualifications.service.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import { trainingAttestationPdf } from './training-attestation-pdf.js';
import { trainingConflict, TrainingCoursesService } from './training-courses.service.js';
import { TRAINING_SESSION_WORKFLOW } from './training-session.workflow.js';

const READ = PERMISSIONS.TRAINING_READ;
const MANAGE = PERMISSIONS.TRAINING_MANAGE;
const RESOURCE = 'training_session';
const UNIQUE_VIOLATION = 'P2002';
/** Sites offered to plan a session, at most. */
const SITE_LIMIT = 500;
/** People offered to register, at most. */
const CANDIDATE_LIMIT = 500;

const notFound = (what: string) => new AppException(ERROR_CODES.NOT_FOUND, `${what} not found`);
const outsideScope = () =>
  new AppException(ERROR_CODES.FORBIDDEN, 'This action is outside the scope of your role', {
    details: { reason: 'outside_scope' },
  });
const idTaken = () => trainingConflict('id_taken', 'This identifier is already used');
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
const PARTICIPANTS = {
  where: { removedAt: null },
  orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] as { createdAt?: 'asc'; id?: 'asc' }[],
} as const;
const INCLUDE = {
  course: true,
  site: SITE,
  creator: USER,
  validator: USER,
  canceller: USER,
  participants: PARTICIPANTS,
};
const SUMMARY_INCLUDE = {
  course: { select: { id: true, code: true, labels: true } },
  site: SITE,
  _count: { select: { participants: { where: { removedAt: null } } } },
} as const;

interface SiteRow {
  id: string;
  name: string;
  timeZone: string;
  companyId: string;
  archivedAt: Date | null;
  company: { name: string };
}

interface ParticipantRow {
  id: string;
  personId: string;
  attendance: string | null;
  result: string | null;
  qualificationId: string | null;
  version: number;
}

type SessionRow = NonNullable<Awaited<ReturnType<TrainingSessionsService['findVisible']>>>;

const toSite = (site: SiteRow): TrainingSite => ({
  id: site.id,
  name: site.name,
  companyName: site.company.name,
  timeZone: site.timeZone,
});
const locationOf = (row: { site: { id: string; companyId: string } }) => ({
  id: row.site.id,
  companyId: row.site.companyId,
});

/**
 * Sessions on the sites where the caller reads trainings: managing or validating a
 * session also needs to see it.
 */
function sessionsVisibleTo(actor: Actor): object {
  return { site: { is: actor.scopeOf(READ).siteFilter() } };
}

/**
 * Training sessions (lot P3-03).
 *
 * A session belongs to a site: whoever holds `training:read` there sees it; elsewhere it
 * does not exist (404). Seen, a holder of `training:manage` on the site (else `403`
 * `outside_scope`) plans it, registers people of the site, records attendance and results, and
 * cancels it with a reason, while it is planned. A holder of `training:validate`
 * * validates it once it is over and complete: in the same unit of work, every participant present and
 * passed receives the qualification the course delivers (through `QualificationsService`,
 * obtained on the session's last day, referencing the session); the others receive
 * nothing. Validated or cancelled, a session changes no more (database trigger).
 *
 * People are read through `PeopleService`, qualification types through the course
 * catalogue, never their tables.
 */
@Injectable()
export class TrainingSessionsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly numbering: NumberingService,
    private readonly people: PeopleService,
    private readonly courses: TrainingCoursesService,
    private readonly qualifications: QualificationsService,
  ) {}

  list(actor: Actor, query: TrainingSessionListQuery): Promise<Paginated<TrainingSessionSummary>> {
    return this.db.run(async (tx) => {
      const where = {
        AND: [
          sessionsVisibleTo(actor),
          ...(query.status ? [{ status: query.status }] : []),
          ...(query.siteId ? [{ siteId: query.siteId }] : []),
          ...(query.courseId ? [{ courseId: query.courseId }] : []),
        ],
      };
      const [rows, total] = await Promise.all([
        tx.trainingSession.findMany({
          where,
          include: SUMMARY_INCLUDE,
          orderBy: [{ startsOn: 'desc' }, { number: 'desc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        tx.trainingSession.count({ where }),
      ]);
      return {
        items: rows.map((row) => ({
          ...this.summaryOf(row),
          participantCount: row._count.participants,
        })),
        page: query.page,
        pageSize: query.pageSize,
        total,
      };
    });
  }

  /** Active sites where the caller plans sessions, and the active courses. */
  options(actor: Actor): Promise<TrainingSessionOptions> {
    return this.db.run(async (tx) => {
      const sites = await tx.site.findMany({
        where: { AND: [{ archivedAt: null }, actor.scopeOf(MANAGE).siteFilter()] },
        select: SITE.select,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: SITE_LIMIT,
      });
      return {
        sites: sites.map(toSite),
        courses: sites.length === 0 ? [] : await this.courses.active(),
      };
    });
  }

  get(actor: Actor, id: string): Promise<TrainingSessionView> {
    return this.db.run(async (tx) => this.toView(actor, await this.requireVisible(tx, actor, id)));
  }

  create(actor: Actor, input: CreateTrainingSessionRequest): Promise<TrainingSessionView> {
    return this.db.run(async (tx) => {
      if (input.id) {
        const existing = await tx.trainingSession.findUnique({
          where: { id: input.id },
          select: { createdBy: true, courseId: true, siteId: true },
        });
        if (existing) {
          // A retried creation (lost answer) gives the same session back to its author.
          if (
            existing.createdBy !== actor.userId ||
            existing.courseId !== input.courseId ||
            existing.siteId !== input.siteId
          ) {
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
        throw trainingConflict('site_archived', 'No session is planned on an archived site');
      }
      const course = await tx.trainingCourse.findUnique({ where: { id: input.courseId } });
      if (!course) throw notFound('Training course');
      if (course.archivedAt !== null) {
        throw trainingConflict('course_archived', 'This course is archived');
      }
      const id = input.id ?? uuidv7();
      const number = await this.numbering.next(
        tx,
        'training_session',
        TRAINING_SESSION_NUMBER_DEFAULTS,
      );
      try {
        await tx.trainingSession.create({
          data: {
            id,
            tenantId: actor.tenantId,
            number,
            courseId: course.id,
            siteId: site.id,
            startsOn: fromDay(input.startsOn),
            endsOn: fromDay(input.endsOn),
            trainer: input.trainer,
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        if (input.id && isUniqueViolation(error)) throw idTaken();
        throw error;
      }
      await this.audit.record(tx, {
        action: 'training_session.created',
        resource: { type: RESOURCE, id },
        metadata: {
          number,
          courseCode: course.code,
          siteId: site.id,
          startsOn: input.startsOn,
          endsOn: input.endsOn,
        },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  update(
    actor: Actor,
    id: string,
    input: UpdateTrainingSessionRequest,
  ): Promise<TrainingSessionView> {
    return this.db.run(async (tx) => {
      const row = await this.requireEditable(tx, actor, id);
      if (row.version !== input.version) throw this.stale();
      const startsOn = input.startsOn ?? toDay(row.startsOn);
      const endsOn = input.endsOn ?? toDay(row.endsOn);
      if (endsOn < startsOn) {
        throw new AppException(ERROR_CODES.VALIDATION_FAILED, 'The session ends before it starts', {
          status: HttpStatus.BAD_REQUEST,
          details: { reason: 'invalid_period' },
        });
      }
      const changes: { startsOn?: Date; endsOn?: Date; trainer?: string } = {};
      if (startsOn !== toDay(row.startsOn)) changes.startsOn = fromDay(startsOn);
      if (endsOn !== toDay(row.endsOn)) changes.endsOn = fromDay(endsOn);
      if (input.trainer !== undefined && input.trainer !== row.trainer) {
        changes.trainer = input.trainer;
      }
      if (Object.keys(changes).length === 0) return this.toView(actor, row);
      const { count } = await tx.trainingSession.updateMany({
        where: { id, version: input.version, status: 'PLANNED' },
        data: { ...changes, version: { increment: 1 } },
      });
      if (count === 0) throw this.stale();
      await this.audit.record(tx, {
        action: 'training_session.updated',
        resource: { type: RESOURCE, id },
        metadata: {
          number: row.number,
          fields: Object.keys(changes).join(','),
          startsOn,
          endsOn,
        },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  transition(
    actor: Actor,
    id: string,
    input: TrainingSessionTransitionRequest,
  ): Promise<TrainingSessionView> {
    return this.db.run(async (tx) => {
      const row = await this.requireVisible(tx, actor, id);
      const rule = TRAINING_SESSION_WORKFLOW.authorize({
        from: row.status as TrainingSessionStatus,
        action: input.action,
        reason: input.reason,
        context: {},
        holds: (permission) => this.holds(actor, row, permission),
      });
      if (row.version !== input.version) throw this.stale();
      const now = this.clock.now();
      let delivered = 0;
      if (rule.action === 'validate') {
        const plan = await this.deliveryPlan(row);
        const { count } = await tx.trainingSession.updateMany({
          where: { id, version: input.version, status: rule.from },
          data: {
            status: rule.to,
            validatedAt: now,
            validatedBy: actor.userId,
            version: { increment: 1 },
          },
        });
        if (count === 0) throw this.stale();
        for (const { participant, person } of plan.passed) {
          if (!plan.type) break;
          const obtainedOn = toDay(row.endsOn);
          const qualificationId = await this.qualifications.deliver(actor, {
            personId: person.id,
            personNumber: person.number,
            typeId: plan.type.id,
            typeCode: plan.type.code,
            obtainedOn,
            expiresOn: qualificationEnd(
              obtainedOn,
              undefined,
              row.course.validityMonths ?? plan.type.defaultValidityMonths,
            ),
            trainingSessionId: id,
            sessionNumber: row.number,
          });
          await tx.trainingParticipant.update({
            where: { id: participant.id },
            data: { qualificationId, version: { increment: 1 } },
          });
          delivered += 1;
        }
      } else {
        const { count } = await tx.trainingSession.updateMany({
          where: { id, version: input.version, status: rule.from },
          data: {
            status: rule.to,
            cancelledAt: now,
            cancelledBy: actor.userId,
            cancellationReason: input.reason?.trim() ?? null,
            version: { increment: 1 },
          },
        });
        if (count === 0) throw this.stale();
      }
      await this.audit.record(
        tx,
        TRAINING_SESSION_WORKFLOW.auditEntry(rule, { type: RESOURCE, id }, input.reason, {
          number: row.number,
          courseCode: row.course.code,
          participants: row.participants.length,
          ...(rule.action === 'validate' ? { delivered } : {}),
        }),
      );
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  addParticipant(
    actor: Actor,
    id: string,
    input: AddTrainingParticipantRequest,
  ): Promise<TrainingSessionView> {
    return this.db.run(async (tx) => {
      if (input.id) {
        const existing = await tx.trainingParticipant.findUnique({ where: { id: input.id } });
        if (existing) {
          // A retried registration gives the session back to its author.
          if (
            existing.createdBy !== actor.userId ||
            existing.sessionId !== id ||
            existing.personId !== input.personId
          ) {
            throw idTaken();
          }
          return this.toView(actor, await this.requireVisible(tx, actor, id));
        }
      }
      const row = await this.requireEditable(tx, actor, id);
      const person = await this.personOfSite(row, input.personId);
      if (person.archived) {
        throw trainingConflict('person_archived', 'An archived person is not registered');
      }
      const existing = await tx.trainingParticipant.findUnique({
        where: { sessionId_personId: { sessionId: id, personId: person.id } },
      });
      if (existing && existing.removedAt === null) {
        throw trainingConflict('participant_taken', 'This person is already registered');
      }
      if (row.participants.length >= TRAINING_PARTICIPANTS_LIMIT) {
        throw trainingConflict('participants_full', 'This session has as many people as it takes');
      }
      let participantId: string;
      if (existing) {
        // Registered again after a removal: the same row, cleared.
        participantId = existing.id;
        await tx.trainingParticipant.update({
          where: { id: existing.id },
          data: {
            removedAt: null,
            removedBy: null,
            attendance: null,
            result: null,
            version: { increment: 1 },
          },
        });
      } else {
        participantId = input.id ?? uuidv7();
        try {
          await tx.trainingParticipant.create({
            data: {
              id: participantId,
              tenantId: actor.tenantId,
              sessionId: id,
              personId: person.id,
              createdBy: actor.userId,
            },
          });
        } catch (error) {
          if (isUniqueViolation(error)) {
            throw input.id
              ? idTaken()
              : trainingConflict('participant_taken', 'This person is already registered');
          }
          throw error;
        }
      }
      await this.audit.record(tx, {
        action: 'training_session.participant_added',
        resource: { type: RESOURCE, id },
        metadata: {
          number: row.number,
          participantId,
          personId: person.id,
          personNumber: person.number,
        },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  recordParticipant(
    actor: Actor,
    id: string,
    participantId: string,
    input: RecordTrainingParticipantRequest,
  ): Promise<TrainingSessionView> {
    return this.db.run(async (tx) => {
      const row = await this.requireEditable(tx, actor, id);
      const participant = this.requireParticipant(row, participantId);
      if (participant.version !== input.version) throw this.staleParticipant();
      if (participant.attendance !== input.attendance || participant.result !== input.result) {
        const { count } = await tx.trainingParticipant.updateMany({
          where: { id: participantId, version: input.version, removedAt: null },
          data: {
            attendance: input.attendance,
            result: input.result,
            version: { increment: 1 },
          },
        });
        if (count === 0) throw this.staleParticipant();
        const person = await this.people.placeOf(participant.personId);
        await this.audit.record(tx, {
          action: 'training_session.participant_recorded',
          resource: { type: RESOURCE, id },
          metadata: {
            number: row.number,
            participantId,
            personNumber: person.number,
            attendance: input.attendance,
            result: input.result,
          },
        });
      }
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  removeParticipant(
    actor: Actor,
    id: string,
    participantId: string,
    input: RemoveTrainingParticipantRequest,
  ): Promise<TrainingSessionView> {
    return this.db.run(async (tx) => {
      const row = await this.requireEditable(tx, actor, id);
      const participant = this.requireParticipant(row, participantId);
      if (participant.version !== input.version) throw this.staleParticipant();
      const { count } = await tx.trainingParticipant.updateMany({
        where: { id: participantId, version: input.version, removedAt: null },
        data: { removedAt: this.clock.now(), removedBy: actor.userId, version: { increment: 1 } },
      });
      if (count === 0) throw this.staleParticipant();
      const person = await this.people.placeOf(participant.personId);
      await this.audit.record(tx, {
        action: 'training_session.participant_removed',
        resource: { type: RESOURCE, id },
        metadata: { number: row.number, participantId, personNumber: person.number },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  /** The attestation of a participant who passed a validated session. Traced. */
  async attestation(
    actor: Actor,
    id: string,
    participantId: string,
    params: PdfParams,
  ): Promise<{ number: string; content: Uint8Array }> {
    const read = await this.db.run(async (tx) => {
      const row = await this.requireVisible(tx, actor, id);
      const participant = this.requireParticipant(row, participantId);
      if (row.status !== 'VALIDATED' || !this.passed(participant)) {
        throw trainingConflict(
          'not_attested',
          'An attestation is issued to who passed a validated session',
        );
      }
      const view = await this.toView(actor, row);
      const person = await this.people.placeOf(participant.personId);
      const qualification = participant.qualificationId
        ? await this.qualifications.delivered(participant.qualificationId)
        : null;
      const authorship = await pdfAuthorship(tx, actor);
      await this.audit.record(tx, {
        ...pdfAuditEntry('trainingAttestation', id, params),
        action: 'training_session.attestation_generated',
        metadata: {
          locale: params.locale,
          participantId,
          personNumber: person.number,
        },
      });
      return { view, person, qualification, authorship, now: this.clock.now() };
    });
    const record = trainingAttestationPdf(
      read.view,
      read.person,
      read.qualification,
      pdfContext(params.locale),
      { now: read.now, authorship: read.authorship },
    );
    return {
      number: `${read.view.number}-${read.person.number}`,
      content: await renderRecordPdf(record),
    };
  }

  // ---------------------------------------------------------------- helpers

  /**
   * What the validation delivers, once the data allows it: the session over and
   * complete, the people who passed still active, the course's type still active.
   */
  private async deliveryPlan(row: SessionRow): Promise<{
    type: { id: string; code: string; defaultValidityMonths: number | null } | null;
    passed: { participant: ParticipantRow; person: PersonPlacement }[];
  }> {
    const blockers = trainingSessionBlockers({
      endsOn: toDay(row.endsOn),
      today: this.today(row),
      participants: row.participants.map((participant) => ({
        attendance: participant.attendance as TrainingAttendance | null,
        result: participant.result as TrainingResult | null,
      })),
    });
    const [first] = blockers;
    if (first) throw trainingConflict(first, `The session cannot be validated yet: ${first}`);
    const [course] = await this.courses.views([row.course]);
    const type = course?.qualificationType ?? null;
    if (type?.archived) {
      throw trainingConflict('type_archived', 'The qualification the course delivers is archived');
    }
    const passing = row.participants.filter((participant) => this.passed(participant));
    const people = await this.people.placesOf(passing.map((participant) => participant.personId));
    const passed = passing.map((participant) => {
      const person = people.get(participant.personId);
      if (!person) throw notFound('Person');
      return { participant, person };
    });
    if (type && passed.some(({ person }) => person.archived)) {
      throw trainingConflict(
        'participant_archived',
        'A person who passed was archived: remove them first',
      );
    }
    return { type, passed };
  }

  private passed(participant: ParticipantRow): boolean {
    return trainingPassed({
      attendance: participant.attendance as TrainingAttendance | null,
      result: participant.result as TrainingResult | null,
    });
  }

  /** A person of the session's site; anyone else is unknown here. */
  private async personOfSite(row: SessionRow, personId: string): Promise<PersonPlacement> {
    const person = await this.people.placeOf(personId);
    if (person.site.id !== row.siteId) throw notFound('Person');
    return person;
  }

  findVisible(tx: TenantTransaction, actor: Actor, id: string) {
    return tx.trainingSession.findFirst({
      where: { AND: [{ id }, sessionsVisibleTo(actor)] },
      include: INCLUDE,
    });
  }

  private async requireVisible(
    tx: TenantTransaction,
    actor: Actor,
    id: string,
  ): Promise<SessionRow> {
    const row = await this.findVisible(tx, actor, id);
    if (!row) throw notFound('Training session');
    return row;
  }

  /** Seen and managed, and still planned: dates, trainer and participants change. */
  private async requireEditable(
    tx: TenantTransaction,
    actor: Actor,
    id: string,
  ): Promise<SessionRow> {
    const row = await this.requireVisible(tx, actor, id);
    if (!this.holds(actor, row, MANAGE)) throw outsideScope();
    if (row.status !== 'PLANNED') {
      throw trainingConflict('not_editable', 'A validated or cancelled session changes no more');
    }
    return row;
  }

  private requireParticipant(row: SessionRow, participantId: string): ParticipantRow {
    const participant = row.participants.find((candidate) => candidate.id === participantId);
    if (!participant) throw notFound('Participant');
    return participant;
  }

  private holds(actor: Actor, row: SessionRow, permission: PermissionKey): boolean {
    return actor.scopeOf(permission).coversSite(locationOf(row));
  }

  private today(row: { site: { timeZone: string } }): string {
    return todayIn(row.site.timeZone, this.clock.now());
  }

  private stale(): AppException {
    return trainingConflict('stale_version', 'The session changed since it was read');
  }

  private staleParticipant(): AppException {
    return trainingConflict('stale_version', 'The participant changed since it was read');
  }

  private summaryOf(row: {
    id: string;
    number: string;
    course: { id: string; code: string; labels: unknown };
    site: SiteRow;
    startsOn: Date;
    endsOn: Date;
    trainer: string;
    status: string;
  }): Omit<TrainingSessionSummary, 'participantCount'> {
    return {
      id: row.id,
      number: row.number,
      course: {
        id: row.course.id,
        code: row.course.code,
        labels: row.course.labels as Partial<LocalizedLabels>,
      },
      site: toSite(row.site),
      startsOn: toDay(row.startsOn),
      endsOn: toDay(row.endsOn),
      trainer: row.trainer,
      status: row.status as TrainingSessionStatus,
    };
  }

  private async toView(actor: Actor, row: SessionRow): Promise<TrainingSessionView> {
    const status = row.status as TrainingSessionStatus;
    const holds = (permission: PermissionKey) => this.holds(actor, row, permission);
    const canEdit = status === 'PLANNED' && holds(MANAGE);
    const today = this.today(row);
    const [[course], people, onSite] = await Promise.all([
      this.courses.views([row.course]),
      this.people.placesOf(row.participants.map((participant) => participant.personId)),
      canEdit ? this.people.activeOnSite(row.siteId, CANDIDATE_LIMIT) : Promise.resolve([]),
    ]);
    const registered = new Set(row.participants.map((participant) => participant.personId));
    const participants: TrainingParticipantView[] = row.participants.flatMap((participant) => {
      const person = people.get(participant.personId);
      if (!person) return [];
      return [
        {
          id: participant.id,
          person: {
            id: person.id,
            number: person.number,
            lastName: person.lastName,
            firstName: person.firstName,
            archived: person.archived,
          },
          attendance: participant.attendance as TrainingAttendance | null,
          result: participant.result as TrainingResult | null,
          qualificationId: participant.qualificationId,
          version: participant.version,
          canDownloadAttestation: status === 'VALIDATED' && this.passed(participant),
        },
      ];
    });
    const candidates: TrainingCandidate[] = onSite
      .filter((person) => !registered.has(person.id))
      .map((person) => ({
        id: person.id,
        number: person.number,
        lastName: person.lastName,
        firstName: person.firstName,
      }));
    const blockers =
      status === 'PLANNED'
        ? trainingSessionBlockers({
            endsOn: toDay(row.endsOn),
            today,
            participants: participants.map(({ attendance, result }) => ({ attendance, result })),
          })
        : [];
    const actions = TRAINING_SESSION_WORKFLOW.available(status, {}, holds).filter(
      // The data must allow a validation too (checked again by the service and the trigger).
      (action) => action !== 'validate' || blockers.length === 0,
    );
    if (!course) throw notFound('Training course');
    return {
      ...this.summaryOf(row),
      participantCount: participants.length,
      courseDetail: course,
      today,
      participants,
      candidates,
      blockers,
      validatedAt: row.validatedAt?.toISOString() ?? null,
      validatedBy: row.validator,
      cancelledAt: row.cancelledAt?.toISOString() ?? null,
      cancelledBy: row.canceller,
      cancellationReason: row.cancellationReason,
      createdAt: row.createdAt.toISOString(),
      createdBy: row.creator,
      version: row.version,
      availableActions: actions,
      canEdit,
    };
  }
}
