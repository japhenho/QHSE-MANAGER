import { z } from 'zod';
import type { LocalizedLabels } from './incident-classification';
import type { IsolationPointView } from './lockout';
import { clientIdSchema } from './organization';
import { paginationQuerySchema } from './pagination';
import type { PermissionKey } from './permissions';
import type { PermitApprovalStep, PermitTypeDefinition } from './permits';
import type { PermitZoneOption, SimopsOverlapView } from './simops';
import { localDateTimeSchema } from './zoned-time';

/**
 * Work permits (lot P3-06, decisions D-05 and D-15 provisional).
 *
 * A permit is requested on a site under a permit type offered there (P3-05). Its draft
 * follows the type's published version; submission fixes that version, whose conditions
 * then apply whatever later versions say. Approvals are recorded one at a time, step after
 * step; the last one makes the permit approved. Activation is possible only while every
 * condition of the version holds at that instant, checked by the server and again by the
 * database. A permit approved, active or suspended whose planned end has passed on the
 * server's clock is expired: that status is derived, never typed, and an expired permit is
 * never active again — a new permit is requested.
 */
export const PERMIT_STATUSES = [
  'DRAFT',
  'SUBMITTED',
  'APPROVED',
  'ACTIVE',
  'SUSPENDED',
  'COMPLETED',
  'CLOSED',
  'REJECTED',
  'EXPIRED',
] as const;
export type PermitStatus = (typeof PERMIT_STATUSES)[number];

/** Statuses kept in the database: `EXPIRED` is derived from the planned end. */
export const PERMIT_STORED_STATUSES = PERMIT_STATUSES.filter(
  (status): status is Exclude<PermitStatus, 'EXPIRED'> => status !== 'EXPIRED',
);

/** Statuses a permit leaves for `EXPIRED` once its planned end has passed. */
export const PERMIT_EXPIRING_STATUSES: readonly PermitStatus[] = [
  'APPROVED',
  'ACTIVE',
  'SUSPENDED',
];

export const PERMIT_ACTIONS = [
  'submit',
  'approve',
  'reject',
  'activate',
  'suspend',
  'resume',
  'extend',
  'complete',
  'close',
] as const;
export type PermitAction = (typeof PERMIT_ACTIONS)[number];
/** Actions that need a reason; compared with the transition table by a test. */
export const PERMIT_ACTIONS_REQUIRING_REASON: readonly PermitAction[] = [
  'reject',
  'suspend',
  'extend',
  'close',
];

/** Number of a permit: `PTW-0001`, drawn by the server. */
export const PERMIT_NUMBER_DEFAULTS = { prefix: 'PTW', padding: 4 } as const;
export const PERMIT_LOCATION_MAX_LENGTH = 200;
export const PERMIT_DESCRIPTION_MAX_LENGTH = 4000;
export const PERMIT_REASON_MAX_LENGTH = 2000;
export const PERMIT_WORKERS_MAX = 30;

/**
 * The status of a permit at an instant: the stored one, or `EXPIRED` once the planned end
 * of an approved, active or suspended permit is reached.
 */
export function permitStatusAt(
  stored: Exclude<PermitStatus, 'EXPIRED'>,
  endsAt: Date | string | null,
  now: Date,
): PermitStatus {
  if (endsAt === null || !PERMIT_EXPIRING_STATUSES.includes(stored)) return stored;
  return new Date(endsAt).getTime() <= now.getTime() ? 'EXPIRED' : stored;
}

const version = z.number().int().min(1);
const reason = z.string().trim().min(1).max(PERMIT_REASON_MAX_LENGTH);
const location = z.string().trim().max(PERMIT_LOCATION_MAX_LENGTH);
const description = z.string().trim().max(PERMIT_DESCRIPTION_MAX_LENGTH);
const workers = z
  .array(z.uuid())
  .max(PERMIT_WORKERS_MAX)
  .refine((ids) => new Set(ids).size === ids.length, 'duplicate worker');

/** What a draft may carry; anything missing is a blocker of the submission. */
const draftFields = {
  location,
  description,
  /** Wall-clock times of the site, `YYYY-MM-DDTHH:mm`; converted by the server. */
  startsAtLocal: localDateTimeSchema.nullable(),
  endsAtLocal: localDateTimeSchema.nullable(),
  /** The person (P3-01) in charge of the work on the site. */
  responsiblePersonId: z.uuid().nullable(),
  /** The people doing the work; each is checked on activation. */
  workerIds: workers,
  /** A task analysis (P3-04) of the site. */
  taskAnalysisId: z.uuid().nullable(),
  /** An active work zone of the site (P3-08). */
  zoneId: z.uuid().nullable(),
};

/** `POST /permits`: a draft on a site, under a type offered there. */
export const createPermitSchema = z.strictObject({
  id: clientIdSchema.optional(),
  siteId: z.uuid(),
  permitTypeId: z.uuid(),
  location: location.default(''),
  description: description.default(''),
  startsAtLocal: draftFields.startsAtLocal.default(null),
  endsAtLocal: draftFields.endsAtLocal.default(null),
  responsiblePersonId: draftFields.responsiblePersonId.default(null),
  workerIds: workers.default([]),
  taskAnalysisId: draftFields.taskAnalysisId.default(null),
  zoneId: draftFields.zoneId.default(null),
});
export type CreatePermitRequest = z.input<typeof createPermitSchema>;
export type CreatePermitValues = z.output<typeof createPermitSchema>;

/** `PATCH /permits/:id`, while a draft: only the fields sent change. */
export const updatePermitSchema = z
  .strictObject({
    version,
    location: draftFields.location.optional(),
    description: draftFields.description.optional(),
    startsAtLocal: draftFields.startsAtLocal.optional(),
    endsAtLocal: draftFields.endsAtLocal.optional(),
    responsiblePersonId: draftFields.responsiblePersonId.optional(),
    workerIds: draftFields.workerIds.optional(),
    taskAnalysisId: draftFields.taskAnalysisId.optional(),
    zoneId: draftFields.zoneId.optional(),
  })
  .refine((value) => Object.keys(value).some((key) => key !== 'version'), {
    message: 'Nothing to change',
  });
export type UpdatePermitRequest = z.infer<typeof updatePermitSchema>;

/**
 * `POST /permits/:id/transitions`. `extend` carries the new end (site time); `activate`
 * the completed inspection of the checklist the type requires, if it requires one.
 */
export const permitTransitionSchema = z
  .strictObject({
    action: z.enum(PERMIT_ACTIONS),
    version,
    reason: reason.optional(),
    endsAtLocal: localDateTimeSchema.optional(),
    inspectionId: z.uuid().optional(),
  })
  .refine((value) => value.action !== 'extend' || value.endsAtLocal !== undefined, {
    message: 'An extension needs its new end',
    path: ['endsAtLocal'],
  })
  .refine((value) => value.action === 'extend' || value.endsAtLocal === undefined, {
    message: 'Only an extension changes the end',
    path: ['endsAtLocal'],
  })
  .refine((value) => value.action === 'activate' || value.inspectionId === undefined, {
    message: 'Only an activation refers to an inspection',
    path: ['inspectionId'],
  });
export type PermitTransitionRequest = z.infer<typeof permitTransitionSchema>;

/** `GET /permits`. */
export const permitListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(PERMIT_STATUSES).optional(),
  siteId: z.uuid().optional(),
  /** Number, location or description. */
  search: z.string().trim().max(100).optional(),
});
export type PermitListQuery = z.infer<typeof permitListQuerySchema>;

/** `GET /permits/options?siteId=`: what a draft on that site may refer to. */
export const permitOptionsQuerySchema = z.strictObject({ siteId: z.uuid() });
export type PermitOptionsQuery = z.infer<typeof permitOptionsQuerySchema>;

// ------------------------------------------------------------------ rules

/** What keeps a draft from being submitted. */
export type PermitBlocker =
  | { kind: 'type_unavailable' }
  | { kind: 'location' }
  /** The site has active zones and none is chosen (P3-08). */
  | { kind: 'zone' }
  | { kind: 'description' }
  | { kind: 'starts_at' }
  | { kind: 'ends_at' }
  | { kind: 'ends_before_start' }
  /** Longer than the type allows, in hours. */
  | { kind: 'too_long'; maxHours: number }
  | { kind: 'responsible' }
  | { kind: 'no_worker' }
  | { kind: 'task_analysis' };

export const PERMIT_BLOCKER_KINDS = [
  'type_unavailable',
  'location',
  'zone',
  'description',
  'starts_at',
  'ends_at',
  'ends_before_start',
  'too_long',
  'responsible',
  'no_worker',
  'task_analysis',
] as const satisfies readonly PermitBlocker['kind'][];

export interface PermitDraftFacts {
  location: string;
  description: string;
  startsAt: Date | string | null;
  endsAt: Date | string | null;
  responsiblePersonId: string | null;
  workerIds: readonly string[];
  taskAnalysisId: string | null;
  zoneId: string | null;
}

const HOUR = 3_600_000;

/**
 * Why a draft cannot be submitted under a version (`null`: the type is no longer offered
 * with a published version on the site), in reading order. `zoneRequired`: the site has
 * at least one active zone.
 */
export function permitBlockers(
  definition: PermitTypeDefinition | null,
  draft: PermitDraftFacts,
  zoneRequired = false,
): PermitBlocker[] {
  const blockers: PermitBlocker[] = [];
  if (!definition) blockers.push({ kind: 'type_unavailable' });
  if (draft.location.trim() === '') blockers.push({ kind: 'location' });
  if (zoneRequired && draft.zoneId === null) blockers.push({ kind: 'zone' });
  if (draft.description.trim() === '') blockers.push({ kind: 'description' });
  if (draft.startsAt === null) blockers.push({ kind: 'starts_at' });
  if (draft.endsAt === null) blockers.push({ kind: 'ends_at' });
  if (draft.startsAt !== null && draft.endsAt !== null) {
    const length = new Date(draft.endsAt).getTime() - new Date(draft.startsAt).getTime();
    if (length <= 0) blockers.push({ kind: 'ends_before_start' });
    else if (definition?.maxDurationHours && length > definition.maxDurationHours * HOUR) {
      blockers.push({ kind: 'too_long', maxHours: definition.maxDurationHours });
    }
  }
  if (draft.responsiblePersonId === null) blockers.push({ kind: 'responsible' });
  if (draft.workerIds.length === 0) blockers.push({ kind: 'no_worker' });
  if (definition?.taskAnalysisRequired && draft.taskAnalysisId === null) {
    blockers.push({ kind: 'task_analysis' });
  }
  return blockers;
}

/**
 * Whether an active permit may be extended to `newEnd`: the type admits one more
 * extension, the end moves later, by no more than the type allows, and not into the past.
 */
export function permitExtensionAllowed(input: {
  definition: PermitTypeDefinition;
  extensionCount: number;
  currentEnd: Date | string;
  newEnd: Date | string;
  now: Date;
}): boolean {
  const { maxCount, maxHours } = input.definition.extensions;
  const current = new Date(input.currentEnd).getTime();
  const next = new Date(input.newEnd).getTime();
  return (
    input.extensionCount < maxCount &&
    maxHours !== null &&
    next > current &&
    next > input.now.getTime() &&
    next - current <= maxHours * HOUR
  );
}

/** An approval already given, as the step-by-step rule reads it. */
export interface PermitApprovalFact {
  stepId: string;
  approverId: string;
}

/**
 * The step waiting for approvals: the first one with fewer approvers than it needs.
 * `null` once every step is complete.
 */
export function pendingApprovalStep(
  steps: readonly PermitApprovalStep[],
  approvals: readonly PermitApprovalFact[],
): { step: PermitApprovalStep; index: number; given: number } | null {
  for (const [index, step] of steps.entries()) {
    const given = approvals.filter((approval) => approval.stepId === step.id).length;
    if (given < step.count) return { step, index, given };
  }
  return null;
}

/**
 * Whether a user may approve (or reject) the pending step without breaking the separation
 * of duties: not the requester, not an approver of another step, and never twice in a
 * step. Without separation, only the last rule holds.
 */
export function approvalConflict(input: {
  userId: string;
  requesterIds: readonly string[];
  separationOfDuties: boolean;
  pendingStepId: string;
  approvals: readonly PermitApprovalFact[];
}): 'requester' | 'other_step' | 'already_approved' | null {
  const mine = input.approvals.filter((approval) => approval.approverId === input.userId);
  if (mine.some((approval) => approval.stepId === input.pendingStepId)) return 'already_approved';
  if (!input.separationOfDuties) return null;
  if (input.requesterIds.includes(input.userId)) return 'requester';
  if (mine.length > 0) return 'other_step';
  return null;
}

/**
 * Conditions checked when a permit is activated or resumed, each with a stable code that
 * is also the refusal reason (`409`, `details.reason`) when it is not met.
 */
export const PERMIT_ACTIVATION_CONDITIONS = [
  /** The planned start is not reached yet. */
  'not_started',
  /** Every performer holds the required qualifications, and is fit, on the site's day. */
  'workers_eligible',
  /** The linked task analysis is validated. */
  'task_analysis_validated',
  /** A completed inspection of the required checklist, after the approval. */
  'checklist_completed',
  /** Every retained isolation point verified (P3-07), when the type requires a lockout. */
  'lockout_verified',
  /** Every overlap in the zone accepted (P3-08), when the permit has a zone. */
  'simops_accepted',
  /** Every performer of a contractor works for a cleared one (P3-12), when the type asks. */
  'contractors_cleared',
] as const;
export type PermitActivationCondition = (typeof PERMIT_ACTIVATION_CONDITIONS)[number];

/** Refusal reason of an unmet condition. */
export const PERMIT_ACTIVATION_REFUSALS: Record<PermitActivationCondition, string> = {
  not_started: 'not_started',
  workers_eligible: 'workers_not_eligible',
  task_analysis_validated: 'task_analysis_not_validated',
  checklist_completed: 'checklist_not_completed',
  lockout_verified: 'lockout_not_verified',
  simops_accepted: 'simops_not_accepted',
  contractors_cleared: 'contractor_not_cleared',
};

/** One performer as the activation sees them. */
export interface PermitWorkerCheck {
  personId: string;
  fit: boolean;
  /** Required qualification types without a valid one on the day. */
  missingTypeIds: string[];
}

/** A condition of the version and whether it holds now. */
export interface PermitConditionCheck {
  condition: PermitActivationCondition;
  met: boolean;
}

// ------------------------------------------------------------------ views

export interface PermitUser {
  id: string;
  email: string;
}

export interface PermitSite {
  id: string;
  name: string;
  companyName: string;
  timeZone: string;
}

export interface PermitPersonRef {
  id: string;
  number: string;
  name: string;
}

export interface PermitTypeRef {
  id: string;
  code: string;
  title: LocalizedLabels;
  /** The version a draft follows (published now), or the one fixed at submission. */
  versionId: string | null;
  versionNumber: number | null;
}

export interface PermitSummary {
  id: string;
  number: string;
  site: PermitSite;
  type: PermitTypeRef;
  location: string;
  status: PermitStatus;
  startsAt: string | null;
  endsAt: string | null;
  updatedAt: string;
}

export interface PermitApprovalView {
  id: string;
  stepId: string;
  /** 1-based. */
  stepNumber: number;
  approver: PermitUser;
  approvedAt: string;
}

export interface PermitApprovalStepView {
  id: string;
  number: number;
  permission: PermissionKey;
  count: number;
  given: number;
}

export interface PermitWorkerView extends PermitPersonRef {
  /** On activation and resumption; `null` otherwise. */
  check: PermitWorkerCheck | null;
}

export interface PermitInspectionOption {
  id: string;
  number: string;
  completedAt: string;
}

/** What activation (or resumption) needs, while the permit is approved or suspended. */
export interface PermitActivationView {
  conditions: PermitConditionCheck[];
  /** Completed inspections of the required checklist that may be referred to. */
  inspections: PermitInspectionOption[];
}

export interface PermitView extends PermitSummary {
  description: string;
  startsAtLocal: string | null;
  endsAtLocal: string | null;
  responsible: PermitPersonRef | null;
  workers: PermitWorkerView[];
  taskAnalysis: { id: string; number: string; title: string; status: string } | null;
  inspection: { id: string; number: string } | null;
  definition: PermitTypeDefinition | null;
  /** Qualification types the version requires, named. */
  requiredQualifications: { id: string; code: string; labels: Partial<LocalizedLabels> }[];
  steps: PermitApprovalStepView[];
  approvals: PermitApprovalView[];
  blockers: PermitBlocker[];
  activation: PermitActivationView | null;
  /** Isolation points (P3-07), in the order of creation. */
  isolationPoints: IsolationPointView[];
  /** Whether the caller may add an isolation point now. */
  canAddIsolationPoint: boolean;
  /** The work zone (P3-08). */
  zone: PermitZoneOption | null;
  /** Other permits of the zone whose period crosses this one, while it is not over. */
  overlaps: SimopsOverlapView[];
  /** Whether the caller may decide about the overlaps now (`permit:simops`). */
  canDecideSimops: boolean;
  extensionCount: number;
  createdAt: string;
  createdBy: PermitUser;
  submittedAt: string | null;
  approvedAt: string | null;
  activatedAt: string | null;
  completedAt: string | null;
  closedAt: string | null;
  version: number;
  availableActions: PermitAction[];
  canEdit: boolean;
}

/** `GET /permits/sites`: sites where the caller requests permits. */
export type PermitSiteOption = PermitSite;

/** `GET /permits/options?siteId=`. */
export interface PermitOptions {
  types: { id: string; code: string; title: LocalizedLabels; versionNumber: number }[];
  people: PermitPersonRef[];
  taskAnalyses: { id: string; number: string; title: string; status: string }[];
  /** Active zones of the site; once there is one, a permit is submitted with a zone. */
  zones: PermitZoneOption[];
}

export interface PermitHistoryEntry {
  id: string;
  occurredAt: string;
  /** `permit.created`, `permit.approval_recorded`… */
  action: string;
  actorEmail: string | null;
  fromStatus: string | null;
  toStatus: string | null;
  reason: string | null;
  stepNumber: number | null;
  /** The isolation point a `permit.isolation_*` entry is about. */
  equipment: string | null;
  /** The other permit a `permit.simops_*` entry is about. */
  otherNumber: string | null;
}

/** Stable reasons carried in `details.reason` of the permit errors. */
export const PERMIT_ERROR_REASONS = [
  'id_taken',
  'stale_version',
  'site_archived',
  'type_unavailable',
  'invalid_reference',
  'invalid_period',
  'nonexistent_local_time',
  'not_editable',
  'blockers',
  'separation_of_duties',
  'extension_refused',
  'not_started',
  'workers_not_eligible',
  'task_analysis_not_validated',
  'checklist_not_completed',
  'lockout_not_verified',
  'simops_not_accepted',
  'contractor_not_cleared',
  'not_overlapping',
  'simops_not_allowed',
  'zone_code_taken',
  'archived',
  'isolation_not_allowed',
  'isolation_not_removed',
  'isolation_points_limit',
  'outside_scope',
  'transition_not_allowed',
  'transition_forbidden',
  'reason_required',
] as const;
export type PermitErrorReason = (typeof PERMIT_ERROR_REASONS)[number];
