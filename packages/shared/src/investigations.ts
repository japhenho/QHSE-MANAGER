import { z } from 'zod';
import { type IncidentStatus } from './incidents';
import { clientIdSchema } from './organization';
import { paginationQuerySchema } from './pagination';
import { localDateTimeSchema } from './zoned-time';

/**
 * Investigations (lot P2-05). An investigation is opened on an incident under
 * investigation, one per incident. Its team (a lead and members) records a timeline of
 * the facts, the immediate and root causes, and conclusions; no analysis method is
 * imposed. The lead submits it, an approver approves it or returns it with a reason.
 * Once approved it no longer changes, unless returned while the incident is still under
 * investigation. Its status changes only through a transition (server side).
 */
export const INVESTIGATION_STATUSES = ['IN_PROGRESS', 'SUBMITTED', 'APPROVED'] as const;
export type InvestigationStatus = (typeof INVESTIGATION_STATUSES)[number];

export const INVESTIGATION_ACTIONS = ['submit', 'approve', 'return'] as const;
export type InvestigationAction = (typeof INVESTIGATION_ACTIONS)[number];

/** Actions that need a non-empty reason (the server's table decides; tested equal). */
export const INVESTIGATION_ACTIONS_REQUIRING_REASON: readonly InvestigationAction[] = ['return'];

export const INVESTIGATION_NUMBER_DEFAULTS = { prefix: 'ENQ', padding: 4 } as const;

/** Members besides the lead, at most. */
export const INVESTIGATION_MEMBER_LIMIT = 20;
export const INVESTIGATION_TIMELINE_LIMIT = 100;
export const INVESTIGATION_CAUSE_LIMIT = 50;
export const INVESTIGATION_TEXT_MAX_LENGTH = 1000;
export const INVESTIGATION_CONCLUSIONS_MAX_LENGTH = 8000;

/** Content a submission requires, in form order. */
export const INVESTIGATION_REQUIRED_FIELDS = [
  'timeline',
  'immediateCauses',
  'rootCauses',
  'conclusions',
] as const;
export type InvestigationRequiredField = (typeof INVESTIGATION_REQUIRED_FIELDS)[number];

const text = z.string().trim().min(1).max(INVESTIGATION_TEXT_MAX_LENGTH);

/** A fact, at a time read on a clock of the site (`YYYY-MM-DDTHH:mm`). */
export const investigationTimelineEntrySchema = z.strictObject({
  atLocal: localDateTimeSchema,
  text,
});
export type InvestigationTimelineEntryInput = z.infer<typeof investigationTimelineEntrySchema>;

const memberIds = z
  .array(z.uuid())
  .max(INVESTIGATION_MEMBER_LIMIT)
  .refine((ids) => new Set(ids).size === ids.length, { message: 'A member appears twice' });

const team = { leadId: z.uuid(), memberIds: memberIds.default([]) };
const leadNotMember = (value: { leadId: string; memberIds: string[] }) =>
  !value.memberIds.includes(value.leadId);
const leadNotMemberIssue = { message: 'The lead is not also a member', path: ['memberIds'] };

/** `POST /investigations`: opens the investigation of an incident. */
export const openInvestigationSchema = z
  .strictObject({ id: clientIdSchema.optional(), incidentId: z.uuid(), ...team })
  .refine(leadNotMember, leadNotMemberIssue);
export type OpenInvestigationRequest = z.infer<typeof openInvestigationSchema>;

/** `PUT /investigations/:id/team`: the whole team, with the version that was read. */
export const investigationTeamSchema = z
  .strictObject({ version: z.number().int().min(1), ...team })
  .refine(leadNotMember, leadNotMemberIssue);
export type InvestigationTeamRequest = z.infer<typeof investigationTeamSchema>;

/**
 * `PATCH /investigations/:id`: the content, by its team, while in progress. A list given
 * replaces the stored one; `null` empties the conclusions.
 */
export const updateInvestigationSchema = z
  .strictObject({
    version: z.number().int().min(1),
    timeline: z
      .array(investigationTimelineEntrySchema)
      .max(INVESTIGATION_TIMELINE_LIMIT)
      .optional(),
    immediateCauses: z.array(text).max(INVESTIGATION_CAUSE_LIMIT).optional(),
    rootCauses: z.array(text).max(INVESTIGATION_CAUSE_LIMIT).optional(),
    conclusions: z
      .string()
      .trim()
      .min(1)
      .max(INVESTIGATION_CONCLUSIONS_MAX_LENGTH)
      .nullable()
      .optional(),
  })
  .refine((value) => Object.keys(value).length > 1, { message: 'Nothing to change' });
export type UpdateInvestigationRequest = z.infer<typeof updateInvestigationSchema>;

/** `POST /investigations/:id/transitions`. */
export const investigationTransitionSchema = z.strictObject({
  action: z.enum(INVESTIGATION_ACTIONS),
  version: z.number().int().min(1),
  reason: z.string().trim().min(1).max(2000).optional(),
});
export type InvestigationTransitionRequest = z.infer<typeof investigationTransitionSchema>;

export const INVESTIGATION_SORT_FIELDS = ['number', 'createdAt', 'updatedAt'] as const;

export const investigationListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(INVESTIGATION_STATUSES).optional(),
  /** Number of the investigation or of its incident, or title of the incident. */
  search: z.string().trim().max(100).optional(),
  /** Only those where the caller is the lead or an active member. */
  mine: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  sort: z.enum(INVESTIGATION_SORT_FIELDS).default('createdAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
});
export type InvestigationListQuery = z.infer<typeof investigationListQuerySchema>;

/** `GET /investigations/team-candidates?incidentId=`. */
export const investigationCandidatesQuerySchema = z.strictObject({ incidentId: z.uuid() });

export interface InvestigationPerson {
  id: string;
  email: string;
}

export interface InvestigationTimelineEntry {
  /** UTC instant; `atLocal` is the same time on the site's clocks. */
  at: string;
  atLocal: string;
  text: string;
}

/** The incident, as much as the team needs to work, even outside its scope. */
export interface InvestigationIncidentSummary {
  id: string;
  number: string;
  status: IncidentStatus;
  title: string | null;
  description: string | null;
  occurredAt: string | null;
  occurredAtLocal: string | null;
  siteId: string;
  siteName: string;
  siteTimeZone: string;
  companyName: string;
}

export interface InvestigationView {
  id: string;
  number: string;
  status: InvestigationStatus;
  incident: InvestigationIncidentSummary;
  lead: InvestigationPerson;
  /** Active members, besides the lead. */
  members: InvestigationPerson[];
  timeline: InvestigationTimelineEntry[];
  immediateCauses: string[];
  rootCauses: string[];
  conclusions: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  submittedAt: string | null;
  approvedAt: string | null;
  approvedBy: InvestigationPerson | null;
  /** Actions the caller may take now (computed by the server, a courtesy to the screen). */
  availableActions: InvestigationAction[];
  /** The caller may change the content now (a member of the team, in progress). */
  canEdit: boolean;
  /** The caller may change the team now. */
  canManageTeam: boolean;
  /** Required content still empty; it cannot be submitted until this is empty. */
  missingFields: InvestigationRequiredField[];
}

/** One line of `GET /investigations`. */
export interface InvestigationSummary {
  id: string;
  number: string;
  status: InvestigationStatus;
  incidentId: string;
  incidentNumber: string;
  incidentTitle: string | null;
  siteName: string;
  siteTimeZone: string;
  lead: InvestigationPerson;
  createdAt: string;
  updatedAt: string;
}

/** The investigation of an incident, as its file shows it. */
export interface IncidentInvestigationRef {
  id: string;
  number: string;
  status: InvestigationStatus;
}

/** One line of `GET /investigations/:id/history`, read from the audit log. */
export interface InvestigationHistoryEntry {
  id: string;
  occurredAt: string;
  /** `investigation.opened`, `investigation.team_changed`, `investigation.approved`… */
  action: string;
  actorEmail: string | null;
  fromStatus: InvestigationStatus | null;
  toStatus: InvestigationStatus | null;
  reason: string | null;
}

/** Stable reasons carried in `details.reason` of investigation errors. */
export const INVESTIGATION_ERROR_REASONS = [
  'id_taken',
  'stale_version',
  'incident_not_investigating',
  'investigation_exists',
  'not_editable',
  'user_unavailable',
  'incomplete',
  'nonexistent_local_time',
  'transition_not_allowed',
  'transition_forbidden',
  'reason_required',
  'lead_only',
  'separation_of_duties',
  'incident_moved_on',
] as const;
export type InvestigationErrorReason = (typeof INVESTIGATION_ERROR_REASONS)[number];

/** Required content an investigation still lacks. */
export function missingInvestigationFields(investigation: {
  timeline: readonly unknown[];
  immediateCauses: readonly unknown[];
  rootCauses: readonly unknown[];
  conclusions: string | null;
}): InvestigationRequiredField[] {
  return INVESTIGATION_REQUIRED_FIELDS.filter((field) =>
    field === 'conclusions'
      ? investigation.conclusions === null || investigation.conclusions.trim() === ''
      : investigation[field].length === 0,
  );
}
