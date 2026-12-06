import { z } from 'zod';
import { calendarDateSchema } from './capa';
import type { FileMediaType, FileScanStatus } from './files';
import { type LocalizedLabels, localizedLabelsSchema } from './incident-classification';
import { ARCHIVE_FILTERS, clientIdSchema } from './organization';

/**
 * Qualifications and fitness of people (lot P3-02, decisions D-14 and D-15 provisional).
 *
 * A qualification (hot work, confined space...) is granted to a person for a period of
 * calendar days of the person's site: valid from the day it was obtained to its end day
 * inclusive, never from the day it was withdrawn. Fitness is a separate history of
 * statuses (fit, fit with restrictions, unfit) with no medical detail, under its own
 * permissions: a reader of qualifications sees only "fit / not fit on that day".
 *
 * Every day is a calendar day of the site's time zone (`todayIn`), never of the server.
 */
export const QUALIFICATION_STATUSES = ['ACTIVE', 'WITHDRAWN'] as const;
export type QualificationStatus = (typeof QUALIFICATION_STATUSES)[number];

export const QUALIFICATION_ACTIONS = ['withdraw'] as const;
export type QualificationAction = (typeof QUALIFICATION_ACTIONS)[number];
/** Actions that need a reason; compared with the transition table by a test. */
export const QUALIFICATION_ACTIONS_REQUIRING_REASON: readonly QualificationAction[] = ['withdraw'];

/** What a qualification is on a given day, for the screens. */
export const QUALIFICATION_STATES = ['VALID', 'NOT_YET_VALID', 'EXPIRED', 'WITHDRAWN'] as const;
export type QualificationState = (typeof QUALIFICATION_STATES)[number];

/** Fitness for work, as decided outside the platform: the status only (D-14, option A). */
export const FITNESS_STATUSES = ['FIT', 'FIT_WITH_RESTRICTIONS', 'UNFIT'] as const;
export type FitnessStatus = (typeof FITNESS_STATUSES)[number];

export const QUALIFICATION_VALIDITY_MAX_MONTHS = 120;
export const QUALIFICATION_REASON_MAX_LENGTH = 2000;
/** Types listed at most; a tenant keeps a short referential. */
export const QUALIFICATION_TYPES_LIMIT = 500;

/** Stable identifier of a type, e.g. "HOT_WORK". Never changes. */
export const qualificationTypeCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(
    /^[A-Z][A-Z0-9_]{1,31}$/,
    'must start with a letter, then 1 to 31 letters, digits or underscores',
  );

const validityMonths = z.number().int().min(1).max(QUALIFICATION_VALIDITY_MAX_MONTHS);
const version = z.number().int().min(1);
const reason = z.string().trim().min(1).max(QUALIFICATION_REASON_MAX_LENGTH);

/** `POST /qualification-types`. `null`: no default end, the grant gives one or none. */
export const createQualificationTypeSchema = z.strictObject({
  id: clientIdSchema.optional(),
  code: qualificationTypeCodeSchema,
  labels: localizedLabelsSchema,
  defaultValidityMonths: validityMonths.nullable(),
});
export type CreateQualificationTypeRequest = z.infer<typeof createQualificationTypeSchema>;

/** `PATCH /qualification-types/:id`: the code never changes. */
export const updateQualificationTypeSchema = z
  .strictObject({
    version,
    labels: localizedLabelsSchema.optional(),
    defaultValidityMonths: validityMonths.nullable().optional(),
  })
  .refine((value) => value.labels !== undefined || value.defaultValidityMonths !== undefined, {
    message: 'Nothing to change',
  });
export type UpdateQualificationTypeRequest = z.infer<typeof updateQualificationTypeSchema>;

/** `GET /qualification-types`. */
export const qualificationTypeListQuerySchema = z.strictObject({
  status: z.enum(ARCHIVE_FILTERS).default('active'),
});
export type QualificationTypeListQuery = z.infer<typeof qualificationTypeListQuerySchema>;

/**
 * `POST /people/:personId/qualifications`. Without `expiresOn`, the end is the day it
 * was obtained plus the default validity of the type (none when the type has none).
 */
export const grantQualificationSchema = z
  .strictObject({
    id: clientIdSchema.optional(),
    typeId: z.uuid(),
    obtainedOn: calendarDateSchema,
    expiresOn: calendarDateSchema.optional(),
  })
  .refine((value) => value.expiresOn === undefined || value.expiresOn >= value.obtainedOn, {
    message: 'The end comes before the day it was obtained',
    path: ['expiresOn'],
  });
export type GrantQualificationRequest = z.infer<typeof grantQualificationSchema>;

/** `POST /people/:personId/qualifications/:id/transitions`. */
export const qualificationTransitionSchema = z.strictObject({
  action: z.enum(QUALIFICATION_ACTIONS),
  version,
  reason: reason.optional(),
});
export type QualificationTransitionRequest = z.infer<typeof qualificationTransitionSchema>;

/** Multipart fields of `POST /people/:personId/qualifications/:id/proof`. */
export const qualificationProofFieldsSchema = z.strictObject({
  /** Identifier chosen by the client, so that a retried upload adds the proof once. */
  id: clientIdSchema.optional(),
});
export type QualificationProofFields = z.infer<typeof qualificationProofFieldsSchema>;

/**
 * `POST /people/:personId/fitness`: a new status, appended to the history. Fit (with or
 * without restrictions) needs the last day it holds; unfit has none, until a new status.
 */
export const recordFitnessSchema = z
  .strictObject({
    id: clientIdSchema.optional(),
    status: z.enum(FITNESS_STATUSES),
    assessedOn: calendarDateSchema,
    validUntil: calendarDateSchema.nullable().optional(),
  })
  .superRefine((value, context) => {
    const until = value.validUntil ?? null;
    if (value.status === 'UNFIT' && until !== null) {
      context.addIssue({
        code: 'custom',
        message: 'An unfit status has no end',
        path: ['validUntil'],
      });
    }
    if (value.status !== 'UNFIT' && until === null) {
      context.addIssue({
        code: 'custom',
        message: 'A fit status needs its last day',
        path: ['validUntil'],
      });
    }
    if (until !== null && until < value.assessedOn) {
      context.addIssue({
        code: 'custom',
        message: 'The end comes before the assessment',
        path: ['validUntil'],
      });
    }
  });
export type RecordFitnessRequest = z.infer<typeof recordFitnessSchema>;

// ------------------------------------------------------------------ calendar rules

/**
 * The same day `months` later; the last day of the month when that one is shorter
 * (31 January + 1 month = 28 or 29 February).
 */
export function addMonths(day: string, months: number): string {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const last = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(date, last));
  return target.toISOString().slice(0, 10);
}

/** The end of a grant: the one given, else the type's default from the day obtained. */
export function qualificationEnd(
  obtainedOn: string,
  expiresOn: string | undefined,
  defaultValidityMonths: number | null,
): string | null {
  if (expiresOn !== undefined) return expiresOn;
  return defaultValidityMonths === null ? null : addMonths(obtainedOn, defaultValidityMonths);
}

/** The dates that make a qualification valid or not; days of the site's calendar. */
export interface QualificationPeriod {
  obtainedOn: string;
  /** Last valid day, inclusive; null when it never ends. */
  expiresOn: string | null;
  /** Day of the withdrawal on the site's clocks; null when not withdrawn. */
  withdrawnOn: string | null;
}

/** Whether a qualification is valid on `day`: obtained, not over, not withdrawn. */
export function qualificationValidOn(period: QualificationPeriod, day: string): boolean {
  return qualificationState(period, day) === 'VALID';
}

/** What a qualification is on `day`. A withdrawal wins from its day on. */
export function qualificationState(period: QualificationPeriod, day: string): QualificationState {
  if (period.withdrawnOn !== null && day >= period.withdrawnOn) return 'WITHDRAWN';
  if (day < period.obtainedOn) return 'NOT_YET_VALID';
  if (period.expiresOn !== null && day > period.expiresOn) return 'EXPIRED';
  return 'VALID';
}

/** One status of the fitness history. */
export interface FitnessEntry {
  status: FitnessStatus;
  assessedOn: string;
  /** Last day it holds, inclusive; null for unfit. */
  validUntil: string | null;
  /** ISO 8601 UTC: breaks ties between two statuses assessed on the same day. */
  recordedAt: string;
}

/**
 * The status that applies on `day`: the latest assessed on or before it (the latest
 * recorded when two share a day). Null when none was assessed yet.
 */
export function fitnessOn<T extends FitnessEntry>(history: readonly T[], day: string): T | null {
  let applicable: T | null = null;
  for (const entry of history) {
    if (entry.assessedOn > day) continue;
    if (
      applicable === null ||
      entry.assessedOn > applicable.assessedOn ||
      (entry.assessedOn === applicable.assessedOn && entry.recordedAt > applicable.recordedAt)
    ) {
      applicable = entry;
    }
  }
  return applicable;
}

/**
 * Fit on `day`: the applicable status is fit (restrictions included) and still holds.
 * Unknown fitness is not fitness.
 */
export function fitOn(history: readonly FitnessEntry[], day: string): boolean {
  const entry = fitnessOn(history, day);
  return (
    entry !== null &&
    entry.status !== 'UNFIT' &&
    entry.validUntil !== null &&
    day <= entry.validUntil
  );
}

export interface EligibilityInput {
  /** Each qualification of the person, with its type. */
  qualifications: readonly (QualificationPeriod & { typeId: string })[];
  fitness: readonly FitnessEntry[];
  /** Types the work requires. */
  requiredTypeIds: readonly string[];
  /** Day of the site's calendar. */
  day: string;
}

export interface Eligibility {
  eligible: boolean;
  fit: boolean;
  /** Required types without a valid qualification on that day, in the order asked. */
  missingTypeIds: string[];
}

/** "Qualified and fit on day D": what a work permit checks for each worker (P3-06). */
export function personEligibility(input: EligibilityInput): Eligibility {
  const fit = fitOn(input.fitness, input.day);
  const missingTypeIds = [...new Set(input.requiredTypeIds)].filter(
    (typeId) =>
      !input.qualifications.some(
        (qualification) =>
          qualification.typeId === typeId && qualificationValidOn(qualification, input.day),
      ),
  );
  return { eligible: fit && missingTypeIds.length === 0, fit, missingTypeIds };
}

// ------------------------------------------------------------------------- views

export interface QualificationUser {
  id: string;
  email: string;
}

export interface QualificationTypeView {
  id: string;
  code: string;
  labels: Partial<LocalizedLabels>;
  defaultValidityMonths: number | null;
  version: number;
  createdAt: string;
  archivedAt: string | null;
}

export interface QualificationTypeList {
  items: QualificationTypeView[];
  /** Whether the caller may configure types (`qualification-type:manage`). */
  canManage: boolean;
}

export interface QualificationProofView {
  id: string;
  file: {
    id: string;
    originalName: string;
    mediaType: FileMediaType;
    sizeBytes: number;
    scanStatus: FileScanStatus;
  };
  createdBy: QualificationUser;
  createdAt: string;
}

export interface QualificationView {
  id: string;
  type: { id: string; code: string; labels: Partial<LocalizedLabels> };
  obtainedOn: string;
  expiresOn: string | null;
  status: QualificationStatus;
  /** On the site's today. */
  state: QualificationState;
  withdrawnAt: string | null;
  withdrawnBy: QualificationUser | null;
  withdrawalReason: string | null;
  /** The latest proof; earlier ones stay traced. */
  proof: QualificationProofView | null;
  /** The training session that delivered it, if any (lot P3-03). */
  trainingSessionId: string | null;
  version: number;
  createdAt: string;
  createdBy: QualificationUser;
  availableActions: QualificationAction[];
  canAttachProof: boolean;
}

/** The person a qualification or fitness answer is about. */
export interface QualificationPerson {
  id: string;
  number: string;
  lastName: string;
  firstName: string;
  site: { id: string; name: string; timeZone: string };
  archived: boolean;
}

/** `GET /people/:personId/qualifications`. */
export interface PersonQualifications {
  person: QualificationPerson;
  /** Today on the site's clocks: the day `state` and `fitToday` are about. */
  today: string;
  /** Fit today, without the status itself: all a reader of qualifications sees. */
  fitToday: boolean;
  items: QualificationView[];
  canGrant: boolean;
}

export interface FitnessRecordView {
  id: string;
  status: FitnessStatus;
  assessedOn: string;
  validUntil: string | null;
  recordedAt: string;
  recordedBy: QualificationUser;
}

/** `GET /people/:personId/fitness`: only with `fitness:read` on the person's site. */
export interface PersonFitness {
  person: QualificationPerson;
  today: string;
  /** The status that applies today, if any. */
  current: FitnessRecordView | null;
  fitToday: boolean;
  /** Latest first. */
  history: FitnessRecordView[];
  canRecord: boolean;
}

/** Stable reasons carried in `details.reason` of qualification and fitness errors. */
export const QUALIFICATION_ERROR_REASONS = [
  'type_code_taken',
  'type_archived',
  'archived',
  'stale_version',
  'id_taken',
  'person_archived',
  'future_date',
  'withdrawn',
  'outside_scope',
  'transition_not_allowed',
  'transition_forbidden',
  'reason_required',
] as const;
export type QualificationErrorReason = (typeof QUALIFICATION_ERROR_REASONS)[number];
