import { z } from 'zod';
import { calendarDateSchema } from './capa';
import { type LocalizedLabels, localizedLabelsSchema } from './incident-classification';
import { ARCHIVE_FILTERS, clientIdSchema } from './organization';
import { paginationQuerySchema } from './pagination';
import { addMonths, qualificationTypeCodeSchema } from './qualifications';

/**
 * Personal protective equipment (lot P3-11).
 *
 * The catalogue lists the articles of the tenant, each with a lifespan in months (or
 * none: the article is not renewed on a date). An issue records that a person received
 * an article, in a size, on a day of their site's calendar; its renewal is due the same
 * day `lifespan` months later. An issue is never deleted: the article comes back
 * (returned) or is declared lost, with a reason, once.
 */
export const PPE_ISSUE_STATUSES = ['ISSUED', 'RETURNED', 'LOST'] as const;
export type PpeIssueStatus = (typeof PPE_ISSUE_STATUSES)[number];

export const PPE_ISSUE_ACTIONS = ['return', 'declare_lost'] as const;
export type PpeIssueAction = (typeof PPE_ISSUE_ACTIONS)[number];
/** Actions that need a reason; compared with the transition table by a test. */
export const PPE_ISSUE_ACTIONS_REQUIRING_REASON: readonly PpeIssueAction[] = ['declare_lost'];

/** Where an issue stands as to its renewal, on a given day of its site. */
export const PPE_RENEWAL_STATES = ['NOT_RENEWED', 'UP_TO_DATE', 'DUE_SOON', 'DUE'] as const;
export type PpeRenewalState = (typeof PPE_RENEWAL_STATES)[number];

/** Filters of the issue list on renewal: `due` (date reached), `soon` (reached or within the window). */
export const PPE_RENEWAL_FILTERS = ['due', 'soon'] as const;
export type PpeRenewalFilter = (typeof PPE_RENEWAL_FILTERS)[number];

/** Number of an issue: `EPI-00001`, drawn by the server. */
export const PPE_ISSUE_NUMBER_DEFAULTS = { prefix: 'EPI', padding: 5 } as const;
export const PPE_LIFESPAN_MAX_MONTHS = 120;
export const PPE_SIZE_MAX_LENGTH = 40;
export const PPE_REASON_MAX_LENGTH = 2000;
/** Days before its date when a renewal is announced as coming. */
export const PPE_RENEWAL_WINDOW_DAYS = 30;
/** Articles listed at most; a tenant keeps a short catalogue. */
export const PPE_ITEMS_LIMIT = 500;

const version = z.number().int().min(1);
const lifespanMonths = z.number().int().min(1).max(PPE_LIFESPAN_MAX_MONTHS);

/** `POST /ppe-items`. `lifespanMonths: null`: the article is not renewed on a date. */
export const createPpeItemSchema = z.strictObject({
  id: clientIdSchema.optional(),
  code: qualificationTypeCodeSchema,
  labels: localizedLabelsSchema,
  lifespanMonths: lifespanMonths.nullable(),
});
export type CreatePpeItemRequest = z.infer<typeof createPpeItemSchema>;

/**
 * `PATCH /ppe-items/:id`: the code never changes. A new lifespan applies to the next
 * issues; those made keep the date computed when they were made.
 */
export const updatePpeItemSchema = z
  .strictObject({
    version,
    labels: localizedLabelsSchema.optional(),
    lifespanMonths: lifespanMonths.nullable().optional(),
  })
  .refine((value) => value.labels !== undefined || value.lifespanMonths !== undefined, {
    message: 'Nothing to change',
  });
export type UpdatePpeItemRequest = z.infer<typeof updatePpeItemSchema>;

/** `GET /ppe-items`. */
export const ppeItemListQuerySchema = z.strictObject({
  status: z.enum(ARCHIVE_FILTERS).default('active'),
});
export type PpeItemListQuery = z.infer<typeof ppeItemListQuerySchema>;

/** `POST /ppe-issues`: an article to a person, on a day of the person's site. */
export const createPpeIssueSchema = z.strictObject({
  id: clientIdSchema.optional(),
  personId: z.uuid(),
  itemId: z.uuid(),
  size: z.string().trim().min(1).max(PPE_SIZE_MAX_LENGTH).nullable(),
  issuedOn: calendarDateSchema,
});
export type CreatePpeIssueRequest = z.infer<typeof createPpeIssueSchema>;

/** `GET /ppe-issues`. */
export const ppeIssueListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(PPE_ISSUE_STATUSES).optional(),
  siteId: z.uuid().optional(),
  personId: z.uuid().optional(),
  itemId: z.uuid().optional(),
  renewal: z.enum(PPE_RENEWAL_FILTERS).optional(),
});
export type PpeIssueListQuery = z.infer<typeof ppeIssueListQuerySchema>;

/** `GET /ppe-issues/options`: with a site, its people may be chosen. */
export const ppeIssueOptionsQuerySchema = z.strictObject({
  siteId: z.uuid().optional(),
});
export type PpeIssueOptionsQuery = z.infer<typeof ppeIssueOptionsQuerySchema>;

/** `POST /ppe-issues/:id/transitions`: the day it came back or was lost. */
export const ppeIssueTransitionSchema = z.strictObject({
  action: z.enum(PPE_ISSUE_ACTIONS),
  version,
  on: calendarDateSchema,
  reason: z.string().trim().min(1).max(PPE_REASON_MAX_LENGTH).optional(),
});
export type PpeIssueTransitionRequest = z.infer<typeof ppeIssueTransitionSchema>;

// ------------------------------------------------------------------ rules

/** The renewal date of an issue: `lifespan` months after it; none without a lifespan. */
export function ppeDueOn(issuedOn: string, lifespanMonths: number | null): string | null {
  return lifespanMonths === null ? null : addMonths(issuedOn, lifespanMonths);
}

/** The same day `days` later (or earlier when negative), `YYYY-MM-DD`. */
export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** The last renewal date announced as coming on `today`. */
export function ppeRenewalHorizon(today: string): string {
  return addDays(today, PPE_RENEWAL_WINDOW_DAYS);
}

/**
 * Where an issue stands on `today` (its site's calendar). Only an article still held is
 * renewed: returned or lost, it has no state. Due from its date included.
 */
export function ppeRenewalState(
  issue: { status: PpeIssueStatus; dueOn: string | null },
  today: string,
): PpeRenewalState | null {
  if (issue.status !== 'ISSUED') return null;
  if (issue.dueOn === null) return 'NOT_RENEWED';
  if (issue.dueOn <= today) return 'DUE';
  if (issue.dueOn <= ppeRenewalHorizon(today)) return 'DUE_SOON';
  return 'UP_TO_DATE';
}

// ------------------------------------------------------------------ views

export interface PpeUser {
  id: string;
  email: string;
}

export interface PpeItemView {
  id: string;
  code: string;
  labels: Partial<LocalizedLabels>;
  lifespanMonths: number | null;
  version: number;
  createdAt: string;
  archivedAt: string | null;
}

export interface PpeItemList {
  items: PpeItemView[];
  /** Whether the caller may configure the catalogue (`ppe-item:manage`). */
  canManage: boolean;
}

export interface PpeSite {
  id: string;
  name: string;
  companyName: string;
  timeZone: string;
}

export interface PpePerson {
  id: string;
  number: string;
  lastName: string;
  firstName: string;
  archived: boolean;
}

/** `GET /ppe-issues/options`. */
export interface PpeIssueOptions {
  /** Active sites where the caller issues articles. */
  sites: PpeSite[];
  /** Active articles; empty without a site. */
  items: PpeItemView[];
  /** Active people of the site asked for; empty without one. */
  people: PpePerson[];
  /** Today on the site asked for; null without one. */
  today: string | null;
}

export interface PpeIssueSummary {
  id: string;
  number: string;
  person: PpePerson;
  item: { id: string; code: string; labels: Partial<LocalizedLabels> };
  site: PpeSite;
  size: string | null;
  issuedOn: string;
  dueOn: string | null;
  status: PpeIssueStatus;
  /** Null once returned or lost. */
  renewal: PpeRenewalState | null;
}

export interface PpeIssueView extends PpeIssueSummary {
  /** Today on the site's calendar: the day the renewal state is about. */
  today: string;
  returnedOn: string | null;
  lostOn: string | null;
  lossReason: string | null;
  /** Who recorded the return or the loss, and when. */
  closedAt: string | null;
  closedBy: PpeUser | null;
  createdAt: string;
  createdBy: PpeUser;
  version: number;
  availableActions: PpeIssueAction[];
}

/** Stable reasons carried in `details.reason` of PPE errors. */
export const PPE_ERROR_REASONS = [
  'item_code_taken',
  'item_archived',
  'archived',
  'site_archived',
  'person_archived',
  'stale_version',
  'id_taken',
  'date_in_future',
  'date_before_issue',
  'outside_scope',
  'transition_not_allowed',
  'transition_forbidden',
  'reason_required',
] as const;
export type PpeErrorReason = (typeof PPE_ERROR_REASONS)[number];

/** One line of an issue's history, read from the audit log. */
export interface PpeIssueHistoryEntry {
  id: string;
  occurredAt: string;
  action: string;
  actorEmail: string | null;
  fromStatus: string | null;
  toStatus: string | null;
  reason: string | null;
}
