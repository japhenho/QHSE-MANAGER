import { z } from 'zod';
import { clientIdSchema } from './organization';
import { paginationQuerySchema } from './pagination';
import { type RiskLevelView, type RiskRating, riskRatingSchema } from './risk';
import { type RiskMatrixDefinition, riskLevelOf } from './risk-matrix';

/**
 * Task analyses, JSA/JHA (lot P3-04).
 *
 * An analysis breaks a task done on a site into ordered steps; each step lists its hazards,
 * each hazard its control measures and two ratings on the risk matrix of the site: before
 * the measures (initial) and with them (residual). The client sends ranks only; levels are
 * computed by the server on the matrix. A residual level that still demands measures needs
 * a written justification. Submission fixes the matrix version; a person other than the
 * author and the submitter validates. A validated analysis never changes; it is retired with
 * a reason, and serves as the starting point of a new one (copy).
 */
export const TASK_ANALYSIS_STATUSES = ['DRAFT', 'SUBMITTED', 'VALIDATED', 'RETIRED'] as const;
export type TaskAnalysisStatus = (typeof TASK_ANALYSIS_STATUSES)[number];

export const TASK_ANALYSIS_ACTIONS = ['submit', 'return', 'validate', 'retire'] as const;
export type TaskAnalysisAction = (typeof TASK_ANALYSIS_ACTIONS)[number];
/** Actions that need a reason; compared with the transition table by a test. */
export const TASK_ANALYSIS_ACTIONS_REQUIRING_REASON: readonly TaskAnalysisAction[] = [
  'return',
  'retire',
];

/** Number of an analysis: `JSA-0001`, drawn by the server. */
export const TASK_ANALYSIS_NUMBER_DEFAULTS = { prefix: 'JSA', padding: 4 } as const;
export const TASK_ANALYSIS_TITLE_MAX_LENGTH = 200;
export const TASK_ANALYSIS_TEAM_MAX_LENGTH = 1000;
export const TASK_ANALYSIS_TEXT_MAX_LENGTH = 500;
export const TASK_ANALYSIS_JUSTIFICATION_MAX_LENGTH = 2000;
export const TASK_ANALYSIS_REASON_MAX_LENGTH = 2000;
export const TASK_ANALYSIS_STEPS_MAX = 50;
export const TASK_ANALYSIS_HAZARDS_MAX = 20;
export const TASK_ANALYSIS_MEASURES_MAX = 20;

const version = z.number().int().min(1);
const title = z.string().trim().min(1).max(TASK_ANALYSIS_TITLE_MAX_LENGTH);
const team = z.string().trim().max(TASK_ANALYSIS_TEAM_MAX_LENGTH);
/** Text of a draft: may still be empty, the blockers say so. */
const draftText = z.string().trim().max(TASK_ANALYSIS_TEXT_MAX_LENGTH);

export const taskAnalysisMeasureSchema = z.strictObject({ description: draftText });
export type TaskAnalysisMeasure = z.infer<typeof taskAnalysisMeasureSchema>;

/** A hazard keeps its `id` from one save to the next, and in a copy. */
export const taskAnalysisHazardSchema = z.strictObject({
  id: z.uuid(),
  description: draftText,
  initial: riskRatingSchema,
  measures: z.array(taskAnalysisMeasureSchema).max(TASK_ANALYSIS_MEASURES_MAX),
  residual: riskRatingSchema,
  /** Why a residual level that still demands measures is accepted; `null`: none. */
  justification: z.string().trim().max(TASK_ANALYSIS_JUSTIFICATION_MAX_LENGTH).nullable(),
});
export type TaskAnalysisHazard = z.infer<typeof taskAnalysisHazardSchema>;

export const taskAnalysisStepSchema = z.strictObject({
  id: z.uuid(),
  description: draftText,
  hazards: z.array(taskAnalysisHazardSchema).max(TASK_ANALYSIS_HAZARDS_MAX),
});
export type TaskAnalysisStep = z.infer<typeof taskAnalysisStepSchema>;

/** The content of an analysis: its steps, in order. Reordering is sending them again. */
export const taskAnalysisContentSchema = z
  .strictObject({ steps: z.array(taskAnalysisStepSchema).max(TASK_ANALYSIS_STEPS_MAX) })
  .superRefine((value, context) => {
    const ids = new Set<string>();
    const unique = (id: string, path: (string | number)[]) => {
      if (ids.has(id)) context.addIssue({ code: 'custom', path, message: 'duplicate id' });
      ids.add(id);
    };
    value.steps.forEach((step, s) => {
      unique(step.id, ['steps', s, 'id']);
      step.hazards.forEach((hazard, h) => unique(hazard.id, ['steps', s, 'hazards', h, 'id']));
    });
  });
export type TaskAnalysisContent = z.infer<typeof taskAnalysisContentSchema>;

export const EMPTY_TASK_ANALYSIS_CONTENT: TaskAnalysisContent = { steps: [] };

/**
 * `POST /task-analyses`: a new draft on a site, empty or copied from a validated analysis
 * (`copyOf`) that the caller sees: its content is taken, never its status.
 */
export const createTaskAnalysisSchema = z.strictObject({
  id: clientIdSchema.optional(),
  siteId: z.uuid(),
  title,
  team: team.default(''),
  copyOf: z.uuid().optional(),
});
export type CreateTaskAnalysisRequest = z.input<typeof createTaskAnalysisSchema>;

/** `PATCH /task-analyses/:id`, while a draft: the whole content when it is sent. */
export const updateTaskAnalysisSchema = z
  .strictObject({
    version,
    title: title.optional(),
    team: team.optional(),
    content: taskAnalysisContentSchema.optional(),
  })
  .refine(
    (value) => value.title !== undefined || value.team !== undefined || value.content !== undefined,
    { message: 'Nothing to change' },
  );
export type UpdateTaskAnalysisRequest = z.infer<typeof updateTaskAnalysisSchema>;

/** `POST /task-analyses/:id/transitions`. */
export const taskAnalysisTransitionSchema = z.strictObject({
  action: z.enum(TASK_ANALYSIS_ACTIONS),
  version,
  reason: z.string().trim().min(1).max(TASK_ANALYSIS_REASON_MAX_LENGTH).optional(),
});
export type TaskAnalysisTransitionRequest = z.infer<typeof taskAnalysisTransitionSchema>;

/** `GET /task-analyses`. */
export const taskAnalysisListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(TASK_ANALYSIS_STATUSES).optional(),
  siteId: z.uuid().optional(),
  /** Number or title. */
  search: z.string().trim().max(100).optional(),
});
export type TaskAnalysisListQuery = z.infer<typeof taskAnalysisListQuerySchema>;

// ------------------------------------------------------------------ rules

/** What keeps an analysis from being submitted. Ranks are 1-based. */
export type TaskAnalysisBlocker =
  | { kind: 'no_matrix' }
  | { kind: 'no_step' }
  | { kind: 'step_text'; step: number }
  | { kind: 'no_hazard'; step: number }
  | { kind: 'hazard_text'; step: number; hazard: number }
  | { kind: 'no_measure'; step: number; hazard: number }
  | { kind: 'measure_text'; step: number; hazard: number; measure: number }
  | { kind: 'rating'; step: number; hazard: number; which: 'initial' | 'residual' }
  | { kind: 'justification'; step: number; hazard: number };

export const TASK_ANALYSIS_BLOCKER_KINDS = [
  'no_matrix',
  'no_step',
  'step_text',
  'no_hazard',
  'hazard_text',
  'no_measure',
  'measure_text',
  'rating',
  'justification',
] as const satisfies readonly TaskAnalysisBlocker['kind'][];

function ratedOn(definition: RiskMatrixDefinition, rating: RiskRating) {
  if (rating.likelihood === null || rating.severity === null) return null;
  if (rating.likelihood > definition.likelihood.length) return null;
  if (rating.severity > definition.severity.length) return null;
  return riskLevelOf(definition, rating.likelihood, rating.severity);
}

/**
 * Why an analysis cannot be submitted on a matrix (`null`: none applies on the site), in
 * reading order: at least one step; each step described, with at least one hazard; each
 * hazard described, rated before and after, with at least one described measure; and a
 * justification when the residual level still demands measures.
 */
export function taskAnalysisBlockers(
  definition: RiskMatrixDefinition | null,
  content: TaskAnalysisContent,
): TaskAnalysisBlocker[] {
  const blockers: TaskAnalysisBlocker[] = [];
  if (!definition) blockers.push({ kind: 'no_matrix' });
  if (content.steps.length === 0) blockers.push({ kind: 'no_step' });
  content.steps.forEach((item, s) => {
    const step = s + 1;
    if (item.description === '') blockers.push({ kind: 'step_text', step });
    if (item.hazards.length === 0) blockers.push({ kind: 'no_hazard', step });
    item.hazards.forEach((entry, h) => {
      const hazard = h + 1;
      if (entry.description === '') blockers.push({ kind: 'hazard_text', step, hazard });
      if (entry.measures.length === 0) blockers.push({ kind: 'no_measure', step, hazard });
      entry.measures.forEach((measure, m) => {
        if (measure.description === '') {
          blockers.push({ kind: 'measure_text', step, hazard, measure: m + 1 });
        }
      });
      if (!definition) return;
      const initial = ratedOn(definition, entry.initial);
      const residual = ratedOn(definition, entry.residual);
      if (!initial) blockers.push({ kind: 'rating', step, hazard, which: 'initial' });
      if (!residual) blockers.push({ kind: 'rating', step, hazard, which: 'residual' });
      if (residual?.requiresMeasures && (entry.justification ?? '') === '') {
        blockers.push({ kind: 'justification', step, hazard });
      }
    });
  });
  return blockers;
}

/** The levels of a hazard on a matrix, `null` where a rating is missing or out of it. */
export function taskAnalysisHazardLevels(
  definition: RiskMatrixDefinition | null,
  hazard: Pick<TaskAnalysisHazard, 'initial' | 'residual'>,
): { initial: RiskLevelView | null; residual: RiskLevelView | null } {
  if (!definition) return { initial: null, residual: null };
  return {
    initial: ratedOn(definition, hazard.initial),
    residual: ratedOn(definition, hazard.residual),
  };
}

// ------------------------------------------------------------------ views

export interface TaskAnalysisPerson {
  id: string;
  email: string;
}

export interface TaskAnalysisSite {
  id: string;
  name: string;
  companyName: string;
  timeZone: string;
}

/** The matrix an analysis is rated on: in force on the site while a draft, fixed after. */
export interface TaskAnalysisMatrix {
  matrixId: string;
  versionId: string;
  number: number;
  origin: 'site' | 'tenant';
  definition: RiskMatrixDefinition;
}

export interface TaskAnalysisSummary {
  id: string;
  number: string;
  title: string;
  site: TaskAnalysisSite;
  status: TaskAnalysisStatus;
  steps: number;
  hazards: number;
  updatedAt: string;
}

/** A validated analysis that may be copied (`GET /task-analyses/options`). */
export interface TaskAnalysisCopySource {
  id: string;
  number: string;
  title: string;
  siteName: string;
}

/** `GET /task-analyses/options`: what may be chosen to start an analysis. */
export interface TaskAnalysisOptions {
  sites: TaskAnalysisSite[];
  copySources: TaskAnalysisCopySource[];
}

export interface TaskAnalysisView extends TaskAnalysisSummary {
  team: string;
  content: TaskAnalysisContent;
  matrix: TaskAnalysisMatrix | null;
  blockers: TaskAnalysisBlocker[];
  copiedFrom: { id: string; number: string } | null;
  createdAt: string;
  createdBy: TaskAnalysisPerson;
  submittedAt: string | null;
  submittedBy: TaskAnalysisPerson | null;
  validatedAt: string | null;
  validatedBy: TaskAnalysisPerson | null;
  retiredAt: string | null;
  version: number;
  availableActions: TaskAnalysisAction[];
  /** A draft the caller manages: title, team and content may change. */
  canEdit: boolean;
}

export interface TaskAnalysisHistoryEntry {
  id: string;
  occurredAt: string;
  /** `task_analysis.created`, `task_analysis.validated`… */
  action: string;
  actorEmail: string | null;
  fromStatus: string | null;
  toStatus: string | null;
  reason: string | null;
}

/** Stable reasons carried in `details.reason` of task analysis errors. */
export const TASK_ANALYSIS_ERROR_REASONS = [
  'id_taken',
  'stale_version',
  'site_archived',
  'not_editable',
  'not_copyable',
  'blockers',
  'separation_of_duties',
  'outside_scope',
  'transition_not_allowed',
  'transition_forbidden',
  'reason_required',
] as const;
export type TaskAnalysisErrorReason = (typeof TASK_ANALYSIS_ERROR_REASONS)[number];
