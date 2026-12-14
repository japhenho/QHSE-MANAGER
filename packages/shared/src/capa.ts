import { z } from 'zod';
import type { FileMediaType, FileScanStatus } from './files';
import { incidentAttachmentFieldsSchema } from './incidents';
import { clientIdSchema } from './organization';
import { paginationQuerySchema } from './pagination';
import { utcToZonedLocal } from './zoned-time';

/**
 * Corrective and preventive actions — CAPA (lot P2-06). An action is located on a site,
 * has an owner and a due date, and may come from a source (an incident or a risk), named
 * by a pair (type, identifier) that the source's own module validates. Its status
 * changes only through a transition (server side): it is started and completed by its
 * owner, its effectiveness is verified by someone else, then it is closed (P2-07).
 * `COMPLETED` means "done, awaiting verification".
 */
export const CAPA_STATUSES = [
  'OPEN',
  'IN_PROGRESS',
  'COMPLETED',
  'VERIFIED',
  'CLOSED',
  'CANCELLED',
] as const;
export type CapaStatus = (typeof CAPA_STATUSES)[number];

/** Statuses in which an action is still to be done: only those can be late. */
export const CAPA_PENDING_STATUSES: readonly CapaStatus[] = ['OPEN', 'IN_PROGRESS'];

/** Statuses in which the content, the assignment and the evidence may still change. */
export const CAPA_EDITABLE_STATUSES: readonly CapaStatus[] = ['OPEN', 'IN_PROGRESS'];

export const CAPA_ACTIONS = [
  'start',
  'complete',
  'verify_effective',
  'verify_ineffective',
  'close',
  'cancel',
  'reopen',
] as const;
export type CapaAction = (typeof CAPA_ACTIONS)[number];

/**
 * Actions that need a non-empty reason (the server's table decides; tested equal). For
 * `complete` it is the report of what was done; for a verification, what was observed.
 */
export const CAPA_ACTIONS_REQUIRING_REASON: readonly CapaAction[] = [
  'complete',
  'verify_effective',
  'verify_ineffective',
  'cancel',
  'reopen',
];

/** Rules of a site for its critical actions; each strict unless the site relaxes it. */
export interface CapaSiteRules {
  capaClosureWithoutEvidenceAllowed: boolean;
  capaClosureWithoutVerificationAllowed: boolean;
}

/** What an action must have before it is closed (master prompt 5.3): only critical ones. */
export interface CapaRequirements {
  /** At least one active piece of evidence, before completion and closure. */
  evidence: boolean;
  /** An effectiveness verification recorded by someone else than the owner. */
  verification: boolean;
}

export function capaRequirements(priority: CapaPriority, rules: CapaSiteRules): CapaRequirements {
  const critical = priority === 'CRITICAL';
  return {
    evidence: critical && !rules.capaClosureWithoutEvidenceAllowed,
    verification: critical && !rules.capaClosureWithoutVerificationAllowed,
  };
}

export const CAPA_TYPES = ['CORRECTIVE', 'PREVENTIVE'] as const;
export type CapaType = (typeof CAPA_TYPES)[number];

/** From the least to the most urgent. */
export const CAPA_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
export type CapaPriority = (typeof CAPA_PRIORITIES)[number];

/** Kinds of record an action may come from. */
export const CAPA_SOURCE_TYPES = [
  'INCIDENT',
  'RISK',
  'INSPECTION_FINDING',
  'AUDIT_FINDING',
  'EQUIPMENT_CHECK',
  'SPILL',
  'EMISSION_READING',
] as const;
export type CapaSourceType = (typeof CAPA_SOURCE_TYPES)[number];

export const CAPA_NUMBER_DEFAULTS = { prefix: 'ACT', padding: 4 } as const;
export const CAPA_TITLE_MAX_LENGTH = 200;
export const CAPA_DESCRIPTION_MAX_LENGTH = 4000;
export const CAPA_REASON_MAX_LENGTH = 2000;

const CALENDAR_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function isCalendarDate(value: string): boolean {
  const match = CALENDAR_PATTERN.exec(value);
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number) as [number, number, number];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/** A day of the calendar, `YYYY-MM-DD`, without time or zone. */
export const calendarDateSchema = z
  .string()
  .regex(CALENDAR_PATTERN, 'must look like YYYY-MM-DD')
  .refine(isCalendarDate, 'is not a valid date');

/** The day it is at an instant on the clocks of a time zone, `YYYY-MM-DD`. */
export function todayIn(timeZone: string, now: Date): string {
  return utcToZonedLocal(now, timeZone).slice(0, 10);
}

/**
 * An action is late when it is still to be done and its due date is over on the
 * clocks of its site: due on the 10th, it is late from midnight of the 11th, site time.
 */
export function isOverdue(
  action: { status: CapaStatus; dueDate: string },
  timeZone: string,
  now: Date,
): boolean {
  return CAPA_PENDING_STATUSES.includes(action.status) && action.dueDate < todayIn(timeZone, now);
}

const title = z.string().trim().min(1).max(CAPA_TITLE_MAX_LENGTH);
const description = z.string().trim().min(1).max(CAPA_DESCRIPTION_MAX_LENGTH);
const reason = z.string().trim().min(1).max(CAPA_REASON_MAX_LENGTH);

/**
 * `POST /capa`. An action from a source takes the site of the source: `siteId` is then
 * left out. A standalone action names its site.
 */
export const createCapaSchema = z
  .strictObject({
    id: clientIdSchema.optional(),
    type: z.enum(CAPA_TYPES),
    priority: z.enum(CAPA_PRIORITIES),
    title,
    description: description.optional(),
    siteId: z.uuid().optional(),
    source: z.strictObject({ type: z.enum(CAPA_SOURCE_TYPES), id: z.uuid() }).optional(),
    ownerId: z.uuid(),
    dueDate: calendarDateSchema,
  })
  .refine((value) => (value.siteId === undefined) !== (value.source === undefined), {
    message: 'Give the site of a standalone action, or the source of the action, not both',
    path: ['siteId'],
  });
export type CreateCapaRequest = z.infer<typeof createCapaSchema>;

/** `PATCH /capa/:id`: what describes the action, with the version that was read. */
export const updateCapaSchema = z
  .strictObject({
    version: z.number().int().min(1),
    type: z.enum(CAPA_TYPES).optional(),
    priority: z.enum(CAPA_PRIORITIES).optional(),
    title: title.optional(),
    description: description.nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 1, { message: 'Nothing to change' });
export type UpdateCapaRequest = z.infer<typeof updateCapaSchema>;

/** `PUT /capa/:id/assignment`: owner and due date, changed only with a reason. */
export const capaAssignmentSchema = z.strictObject({
  version: z.number().int().min(1),
  ownerId: z.uuid(),
  dueDate: calendarDateSchema,
  reason,
});
export type CapaAssignmentRequest = z.infer<typeof capaAssignmentSchema>;

/** `POST /capa/:id/transitions`. */
export const capaTransitionSchema = z.strictObject({
  action: z.enum(CAPA_ACTIONS),
  version: z.number().int().min(1),
  reason: reason.optional(),
});
export type CapaTransitionRequest = z.infer<typeof capaTransitionSchema>;

export const CAPA_SORT_FIELDS = ['number', 'dueDate', 'priority', 'createdAt'] as const;

const flag = z
  .enum(['true', 'false'])
  .transform((value) => value === 'true')
  .optional();

export const capaListQuerySchema = paginationQuerySchema
  .extend({
    status: z.enum(CAPA_STATUSES).optional(),
    priority: z.enum(CAPA_PRIORITIES).optional(),
    siteId: z.uuid().optional(),
    /** Only the late ones (computed by the server on each site's clocks). */
    overdue: flag,
    /** Only those the caller owns. */
    mine: flag,
    /** Only those still open or in progress. */
    active: flag,
    sourceType: z.enum(CAPA_SOURCE_TYPES).optional(),
    sourceId: z.uuid().optional(),
    /** Number or title. */
    search: z.string().trim().max(100).optional(),
    sort: z.enum(CAPA_SORT_FIELDS).default('dueDate'),
    order: z.enum(['asc', 'desc']).default('asc'),
  })
  .refine((value) => (value.sourceType === undefined) === (value.sourceId === undefined), {
    message: 'Filter on a source with both its type and its identifier',
    path: ['sourceId'],
  });
export type CapaListQuery = z.infer<typeof capaListQuerySchema>;

/** `GET /capa/owner-candidates?siteId=`. */
export const capaCandidatesQuerySchema = z.strictObject({ siteId: z.uuid() });

export interface CapaPerson {
  id: string;
  email: string;
}

export interface CapaSource {
  type: CapaSourceType;
  id: string;
  /** The source's business number (e.g. `INC-0001`), which never changes. */
  reference: string;
}

/** One line of `GET /capa`. */
export interface CapaSummary {
  id: string;
  number: string;
  status: CapaStatus;
  type: CapaType;
  priority: CapaPriority;
  title: string;
  siteId: string;
  siteName: string;
  siteTimeZone: string;
  owner: CapaPerson;
  dueDate: string;
  /** Computed by the server at the time of the request. */
  overdue: boolean;
  source: CapaSource | null;
  createdAt: string;
  updatedAt: string;
}

export interface CapaView extends CapaSummary {
  description: string | null;
  companyName: string;
  createdBy: CapaPerson;
  startedAt: string | null;
  /** When the owner declared it done (cleared when it goes back to work). */
  completedAt: string | null;
  /** The effectiveness verification in force, if any (cleared when it goes back). */
  verification: { by: CapaPerson; at: string } | null;
  closedAt: string | null;
  /** What this action needs before closure, from its priority and its site's rules. */
  requirements: CapaRequirements;
  /** Active pieces of evidence. */
  evidenceCount: number;
  version: number;
  /** Actions the caller may take now (computed by the server, a courtesy to the screen). */
  availableActions: CapaAction[];
  /** The caller may change the description, the owner and the due date. */
  canManage: boolean;
}

// ---------------------------------------------------------------- evidence (P2-07)

/** Active pieces of evidence an action may carry at most. */
export const CAPA_EVIDENCE_LIMIT = 20;

/** Text fields sent with an evidence file (multipart): the same as an incident's. */
export const capaEvidenceFieldsSchema = incidentAttachmentFieldsSchema;
export type CapaEvidenceFields = z.infer<typeof capaEvidenceFieldsSchema>;

export interface CapaEvidenceView {
  id: string;
  caption: string | null;
  /** Weight declared by the client before compression; null when it sent the original. */
  originalSizeBytes: number | null;
  file: {
    id: string;
    originalName: string;
    mediaType: FileMediaType;
    sizeBytes: number;
    sha256: string;
    scanStatus: FileScanStatus;
  };
  createdBy: CapaPerson;
  createdAt: string;
  /** Removed evidence stays listed (and downloadable): removal is logical. */
  archivedAt: string | null;
  archivedBy: CapaPerson | null;
  canRemove: boolean;
}

export interface CapaEvidenceList {
  items: CapaEvidenceView[];
  /** Whether the caller may add one now (status, owner or manager, limit). */
  canAdd: boolean;
  limit: number;
}

/** One site where the caller may create actions (`GET /capa/creation-sites`). */
export interface CapaSite {
  id: string;
  name: string;
  companyName: string;
  timeZone: string;
}

/** One line of `GET /capa/:id/history`, read from the audit log. */
export interface CapaHistoryEntry {
  id: string;
  occurredAt: string;
  /** `capa.created`, `capa.reassigned`, `capa.started`, `capa.evidence_added`… */
  action: string;
  actorEmail: string | null;
  fromStatus: CapaStatus | null;
  toStatus: CapaStatus | null;
  reason: string | null;
}

/** Stable reasons carried in `details.reason` of CAPA errors. */
export const CAPA_ERROR_REASONS = [
  'id_taken',
  'stale_version',
  'site_archived',
  'source_closed',
  'owner_unavailable',
  'due_date_past',
  'transition_not_allowed',
  'transition_forbidden',
  'reason_required',
  'owner_only',
  'not_editable',
  'evidence_required',
  'verification_required',
  'verifier_is_owner',
  'too_many_evidence',
  'already_removed',
] as const;
export type CapaErrorReason = (typeof CAPA_ERROR_REASONS)[number];
