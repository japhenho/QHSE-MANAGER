import { z } from 'zod';
import { clientIdSchema } from './organization';
import { paginationQuerySchema } from './pagination';
import {
  riskLevelOf,
  type DraftLabels,
  type RiskLevel,
  type RiskLevelColor,
  type RiskMatrixDefinition,
} from './risk-matrix';

/**
 * Risk register (lot P2-09). A risk names a hazard of an activity on a site and its
 * consequences. It is assessed by versioned assessments: each rates the risk before its
 * control measures (initial) and with them (residual) on the risk matrix that applies to
 * the site (P2-08). The server computes the levels from the matrix; a validated
 * assessment never changes and keeps the matrix version it used.
 */
export const RISK_STATUSES = ['ACTIVE', 'ARCHIVED'] as const;
export type RiskStatus = (typeof RISK_STATUSES)[number];

export const RISK_ACTIONS = ['archive', 'restore'] as const;
export type RiskAction = (typeof RISK_ACTIONS)[number];
export const RISK_ACTIONS_REQUIRING_REASON: readonly RiskAction[] = ['archive'];

export const RISK_ASSESSMENT_STATUSES = ['DRAFT', 'VALIDATED', 'SUPERSEDED'] as const;
export type RiskAssessmentStatus = (typeof RISK_ASSESSMENT_STATUSES)[number];

/** Superseding is not an action: validating a newer assessment does it. */
export const RISK_ASSESSMENT_ACTIONS = ['validate'] as const;
export type RiskAssessmentAction = (typeof RISK_ASSESSMENT_ACTIONS)[number];
export const RISK_ASSESSMENT_ACTIONS_REQUIRING_REASON: readonly RiskAssessmentAction[] = [];

export const RISK_NUMBER_DEFAULTS = { prefix: 'RSK', padding: 4 } as const;
export const RISK_ACTIVITY_MAX_LENGTH = 200;
export const RISK_HAZARD_MAX_LENGTH = 200;
export const RISK_CONSEQUENCES_MAX_LENGTH = 4000;
export const RISK_REASON_MAX_LENGTH = 2000;
export const RISK_MEASURES_MAX = 30;
export const RISK_MEASURE_MAX_LENGTH = 500;

/** Whether a control measure is in place or still to be put in place. */
export const RISK_MEASURE_STATUSES = ['EXISTING', 'PLANNED'] as const;
export type RiskMeasureStatus = (typeof RISK_MEASURE_STATUSES)[number];

const activity = z.string().trim().min(1).max(RISK_ACTIVITY_MAX_LENGTH);
const hazard = z.string().trim().min(1).max(RISK_HAZARD_MAX_LENGTH);
const consequences = z.string().trim().min(1).max(RISK_CONSEQUENCES_MAX_LENGTH);
const reason = z.string().trim().min(1).max(RISK_REASON_MAX_LENGTH);
const version = z.number().int().min(1);

/** `POST /risks`. */
export const createRiskSchema = z.strictObject({
  id: clientIdSchema.optional(),
  siteId: z.uuid(),
  activity,
  hazard,
  consequences,
});
export type CreateRiskRequest = z.infer<typeof createRiskSchema>;

/** `PATCH /risks/:id`: what identifies the risk, with the version that was read. */
export const updateRiskSchema = z
  .strictObject({
    version,
    activity: activity.optional(),
    hazard: hazard.optional(),
    consequences: consequences.optional(),
  })
  .refine((value) => Object.keys(value).length > 1, { message: 'Nothing to change' });
export type UpdateRiskRequest = z.infer<typeof updateRiskSchema>;

/** `POST /risks/:id/transitions`. */
export const riskTransitionSchema = z.strictObject({
  action: z.enum(RISK_ACTIONS),
  version,
  reason: reason.optional(),
});
export type RiskTransitionRequest = z.infer<typeof riskTransitionSchema>;

/**
 * A rating on the matrix: ranks 1-based, the lowest first. Either may be `null` while
 * the assessment is a draft. The level is never sent: the server computes it.
 */
export const riskRatingSchema = z.strictObject({
  likelihood: z.number().int().min(1).nullable(),
  severity: z.number().int().min(1).nullable(),
});
export type RiskRating = z.infer<typeof riskRatingSchema>;

export const riskMeasureSchema = z.strictObject({
  description: z.string().trim().min(1).max(RISK_MEASURE_MAX_LENGTH),
  status: z.enum(RISK_MEASURE_STATUSES),
});
export type RiskMeasure = z.infer<typeof riskMeasureSchema>;

/** `POST /risks/:id/assessments`: a draft, copied from the assessment in force if any. */
export const createRiskAssessmentSchema = z.strictObject({ id: clientIdSchema.optional() });
export type CreateRiskAssessmentRequest = z.infer<typeof createRiskAssessmentSchema>;

/** `PATCH /risks/:id/assessments/:assessmentId`: the whole content of a draft. */
export const updateRiskAssessmentSchema = z.strictObject({
  version,
  initial: riskRatingSchema,
  residual: riskRatingSchema,
  measures: z.array(riskMeasureSchema).max(RISK_MEASURES_MAX),
});
export type UpdateRiskAssessmentRequest = z.infer<typeof updateRiskAssessmentSchema>;

/** `POST /risks/:id/assessments/:assessmentId/transitions`. */
export const riskAssessmentTransitionSchema = z.strictObject({
  action: z.enum(RISK_ASSESSMENT_ACTIONS),
  version,
  reason: reason.optional(),
});
export type RiskAssessmentTransitionRequest = z.infer<typeof riskAssessmentTransitionSchema>;

export const RISK_SORT_FIELDS = ['number', 'updatedAt'] as const;

export const riskListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(RISK_STATUSES).default('ACTIVE'),
  siteId: z.uuid().optional(),
  /** Code of the residual level in force (codes are the matrices' own). */
  residualLevel: z
    .string()
    .trim()
    .regex(/^[A-Z][A-Z0-9_]{0,31}$/)
    .optional(),
  /** Only the risks without a validated assessment. */
  unassessed: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  /** Number, hazard or activity. */
  search: z.string().trim().max(100).optional(),
  sort: z.enum(RISK_SORT_FIELDS).default('number'),
  order: z.enum(['asc', 'desc']).default('asc'),
});
export type RiskListQuery = z.infer<typeof riskListQuerySchema>;

/** What prevents a draft from being validated; empty when it can be. */
export type RiskAssessmentBlocker =
  'no_matrix' | 'assessment_incomplete' | 'rating_out_of_range' | 'measures_required';

/** The levels of a rating pair on a matrix, `null` where a rating is missing. */
export function assessRisk(
  definition: RiskMatrixDefinition,
  initial: RiskRating,
  residual: RiskRating,
): { initial: RiskLevel | null; residual: RiskLevel | null } {
  const level = (rating: RiskRating) =>
    rating.likelihood === null || rating.severity === null
      ? null
      : riskLevelOf(definition, rating.likelihood, rating.severity);
  return { initial: level(initial), residual: level(residual) };
}

/** Whether a rating is complete and inside the matrix's scales. */
function inRange(definition: RiskMatrixDefinition, rating: RiskRating): boolean {
  return (
    rating.likelihood !== null &&
    rating.severity !== null &&
    rating.likelihood <= definition.likelihood.length &&
    rating.severity <= definition.severity.length
  );
}

/**
 * Why an assessment cannot be validated on a matrix (`null`: none applies). A level that
 * demands control measures, initial or residual, needs at least one measure.
 */
export function riskAssessmentBlockers(
  definition: RiskMatrixDefinition | null,
  assessment: { initial: RiskRating; residual: RiskRating; measures: readonly RiskMeasure[] },
): RiskAssessmentBlocker[] {
  if (!definition) return ['no_matrix'];
  const ratings = [assessment.initial, assessment.residual];
  if (ratings.some((rating) => rating.likelihood === null || rating.severity === null)) {
    return ['assessment_incomplete'];
  }
  if (ratings.some((rating) => !inRange(definition, rating))) return ['rating_out_of_range'];
  const levels = assessRisk(definition, assessment.initial, assessment.residual);
  const demanding = [levels.initial, levels.residual].some((level) => level?.requiresMeasures);
  return demanding && assessment.measures.length === 0 ? ['measures_required'] : [];
}

/** A level as an assessment shows it: from the matrix version it was rated on. */
export interface RiskLevelView {
  code: string;
  labels: DraftLabels;
  color: RiskLevelColor;
  requiresMeasures: boolean;
}

export interface RiskPerson {
  id: string;
  email: string;
}

/** One site where the caller may record risks (`GET /risks/creation-sites`). */
export interface RiskSite {
  id: string;
  name: string;
  companyName: string;
  timeZone: string;
}

/** One line of `GET /risks`: the levels of the assessment in force, if any. */
export interface RiskSummary {
  id: string;
  number: string;
  status: RiskStatus;
  siteId: string;
  siteName: string;
  siteTimeZone: string;
  activity: string;
  hazard: string;
  initialLevel: RiskLevelView | null;
  residualLevel: RiskLevelView | null;
  /** When the assessment in force was validated. */
  assessedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RiskAssessmentSummary {
  id: string;
  number: number;
  status: RiskAssessmentStatus;
  initialLevel: RiskLevelView | null;
  residualLevel: RiskLevelView | null;
  createdAt: string;
  createdBy: RiskPerson;
  validatedAt: string | null;
  validatedBy: RiskPerson | null;
}

export interface RiskView extends RiskSummary {
  consequences: string;
  companyName: string;
  createdBy: RiskPerson;
  archivedAt: string | null;
  version: number;
  /** Newest first. */
  assessments: RiskAssessmentSummary[];
  availableActions: RiskAction[];
  /** The caller may change the risk and open or edit an assessment draft. */
  canManage: boolean;
}

/** The matrix version an assessment is rated on. */
export interface RiskAssessmentMatrix {
  matrixId: string;
  versionId: string;
  number: number;
  /** Where the matrix applies: the site's own, or the tenant's. */
  origin: 'site' | 'tenant';
  definition: RiskMatrixDefinition;
}

export interface RiskAssessmentView extends RiskAssessmentSummary {
  riskId: string;
  riskNumber: string;
  initial: RiskRating;
  residual: RiskRating;
  measures: RiskMeasure[];
  /**
   * A draft: the matrix in force on the site now (it follows each new publication).
   * Validated or superseded: the version it was validated on, forever.
   */
  matrix: RiskAssessmentMatrix | null;
  /** Why it cannot be validated yet (drafts only). */
  blockers: RiskAssessmentBlocker[];
  siteTimeZone: string;
  version: number;
  availableActions: RiskAssessmentAction[];
  canEdit: boolean;
}

export interface RiskHistoryEntry {
  id: string;
  occurredAt: string;
  /** `risk.created`, `risk.assessment_validated`… */
  action: string;
  actorEmail: string | null;
  /** The assessment the event is about, when it is about one. */
  assessmentNumber: number | null;
  fromStatus: string | null;
  toStatus: string | null;
  reason: string | null;
}

/** Stable reasons carried in `details.reason` of the risk register's errors. */
export const RISK_ERROR_REASONS = [
  'id_taken',
  'stale_version',
  'site_archived',
  'not_editable',
  'draft_exists',
  'not_draft',
  'no_matrix',
  'assessment_incomplete',
  'rating_out_of_range',
  'measures_required',
  'transition_not_allowed',
  'transition_forbidden',
  'reason_required',
] as const;
export type RiskErrorReason = (typeof RISK_ERROR_REASONS)[number];
