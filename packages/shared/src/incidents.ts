import { z } from 'zod';
import { type FileMediaType, type FileScanStatus } from './files';
import { type IncidentInvestigationRef } from './investigations';
import { clientIdSchema } from './organization';
import { paginationQuerySchema } from './pagination';
import { localDateTimeSchema } from './zoned-time';

/**
 * Incidents (lots P2-02, P2-03). An incident is first a draft, visible to its author
 * alone, that accepts an incomplete input; submitting it requires every field below.
 * It is then reviewed (qualified), possibly investigated, and closed or rejected. Its
 * status changes only through a transition of its state machine (server side).
 */
export const INCIDENT_STATUSES = [
  'DRAFT',
  'SUBMITTED',
  'UNDER_REVIEW',
  'INVESTIGATING',
  'PENDING_CLOSURE',
  'CLOSED',
  'REJECTED',
] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];

/** Statuses where the qualification may still change. */
export const INCIDENT_QUALIFIABLE_STATUSES = ['UNDER_REVIEW', 'INVESTIGATING'] as const;

/** Actions of the incident state machine. */
export const INCIDENT_ACTIONS = [
  'submit',
  'review',
  'reject',
  'investigate',
  'propose_closure',
  'send_back',
  'close',
  'reopen',
] as const;
export type IncidentAction = (typeof INCIDENT_ACTIONS)[number];

/** Actions that need a non-empty reason (the server's table decides; tested equal). */
export const INCIDENT_ACTIONS_REQUIRING_REASON: readonly IncidentAction[] = [
  'reject',
  'send_back',
  'reopen',
];

export const INCIDENT_NUMBER_DEFAULTS = { prefix: 'INC', padding: 4 } as const;

/** Fields a submission requires, in form order. */
export const INCIDENT_REQUIRED_FIELDS = [
  'occurredAtLocal',
  'eventTypeId',
  'severityId',
  'title',
  'description',
] as const;
export type IncidentRequiredField = (typeof INCIDENT_REQUIRED_FIELDS)[number];

const title = z.string().trim().min(1).max(200);
const description = z.string().trim().min(1).max(4000);
const locationDetail = z.string().trim().min(1).max(200);

/**
 * Draft fields. Each one may be left out; `null` empties it. The date and time are those
 * read on a clock of the site (`YYYY-MM-DDTHH:mm`), converted to UTC by the server.
 */
const draftFields = {
  occurredAtLocal: localDateTimeSchema.nullable().optional(),
  eventTypeId: z.uuid().nullable().optional(),
  severityId: z.uuid().nullable().optional(),
  title: title.nullable().optional(),
  description: description.nullable().optional(),
  locationDetail: locationDetail.nullable().optional(),
};

/** `POST /incidents`: a draft on a site. Its number is drawn by the server. */
export const createIncidentSchema = z.strictObject({
  id: clientIdSchema.optional(),
  siteId: z.uuid(),
  ...draftFields,
});
export type CreateIncidentRequest = z.infer<typeof createIncidentSchema>;

/**
 * `PATCH /incidents/:id`: changes a draft, with the version that was read. The status is
 * not a field: it changes only through `POST /incidents/:id/transitions`.
 */
export const updateIncidentSchema = z
  .strictObject({
    version: z.number().int().min(1),
    siteId: z.uuid().optional(),
    ...draftFields,
  })
  .refine((value) => Object.keys(value).length > 1, { message: 'Nothing to change' });
export type UpdateIncidentRequest = z.infer<typeof updateIncidentSchema>;

/**
 * `PUT /incidents/:id/qualification`: the event type confirmed by the reviewer and the
 * actual and potential severities, all three on the same scale as the declaration.
 */
export const incidentQualificationSchema = z.strictObject({
  version: z.number().int().min(1),
  eventTypeId: z.uuid(),
  actualSeverityId: z.uuid(),
  potentialSeverityId: z.uuid(),
});
export type IncidentQualificationRequest = z.infer<typeof incidentQualificationSchema>;

/** `POST /incidents/:id/transitions`. */
export const incidentTransitionSchema = z.strictObject({
  action: z.enum(INCIDENT_ACTIONS),
  version: z.number().int().min(1),
  reason: z.string().trim().min(1).max(2000).optional(),
});
export type IncidentTransitionRequest = z.infer<typeof incidentTransitionSchema>;

export const INCIDENT_SORT_FIELDS = ['number', 'occurredAt', 'createdAt', 'updatedAt'] as const;

export const incidentListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(INCIDENT_STATUSES).optional(),
  siteId: z.uuid().optional(),
  /** Number or title. */
  search: z.string().trim().max(100).optional(),
  /** Only the caller's own incidents (their drafts and what they submitted). */
  mine: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  sort: z.enum(INCIDENT_SORT_FIELDS).default('createdAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
});
export type IncidentListQuery = z.infer<typeof incidentListQuerySchema>;

/** `GET /incidents/reporting-sites`: an active site where the caller may report. */
export interface ReportingSite {
  id: string;
  name: string;
  companyName: string;
  timeZone: string;
}

export interface IncidentClassificationRef {
  id: string;
  code: string;
  labels: Partial<Record<string, string>>;
}

export interface IncidentView {
  id: string;
  number: string;
  status: IncidentStatus;
  siteId: string;
  siteName: string;
  siteTimeZone: string;
  companyId: string;
  companyName: string;
  /** UTC instant; `occurredAtLocal` is the same time on the site's clocks. */
  occurredAt: string | null;
  occurredAtLocal: string | null;
  eventType: IncidentClassificationRef | null;
  severity: IncidentClassificationRef | null;
  title: string | null;
  description: string | null;
  locationDetail: string | null;
  reportedBy: { id: string; email: string };
  version: number;
  createdAt: string;
  updatedAt: string;
  submittedAt: string | null;
  /** Set by the reviewer; the declaration above stays as declared. */
  qualification: IncidentQualificationView | null;
  /** Actions the caller may take now (computed by the server, a courtesy to the screen). */
  availableActions: IncidentAction[];
  /** The caller may change the qualification now. */
  canQualify: boolean;
  /** Required fields still empty; a draft cannot be submitted until this is empty. */
  missingFields: IncidentRequiredField[];
  /** Its investigation (lot P2-05), shown to whoever sees the incident. */
  investigation: IncidentInvestigationRef | null;
  /** The caller may open its investigation now (`investigation:manage`, investigating). */
  canOpenInvestigation: boolean;
}

export interface IncidentQualificationView {
  eventType: IncidentClassificationRef;
  actualSeverity: IncidentClassificationRef;
  potentialSeverity: IncidentClassificationRef;
  qualifiedBy: { id: string; email: string };
  qualifiedAt: string;
}

/** One line of `GET /incidents/:id/history`, read from the audit log. */
export interface IncidentHistoryEntry {
  id: string;
  occurredAt: string;
  /** `incident.created`, `incident.submitted`, `incident.qualified`, `incident.closed`… */
  action: string;
  actorEmail: string | null;
  fromStatus: IncidentStatus | null;
  toStatus: IncidentStatus | null;
  reason: string | null;
}

/** Stable reasons carried in `details.reason` of incident errors. */
export const INCIDENT_ERROR_REASONS = [
  'id_taken',
  'stale_version',
  'not_editable',
  'site_archived',
  'occurred_in_future',
  'nonexistent_local_time',
  'classification_not_applicable',
  'incomplete',
  'transition_not_allowed',
  'transition_forbidden',
  'reason_required',
  'not_qualified',
  'separation_of_duties',
  'too_many_attachments',
  'already_removed',
  'investigation_not_approved',
] as const;
export type IncidentErrorReason = (typeof INCIDENT_ERROR_REASONS)[number];

/** Required fields an incident still lacks (an empty list means it can be submitted). */
export function missingIncidentFields(incident: {
  [K in IncidentRequiredField]: unknown;
}): IncidentRequiredField[] {
  return INCIDENT_REQUIRED_FIELDS.filter(
    (field) => incident[field] === null || incident[field] === undefined,
  );
}

// ---------------------------------------------------------------- attachments (P2-04)

/** Active attachments an incident may carry at most. */
export const INCIDENT_ATTACHMENT_LIMIT = 20;
export const INCIDENT_ATTACHMENT_CAPTION_MAX_LENGTH = 200;
/** Upper bound of the weight a client may declare for the file before it compressed it. */
export const INCIDENT_ATTACHMENT_ORIGINAL_SIZE_LIMIT = 1024 * 1024 * 1024;

/** Text fields sent with the file (multipart): every value arrives as a string. */
export const incidentAttachmentFieldsSchema = z.strictObject({
  /** Identifier chosen by the client, so that a retried upload adds the attachment once. */
  id: clientIdSchema.optional(),
  caption: z
    .string()
    .trim()
    .max(INCIDENT_ATTACHMENT_CAPTION_MAX_LENGTH)
    .transform((value) => (value === '' ? undefined : value))
    .optional(),
  /** Weight of the file the user chose, before the client resized or compressed it. */
  originalSize: z.coerce
    .number()
    .int()
    .min(1)
    .max(INCIDENT_ATTACHMENT_ORIGINAL_SIZE_LIMIT)
    .optional(),
});
export type IncidentAttachmentFields = z.infer<typeof incidentAttachmentFieldsSchema>;

export interface IncidentAttachmentView {
  id: string;
  caption: string | null;
  /** Weight declared by the client before compression; null when it sent the original. */
  originalSizeBytes: number | null;
  file: {
    id: string;
    originalName: string;
    mediaType: FileMediaType;
    /** Weight actually received and stored. */
    sizeBytes: number;
    sha256: string;
    scanStatus: FileScanStatus;
  };
  createdBy: { id: string; email: string };
  /** ISO 8601 UTC, server time. */
  createdAt: string;
  /** Removed attachments stay listed (and downloadable): removal is logical. */
  archivedAt: string | null;
  archivedBy: { id: string; email: string } | null;
  /** Whether the caller may remove it now (the server decides again on removal). */
  canRemove: boolean;
}

/** What the caller may do with the attachments of one incident, and the list. */
export interface IncidentAttachmentList {
  items: IncidentAttachmentView[];
  /** Whether the caller may add one now (state, author, permission, limit). */
  canAdd: boolean;
  limit: number;
}
