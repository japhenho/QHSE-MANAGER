import { z } from 'zod';
import { calendarDateSchema } from './capa';
import { clientIdSchema } from './organization';
import { paginationQuerySchema } from './pagination';
import { periodSchema, WORKED_HOURS_MAX, WORKED_HOURS_REASON_MAX_LENGTH } from './worked-hours';

/**
 * Contractors (lot P3-12, decisions D-11 and D-17 provisional, option A): the register of
 * the companies working for the tenant, their prequalification, the documents required of
 * them with their validity, their people and their hours. Contractors have no account:
 * the tenant enters everything. A contractor belongs to the tenant, not to a site.
 */

// ------------------------------------------------------------------ prequalification

export const CONTRACTOR_STATUSES = ['PENDING', 'QUALIFIED', 'SUSPENDED', 'REJECTED'] as const;
export type ContractorStatus = (typeof CONTRACTOR_STATUSES)[number];

/**
 * `qualify` (pending → qualified) needs every required document valid on the day;
 * `reject`, `suspend` and `reinstate` need a reason; `reopen` sends a rejected contractor
 * back to prequalification.
 */
export const CONTRACTOR_ACTIONS = ['qualify', 'reject', 'suspend', 'reinstate', 'reopen'] as const;
export type ContractorAction = (typeof CONTRACTOR_ACTIONS)[number];

export const CONTRACTOR_ACTIONS_REQUIRING_REASON: readonly ContractorAction[] = [
  'reject',
  'suspend',
  'reinstate',
];

/** `SST-0001`: numbered by the server, in a sequence of the tenant. */
export const CONTRACTOR_NUMBER_DEFAULTS = { prefix: 'SST', padding: 4 } as const;
export const CONTRACTOR_NAME_MAX_LENGTH = 200;
export const CONTRACTOR_ACTIVITY_MAX_LENGTH = 500;
export const CONTRACTOR_DOCUMENT_TITLE_MAX_LENGTH = 200;
export const CONTRACTOR_REASON_MAX_LENGTH = 2000;
/** At most this many documents, withdrawn ones included, per contractor. */
export const CONTRACTOR_DOCUMENTS_MAX = 50;
/** A document is "expiring" this many days before the end of its validity. */
export const CONTRACTOR_DOCUMENT_SOON_DAYS = 30;

const name = z.string().trim().min(1).max(CONTRACTOR_NAME_MAX_LENGTH);
const activity = z.string().trim().max(CONTRACTOR_ACTIVITY_MAX_LENGTH);
const title = z.string().trim().min(1).max(CONTRACTOR_DOCUMENT_TITLE_MAX_LENGTH);
const reason = z.string().trim().min(1).max(CONTRACTOR_REASON_MAX_LENGTH);
const version = z.number().int().min(1);

/** `POST /contractors`: a new contractor starts pending. */
export const createContractorSchema = z.strictObject({
  id: clientIdSchema.optional(),
  name,
  activity: activity.default(''),
});
export type CreateContractorRequest = z.input<typeof createContractorSchema>;

/** `PATCH /contractors/:id`. */
export const updateContractorSchema = z
  .strictObject({ version, name: name.optional(), activity: activity.optional() })
  .refine((value) => Object.keys(value).length > 1, { message: 'Nothing to change' });
export type UpdateContractorRequest = z.infer<typeof updateContractorSchema>;

/** `POST /contractors/:id/transitions`. */
export const contractorTransitionSchema = z.strictObject({
  action: z.enum(CONTRACTOR_ACTIONS),
  version,
  reason: reason.optional(),
});
export type ContractorTransitionRequest = z.infer<typeof contractorTransitionSchema>;

/** What the register shows first. `flagged`: not qualified or a required document lacking. */
export const CONTRACTOR_STANDING_FILTERS = ['all', 'flagged', 'cleared'] as const;
export type ContractorStandingFilter = (typeof CONTRACTOR_STANDING_FILTERS)[number];

/** `GET /contractors`. */
export const contractorListQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().max(100).optional(),
  status: z.enum(CONTRACTOR_STATUSES).optional(),
  standing: z.enum(CONTRACTOR_STANDING_FILTERS).default('all'),
});
export type ContractorListQuery = z.infer<typeof contractorListQuerySchema>;

// ------------------------------------------------------------------ documents

/** `POST /contractors/:id/documents`: a document asked of the contractor. */
export const createContractorDocumentSchema = z.strictObject({
  id: clientIdSchema.optional(),
  title,
  /** Only a required document weighs on the prequalification and the permits. */
  required: z.boolean(),
});
export type CreateContractorDocumentRequest = z.infer<typeof createContractorDocumentSchema>;

/** `PATCH /contractors/:id/documents/:documentId`. */
export const updateContractorDocumentSchema = z
  .strictObject({ version, title: title.optional(), required: z.boolean().optional() })
  .refine((value) => Object.keys(value).length > 1, { message: 'Nothing to change' });
export type UpdateContractorDocumentRequest = z.infer<typeof updateContractorDocumentSchema>;

/** `POST /contractors/:id/documents/:documentId/withdraw`: no longer asked. */
export const withdrawContractorDocumentSchema = z.strictObject({ version, reason });
export type WithdrawContractorDocumentRequest = z.infer<typeof withdrawContractorDocumentSchema>;

/**
 * `POST /contractors/:id/documents/:documentId/files` (multipart: `file` and these
 * fields). The last file received is the one in force; `validUntil` is its last valid
 * day, absent when it does not expire.
 */
export const contractorDocumentFileFieldsSchema = z.strictObject({
  id: clientIdSchema.optional(),
  validUntil: calendarDateSchema.optional(),
});
export type ContractorDocumentFileFields = z.infer<typeof contractorDocumentFileFieldsSchema>;

export const CONTRACTOR_DOCUMENT_STATES = ['valid', 'expiring', 'expired', 'missing'] as const;
export type ContractorDocumentState = (typeof CONTRACTOR_DOCUMENT_STATES)[number];

/** Adds days to a day of the calendar. */
function addDays(value: string, days: number): string {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * The state of a document on `today` (a day of the calendar): `missing` without a file,
 * `expired` once its last valid day is past, `expiring` within
 * `CONTRACTOR_DOCUMENT_SOON_DAYS` days of it.
 */
export function contractorDocumentState(
  current: { validUntil: string | null } | null,
  today: string,
): ContractorDocumentState {
  if (current === null) return 'missing';
  if (current.validUntil === null) return 'valid';
  if (current.validUntil < today) return 'expired';
  if (current.validUntil <= addDays(today, CONTRACTOR_DOCUMENT_SOON_DAYS)) return 'expiring';
  return 'valid';
}

export const CONTRACTOR_FLAGS = ['not_qualified', 'document_missing', 'document_expired'] as const;
export type ContractorFlag = (typeof CONTRACTOR_FLAGS)[number];

export interface ContractorStandingInput {
  status: ContractorStatus;
  documents: {
    required: boolean;
    withdrawn: boolean;
    current: { validUntil: string | null } | null;
  }[];
}

/**
 * Whether the contractor may work on `today`: qualified, and every required document
 * still asked has a file valid on the day. `flags` says what is wrong, in a fixed order.
 */
export function contractorStanding(
  input: ContractorStandingInput,
  today: string,
): { cleared: boolean; flags: ContractorFlag[] } {
  const states = input.documents
    .filter((document) => document.required && !document.withdrawn)
    .map((document) => contractorDocumentState(document.current, today));
  const flags: ContractorFlag[] = [];
  if (input.status !== 'QUALIFIED') flags.push('not_qualified');
  if (states.includes('missing')) flags.push('document_missing');
  if (states.includes('expired')) flags.push('document_expired');
  return { cleared: flags.length === 0, flags };
}

/** What qualifying waits for: the required documents missing or expired on the day. */
export function contractorQualificationBlockers(
  input: Pick<ContractorStandingInput, 'documents'>,
  today: string,
): ContractorFlag[] {
  return contractorStanding({ ...input, status: 'QUALIFIED' }, today).flags;
}

// ------------------------------------------------------------------ hours

/**
 * `PUT /worked-hours/contractor-entries`: the hours of one contractor on a site and a
 * month. From its first detail, the month's "contractors" hours are their sum.
 */
export const contractorHoursEntrySchema = z.strictObject({
  siteId: z.uuid(),
  period: periodSchema,
  contractorId: z.uuid(),
  hours: z.number().int().min(0).max(WORKED_HOURS_MAX),
  version: z.number().int().positive().nullable(),
  reason: z.string().trim().min(1).max(WORKED_HOURS_REASON_MAX_LENGTH).optional(),
});
export type ContractorHoursEntryRequest = z.infer<typeof contractorHoursEntrySchema>;

/** `GET /worked-hours/contractors?siteId=&year=`. */
export const contractorHoursQuerySchema = z.object({
  siteId: z.uuid(),
  year: z.coerce.number().int().min(2000).max(2100),
});
export type ContractorHoursQuery = z.infer<typeof contractorHoursQuerySchema>;

// ------------------------------------------------------------------ views

export interface ContractorRef {
  id: string;
  number: string;
  name: string;
}

export interface ContractorSummary extends ContractorRef {
  activity: string;
  status: ContractorStatus;
  /** Computed on the latest day in force on the tenant's sites. */
  cleared: boolean;
  flags: ContractorFlag[];
  updatedAt: string;
}

export interface ContractorDocumentFileView {
  id: string;
  fileName: string;
  sizeBytes: number;
  validUntil: string | null;
  receivedAt: string;
  receivedByEmail: string | null;
}

export interface ContractorDocumentView {
  id: string;
  title: string;
  required: boolean;
  state: ContractorDocumentState;
  /** The file in force (the last received), and the earlier ones. */
  current: ContractorDocumentFileView | null;
  earlier: ContractorDocumentFileView[];
  withdrawnAt: string | null;
  withdrawalReason: string | null;
  version: number;
}

export interface ContractorView extends ContractorSummary {
  /** The day the standing is computed on. */
  today: string;
  /** When the status last changed, with its reason if any. */
  statusChangedAt: string | null;
  statusReason: string | null;
  qualifiedOn: string | null;
  documents: ContractorDocumentView[];
  version: number;
  createdAt: string;
  availableActions: ContractorAction[];
  /** `contractor:manage` on the whole tenant. */
  canManage: boolean;
}

/** An event of the contractor's history, read from the audit log. */
export interface ContractorHistoryEntry {
  id: string;
  occurredAt: string;
  action: string;
  actorEmail: string | null;
  fromStatus: string | null;
  toStatus: string | null;
  reason: string | null;
  /** The document concerned, for a document event. */
  documentTitle: string | null;
}

/** `GET /contractors/options`: contractors a person or hours may be attached to. */
export interface ContractorOption extends ContractorRef {
  status: ContractorStatus;
}

export interface ContractorHoursCell {
  period: string;
  /** `null`: not entered, which is not zero. */
  hours: number | null;
  version: number | null;
}

export interface ContractorHoursRow {
  contractor: ContractorRef;
  periods: ContractorHoursCell[];
  /** The year's hours; `null` when no month was entered. */
  total: number | null;
}

export interface ContractorHoursView {
  siteId: string;
  year: number;
  rows: ContractorHoursRow[];
  /** The "contractors" hours of each month, as the worked hours hold them. */
  aggregate: ContractorHoursCell[];
  /** Months with a detail: their aggregate is the sum of the details. */
  detailedPeriods: string[];
  validatedPeriods: string[];
  futurePeriods: string[];
  canManage: boolean;
  canValidate: boolean;
  /** Contractors that may receive hours (not rejected), when the caller manages them. */
  available: ContractorOption[];
}

/** Stable reasons carried in `details.reason` of contractor errors. */
export const CONTRACTOR_ERROR_REASONS = [
  'id_taken',
  'stale_version',
  'not_editable',
  'documents_incomplete',
  'too_many_documents',
  'document_withdrawn',
  'contractor_unavailable',
  'contractor_detail_entered',
  'transition_not_allowed',
  'transition_forbidden',
  'reason_required',
] as const;
export type ContractorErrorReason = (typeof CONTRACTOR_ERROR_REASONS)[number];
