import { z } from 'zod';
import { clientIdSchema } from './organization';
import { paginationQuerySchema } from './pagination';
import { localDateTimeSchema } from './zoned-time';

/**
 * Incident reporting (lot P2-02). An incident is first a draft, visible to its author
 * alone, that accepts an incomplete input; submitting it requires every field below.
 * Its status changes only through a transition of its state machine (server side).
 */
export const INCIDENT_STATUSES = ['DRAFT', 'SUBMITTED'] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];

/** Actions of the incident state machine, in this lot. */
export const INCIDENT_ACTIONS = ['submit'] as const;
export type IncidentAction = (typeof INCIDENT_ACTIONS)[number];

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
  /** Actions the caller may take now (computed by the server, a courtesy to the screen). */
  availableActions: IncidentAction[];
  /** Required fields still empty; a draft cannot be submitted until this is empty. */
  missingFields: IncidentRequiredField[];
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
