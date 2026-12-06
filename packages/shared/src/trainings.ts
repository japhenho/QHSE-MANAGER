import { z } from 'zod';
import { calendarDateSchema } from './capa';
import { type LocalizedLabels, localizedLabelsSchema } from './incident-classification';
import { ARCHIVE_FILTERS, clientIdSchema } from './organization';
import { paginationQuerySchema } from './pagination';
import { QUALIFICATION_VALIDITY_MAX_MONTHS, qualificationTypeCodeSchema } from './qualifications';

/**
 * Trainings (lot P3-03).
 *
 * The catalogue lists the courses of the tenant; a course may deliver a qualification
 * type. A session of a course takes place on a site, over days of that site's calendar,
 * with people of the site. Once it is over, attendance and results recorded, its
 * validation freezes it and grants the delivered qualification to each participant
 * present and passed — never to an absent one or a failure. A session is cancelled with
 * a reason. Nothing is deleted: a participant registered by mistake is removed (the row
 * stays, marked) while the session is planned.
 */
export const TRAINING_SESSION_STATUSES = ['PLANNED', 'VALIDATED', 'CANCELLED'] as const;
export type TrainingSessionStatus = (typeof TRAINING_SESSION_STATUSES)[number];

export const TRAINING_SESSION_ACTIONS = ['validate', 'cancel'] as const;
export type TrainingSessionAction = (typeof TRAINING_SESSION_ACTIONS)[number];
/** Actions that need a reason; compared with the transition table by a test. */
export const TRAINING_SESSION_ACTIONS_REQUIRING_REASON: readonly TrainingSessionAction[] = [
  'cancel',
];

export const TRAINING_ATTENDANCES = ['PRESENT', 'ABSENT'] as const;
export type TrainingAttendance = (typeof TRAINING_ATTENDANCES)[number];
export const TRAINING_RESULTS = ['PASSED', 'FAILED'] as const;
export type TrainingResult = (typeof TRAINING_RESULTS)[number];

/** Number of a session: `FOR-0001`, drawn by the server. */
export const TRAINING_SESSION_NUMBER_DEFAULTS = { prefix: 'FOR', padding: 4 } as const;
export const TRAINER_MAX_LENGTH = 200;
export const TRAINING_REASON_MAX_LENGTH = 2000;
/** Courses listed at most; a tenant keeps a short catalogue. */
export const TRAINING_COURSES_LIMIT = 500;
/** Participants of one session at most. */
export const TRAINING_PARTICIPANTS_LIMIT = 200;

const version = z.number().int().min(1);
const validityMonths = z.number().int().min(1).max(QUALIFICATION_VALIDITY_MAX_MONTHS);
const trainer = z.string().trim().min(1).max(TRAINER_MAX_LENGTH);

/**
 * `POST /training-courses`. `qualificationTypeId`: the type delivered to those who pass,
 * if any. `validityMonths`: how long it lasts; `null` takes the default of the type.
 */
export const createTrainingCourseSchema = z
  .strictObject({
    id: clientIdSchema.optional(),
    code: qualificationTypeCodeSchema,
    labels: localizedLabelsSchema,
    qualificationTypeId: z.uuid().nullable(),
    validityMonths: validityMonths.nullable(),
  })
  .refine((value) => value.qualificationTypeId !== null || value.validityMonths === null, {
    message: 'A validity goes with a delivered qualification',
    path: ['validityMonths'],
  });
export type CreateTrainingCourseRequest = z.infer<typeof createTrainingCourseSchema>;

/** `PATCH /training-courses/:id`: the code never changes; sessions keep their course. */
export const updateTrainingCourseSchema = z
  .strictObject({
    version,
    labels: localizedLabelsSchema.optional(),
    qualificationTypeId: z.uuid().nullable().optional(),
    validityMonths: validityMonths.nullable().optional(),
  })
  .refine(
    (value) =>
      value.labels !== undefined ||
      value.qualificationTypeId !== undefined ||
      value.validityMonths !== undefined,
    { message: 'Nothing to change' },
  );
export type UpdateTrainingCourseRequest = z.infer<typeof updateTrainingCourseSchema>;

/** `GET /training-courses`. */
export const trainingCourseListQuerySchema = z.strictObject({
  status: z.enum(ARCHIVE_FILTERS).default('active'),
});
export type TrainingCourseListQuery = z.infer<typeof trainingCourseListQuerySchema>;

/** `POST /training-sessions`: days of the site's calendar. */
export const createTrainingSessionSchema = z
  .strictObject({
    id: clientIdSchema.optional(),
    courseId: z.uuid(),
    siteId: z.uuid(),
    startsOn: calendarDateSchema,
    endsOn: calendarDateSchema,
    trainer,
  })
  .refine((value) => value.endsOn >= value.startsOn, {
    message: 'The session ends before it starts',
    path: ['endsOn'],
  });
export type CreateTrainingSessionRequest = z.infer<typeof createTrainingSessionSchema>;

/** `PATCH /training-sessions/:id`, while planned: the course and the site never change. */
export const updateTrainingSessionSchema = z
  .strictObject({
    version,
    startsOn: calendarDateSchema.optional(),
    endsOn: calendarDateSchema.optional(),
    trainer: trainer.optional(),
  })
  .refine(
    (value) =>
      value.startsOn !== undefined || value.endsOn !== undefined || value.trainer !== undefined,
    { message: 'Nothing to change' },
  );
export type UpdateTrainingSessionRequest = z.infer<typeof updateTrainingSessionSchema>;

/** `GET /training-sessions`. */
export const trainingSessionListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(TRAINING_SESSION_STATUSES).optional(),
  siteId: z.uuid().optional(),
  courseId: z.uuid().optional(),
});
export type TrainingSessionListQuery = z.infer<typeof trainingSessionListQuerySchema>;

/** `POST /training-sessions/:id/transitions`. */
export const trainingSessionTransitionSchema = z.strictObject({
  action: z.enum(TRAINING_SESSION_ACTIONS),
  version,
  reason: z.string().trim().min(1).max(TRAINING_REASON_MAX_LENGTH).optional(),
});
export type TrainingSessionTransitionRequest = z.infer<typeof trainingSessionTransitionSchema>;

/** `POST /training-sessions/:id/participants`: a person of the session's site. */
export const addTrainingParticipantSchema = z.strictObject({
  id: clientIdSchema.optional(),
  personId: z.uuid(),
});
export type AddTrainingParticipantRequest = z.infer<typeof addTrainingParticipantSchema>;

/**
 * `PATCH /training-sessions/:id/participants/:participantId`: attendance and result.
 * An absent person has no result; `null` clears what was recorded.
 */
export const recordTrainingParticipantSchema = z
  .strictObject({
    version,
    attendance: z.enum(TRAINING_ATTENDANCES).nullable(),
    result: z.enum(TRAINING_RESULTS).nullable(),
  })
  .refine((value) => value.result === null || value.attendance === 'PRESENT', {
    message: 'Only a person present has a result',
    path: ['result'],
  });
export type RecordTrainingParticipantRequest = z.infer<typeof recordTrainingParticipantSchema>;

/** `POST /training-sessions/:id/participants/:participantId/remove`. */
export const removeTrainingParticipantSchema = z.strictObject({ version });
export type RemoveTrainingParticipantRequest = z.infer<typeof removeTrainingParticipantSchema>;

// ------------------------------------------------------------------ rules

/** What keeps a session from being validated, in a stable order. */
export const TRAINING_SESSION_BLOCKERS = [
  'not_ended',
  'no_participant',
  'attendance_missing',
  'result_missing',
] as const;
export type TrainingSessionBlocker = (typeof TRAINING_SESSION_BLOCKERS)[number];

export interface TrainingSessionFacts {
  endsOn: string;
  /** Today on the site's calendar. */
  today: string;
  /** Participants not removed. */
  participants: readonly { attendance: TrainingAttendance | null; result: TrainingResult | null }[];
}

/**
 * Why a session cannot be validated yet: it is over (its last day is past or today),
 * someone takes part, everyone's attendance is known and everyone present has a result.
 */
export function trainingSessionBlockers(facts: TrainingSessionFacts): TrainingSessionBlocker[] {
  const blockers: TrainingSessionBlocker[] = [];
  if (facts.endsOn > facts.today) blockers.push('not_ended');
  if (facts.participants.length === 0) blockers.push('no_participant');
  if (facts.participants.some((participant) => participant.attendance === null)) {
    blockers.push('attendance_missing');
  }
  if (
    facts.participants.some(
      (participant) => participant.attendance === 'PRESENT' && participant.result === null,
    )
  ) {
    blockers.push('result_missing');
  }
  return blockers;
}

/** Whether a participant receives what the course delivers: present and passed. */
export function trainingPassed(participant: {
  attendance: TrainingAttendance | null;
  result: TrainingResult | null;
}): boolean {
  return participant.attendance === 'PRESENT' && participant.result === 'PASSED';
}

// ------------------------------------------------------------------ views

export interface TrainingUser {
  id: string;
  email: string;
}

export interface TrainingQualificationType {
  id: string;
  code: string;
  labels: Partial<LocalizedLabels>;
  defaultValidityMonths: number | null;
  archived: boolean;
}

export interface TrainingCourseView {
  id: string;
  code: string;
  labels: Partial<LocalizedLabels>;
  /** The qualification type delivered to those who pass; null: none. */
  qualificationType: TrainingQualificationType | null;
  /** Validity of what is delivered; null: the type's default. */
  validityMonths: number | null;
  version: number;
  createdAt: string;
  archivedAt: string | null;
}

export interface TrainingCourseList {
  items: TrainingCourseView[];
  /** Whether the caller may configure the catalogue (`training-course:manage`). */
  canManage: boolean;
}

export interface TrainingSite {
  id: string;
  name: string;
  companyName: string;
  timeZone: string;
}

/** `GET /training-sessions/options`: what may be chosen to plan a session. */
export interface TrainingSessionOptions {
  sites: TrainingSite[];
  courses: TrainingCourseView[];
}

export interface TrainingSessionSummary {
  id: string;
  number: string;
  course: { id: string; code: string; labels: Partial<LocalizedLabels> };
  site: TrainingSite;
  startsOn: string;
  endsOn: string;
  trainer: string;
  status: TrainingSessionStatus;
  participantCount: number;
}

export interface TrainingParticipantView {
  id: string;
  person: {
    id: string;
    number: string;
    lastName: string;
    firstName: string;
    archived: boolean;
  };
  attendance: TrainingAttendance | null;
  result: TrainingResult | null;
  /** The qualification delivered at validation, if any. */
  qualificationId: string | null;
  version: number;
  /** An attestation is issued to a participant who passed a validated session. */
  canDownloadAttestation: boolean;
}

/** A person of the site who may still be registered. */
export interface TrainingCandidate {
  id: string;
  number: string;
  lastName: string;
  firstName: string;
}

export interface TrainingSessionView extends TrainingSessionSummary {
  courseDetail: TrainingCourseView;
  /** Today on the site's calendar: the day the blockers are about. */
  today: string;
  participants: TrainingParticipantView[];
  /** Only for a manager of a planned session; empty otherwise. */
  candidates: TrainingCandidate[];
  blockers: TrainingSessionBlocker[];
  validatedAt: string | null;
  validatedBy: TrainingUser | null;
  cancelledAt: string | null;
  cancelledBy: TrainingUser | null;
  cancellationReason: string | null;
  createdAt: string;
  createdBy: TrainingUser;
  version: number;
  availableActions: TrainingSessionAction[];
  /** Planned and managed by the caller: dates, trainer and participants may change. */
  canEdit: boolean;
}

/** Stable reasons carried in `details.reason` of training errors. */
export const TRAINING_ERROR_REASONS = [
  'course_code_taken',
  'course_archived',
  'type_archived',
  'archived',
  'site_archived',
  'stale_version',
  'id_taken',
  'not_editable',
  'person_archived',
  'participant_taken',
  'participants_full',
  'invalid_period',
  'not_ended',
  'no_participant',
  'attendance_missing',
  'result_missing',
  'participant_archived',
  'not_attested',
  'outside_scope',
  'transition_not_allowed',
  'transition_forbidden',
  'reason_required',
] as const;
export type TrainingErrorReason = (typeof TRAINING_ERROR_REASONS)[number];
