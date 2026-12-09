import { z } from 'zod';
import { calendarDateSchema } from './capa';
import type { ChecklistDefinition, ChecklistLabels } from './checklist';
import { clientIdSchema } from './organization';
import { paginationQuerySchema } from './pagination';

/**
 * Internal audits (lot P3-09). An audit is planned on a site for a day of the site's
 * calendar, from a published checklist template (its grid), with a team: a lead auditor
 * and members. The audits of a year are the annual programme. Starting the audit freezes
 * the template's published version; the team records findings, classified, attached to a
 * point of the grid or to the audit as a whole, then the lead writes the conclusion and
 * completes it. Completed, the audit is read-only; a manager closes it. Its findings stay
 * sources of corrective actions, closed or not.
 *
 * Separation of duties, settable per site: unless the site allows it, nobody whose person
 * record (lot P3-01) works on the audited site is on the team.
 */
export const AUDIT_STATUSES = [
  'PLANNED',
  'IN_PROGRESS',
  'COMPLETED',
  'CLOSED',
  'CANCELLED',
] as const;
export type AuditStatus = (typeof AUDIT_STATUSES)[number];

export const AUDIT_ACTIONS = ['start', 'complete', 'close', 'cancel'] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];
export const AUDIT_ACTIONS_REQUIRING_REASON: readonly AuditAction[] = ['cancel'];

export const AUDIT_FINDING_CLASSES = [
  'MAJOR_NONCONFORMITY',
  'MINOR_NONCONFORMITY',
  'OBSERVATION',
  'STRENGTH',
] as const;
export type AuditFindingClass = (typeof AUDIT_FINDING_CLASSES)[number];

/** A strength calls for no action: it is not a source of corrective actions. */
export const AUDIT_FINDING_ACTIONABLE: readonly AuditFindingClass[] = [
  'MAJOR_NONCONFORMITY',
  'MINOR_NONCONFORMITY',
  'OBSERVATION',
];

export const AUDIT_NUMBER_DEFAULTS = { prefix: 'AUD', padding: 4 } as const;
export const AUDIT_TITLE_MAX_LENGTH = 200;
export const AUDIT_SCOPE_MAX_LENGTH = 2000;
export const AUDIT_CONCLUSION_MAX_LENGTH = 4000;
export const AUDIT_REASON_MAX_LENGTH = 2000;
export const AUDIT_FINDING_TEXT_MAX_LENGTH = 2000;
export const AUDIT_REQUIREMENT_MAX_LENGTH = 300;
/** Members of a team besides the lead. */
export const AUDIT_MEMBERS_LIMIT = 10;
/** Findings an audit may carry at most, withdrawn ones included. */
export const AUDIT_FINDINGS_LIMIT = 200;
/** Years an annual programme may be asked for. */
export const AUDIT_YEAR_MIN = 2000;
export const AUDIT_YEAR_MAX = 2100;

/** What still prevents completing an audit. */
export type AuditBlocker = { kind: 'conclusion' };

/** Empty when the audit can be completed. */
export function auditBlockers(audit: { conclusion: string | null }): AuditBlocker[] {
  return audit.conclusion !== null && audit.conclusion.trim() !== ''
    ? []
    : [{ kind: 'conclusion' }];
}

/**
 * The auditors who would audit their own site: those whose person record works on the
 * audited site, unless the site allows it. Accounts without a person record are taken as
 * independent.
 */
export function dependentAuditors(
  auditorIds: readonly string[],
  personSites: ReadonlyMap<string, string>,
  site: { id: string; auditOwnSiteAllowed: boolean },
): string[] {
  if (site.auditOwnSiteAllowed) return [];
  return [...new Set(auditorIds)].filter((id) => personSites.get(id) === site.id);
}

// ------------------------------------------------------------------ requests

const version = z.number().int().min(1);
const text = (max: number) => z.string().trim().min(1).max(max);
/** Text that may be cleared: empty means none. */
const clearableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === '' ? null : value))
    .nullable();
const optionalText = (max: number) => clearableText(max).default(null);
const members = z
  .array(z.uuid())
  .max(AUDIT_MEMBERS_LIMIT)
  .refine((ids) => new Set(ids).size === ids.length, { message: 'A member is listed twice' });

/** `POST /audits`: an audit planned on a site from a published template, with its team. */
export const createAuditSchema = z
  .strictObject({
    id: clientIdSchema.optional(),
    siteId: z.uuid(),
    templateId: z.uuid(),
    title: text(AUDIT_TITLE_MAX_LENGTH),
    scope: text(AUDIT_SCOPE_MAX_LENGTH),
    plannedDate: calendarDateSchema,
    leadAuditorId: z.uuid(),
    memberIds: members.default([]),
  })
  .refine((value) => !value.memberIds.includes(value.leadAuditorId), {
    message: 'The lead auditor is not also a member',
    path: ['memberIds'],
  });
export type CreateAuditRequest = z.input<typeof createAuditSchema>;

/** `PATCH /audits/:id`: what a planned audit may change. */
export const updateAuditSchema = z
  .strictObject({
    version,
    title: text(AUDIT_TITLE_MAX_LENGTH).optional(),
    scope: text(AUDIT_SCOPE_MAX_LENGTH).optional(),
    plannedDate: calendarDateSchema.optional(),
    leadAuditorId: z.uuid().optional(),
    memberIds: members.optional(),
  })
  .refine(
    (value) =>
      value.title !== undefined ||
      value.scope !== undefined ||
      value.plannedDate !== undefined ||
      value.leadAuditorId !== undefined ||
      value.memberIds !== undefined,
    { message: 'Change at least one field' },
  );
export type UpdateAuditRequest = z.infer<typeof updateAuditSchema>;

export const auditTransitionSchema = z.strictObject({
  action: z.enum(AUDIT_ACTIONS),
  version,
  reason: text(AUDIT_REASON_MAX_LENGTH).optional(),
});
export type AuditTransitionRequest = z.infer<typeof auditTransitionSchema>;

/** `PUT /audits/:id/conclusion`: the lead's conclusion, while the audit is in progress. */
export const auditConclusionSchema = z.strictObject({
  version,
  conclusion: optionalText(AUDIT_CONCLUSION_MAX_LENGTH),
});
export type AuditConclusionRequest = z.input<typeof auditConclusionSchema>;

/** `POST /audits/:id/findings`: a finding of the team, while the audit is in progress. */
export const createAuditFindingSchema = z.strictObject({
  id: clientIdSchema.optional(),
  classification: z.enum(AUDIT_FINDING_CLASSES),
  /** A point of the frozen grid, or null for the audit as a whole. */
  pointId: z.uuid().nullable().default(null),
  description: text(AUDIT_FINDING_TEXT_MAX_LENGTH),
  /** The requirement concerned (a clause, a procedure), if any. */
  requirement: optionalText(AUDIT_REQUIREMENT_MAX_LENGTH),
});
export type CreateAuditFindingRequest = z.input<typeof createAuditFindingSchema>;

/** `PATCH /audits/:id/findings/:findingId`. */
export const updateAuditFindingSchema = z
  .strictObject({
    version,
    classification: z.enum(AUDIT_FINDING_CLASSES).optional(),
    pointId: z.uuid().nullable().optional(),
    description: text(AUDIT_FINDING_TEXT_MAX_LENGTH).optional(),
    requirement: clearableText(AUDIT_REQUIREMENT_MAX_LENGTH).optional(),
  })
  .refine(
    (value) =>
      value.classification !== undefined ||
      value.pointId !== undefined ||
      value.description !== undefined ||
      value.requirement !== undefined,
    { message: 'Change at least one field' },
  );
export type UpdateAuditFindingRequest = z.input<typeof updateAuditFindingSchema>;

/** `POST /audits/:id/findings/:findingId/withdraw`. */
export const withdrawAuditFindingSchema = z.strictObject({ version });
export type WithdrawAuditFindingRequest = z.infer<typeof withdrawAuditFindingSchema>;

const flag = z
  .enum(['true', 'false'])
  .transform((value) => value === 'true')
  .optional();

export const auditListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(AUDIT_STATUSES).optional(),
  siteId: z.uuid().optional(),
  /** The annual programme: audits planned in that year. */
  year: z.coerce.number().int().min(AUDIT_YEAR_MIN).max(AUDIT_YEAR_MAX).optional(),
  /** Only those of whose team the caller is. */
  mine: flag,
  search: z.string().trim().max(100).optional(),
});
export type AuditListQuery = z.infer<typeof auditListQuerySchema>;

export const auditPlanningQuerySchema = z.strictObject({ siteId: z.uuid() });

// ------------------------------------------------------------------ views

export interface AuditPerson {
  id: string;
  email: string;
}

export interface AuditSite {
  id: string;
  name: string;
  companyName: string;
  timeZone: string;
}

export interface AuditTemplateRef {
  id: string;
  number: string;
  title: ChecklistLabels;
}

/** An account that may be on the team of an audit of a site. */
export interface AuditCandidate extends AuditPerson {
  /** False when the person record works on the site and the site forbids it. */
  independent: boolean;
}

/** What may be chosen to plan an audit on a site. */
export interface AuditPlanningOptions {
  templates: (AuditTemplateRef & { versionNumber: number; points: number })[];
  auditors: AuditCandidate[];
  auditOwnSiteAllowed: boolean;
}

export interface AuditSummary {
  id: string;
  number: string;
  status: AuditStatus;
  title: string;
  site: AuditSite;
  template: AuditTemplateRef;
  lead: AuditPerson;
  /** Day of the site's calendar, `YYYY-MM-DD`. */
  plannedDate: string;
  /** Findings not withdrawn, by class. */
  findings: Record<AuditFindingClass, number>;
  updatedAt: string;
}

export interface AuditFindingView {
  id: string;
  /** `AUD-0001-1`: the audit's number and the finding's rank; never changes. */
  reference: string;
  classification: AuditFindingClass;
  /** The point of the frozen grid, with its position (1-based), or null. */
  pointId: string | null;
  section: number | null;
  point: number | null;
  description: string;
  requirement: string | null;
  version: number;
  createdBy: AuditPerson;
  createdAt: string;
  withdrawnAt: string | null;
  /** May be the source of a corrective action: not withdrawn, audit completed, not a strength. */
  actionable: boolean;
}

export interface AuditView extends AuditSummary {
  version: number;
  scope: string;
  members: AuditPerson[];
  conclusion: string | null;
  createdAt: string;
  createdBy: string;
  startedAt: string | null;
  completedAt: string | null;
  closedAt: string | null;
  cancelledAt: string | null;
  /** The frozen version once started; before, the version that would be used now. */
  checklist: { versionId: string; versionNumber: number; definition: ChecklistDefinition } | null;
  findingList: AuditFindingView[];
  blockers: AuditBlocker[];
  availableActions: AuditAction[];
  /** Whether the caller records findings now: on the team, while in progress. */
  canRecord: boolean;
  /** Whether the caller writes the conclusion now: the lead, while in progress. */
  canConclude: boolean;
  /** Whether the caller may change the plan: planned, manager. */
  canEdit: boolean;
}

export interface AuditHistoryEntry {
  id: string;
  occurredAt: string;
  action: string;
  actorEmail: string | null;
  fromStatus: AuditStatus | null;
  toStatus: AuditStatus | null;
  reason: string | null;
  /** The finding concerned, for the events of a finding. */
  findingReference: string | null;
}

/** Stable reasons in `details.reason` of the errors of the audit routes. */
export const AUDIT_ERROR_REASONS = [
  'id_taken',
  'stale_version',
  'site_archived',
  'date_in_past',
  'template_unavailable',
  'auditor_not_eligible',
  'auditor_not_independent',
  'not_editable',
  'not_recordable',
  'not_on_team',
  'not_lead_auditor',
  'unknown_point',
  'too_many_findings',
  'already_withdrawn',
  'audit_incomplete',
  'transition_not_allowed',
  'transition_forbidden',
  'reason_required',
] as const;
export type AuditErrorReason = (typeof AUDIT_ERROR_REASONS)[number];
