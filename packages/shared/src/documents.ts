import { z } from 'zod';
import type { FileMediaType, FileScanStatus } from './files';
import { ARCHIVE_FILTERS, clientIdSchema } from './organization';
import { paginationQuerySchema } from './pagination';
import { addMonths } from './qualifications';

/**
 * Kinds of controlled document. Each kind has its own number sequence per tenant; the
 * default prefix is used the first time a tenant numbers a document of that kind, then
 * the format stored for the tenant applies (ADR 0004 § 2).
 */
export const DOCUMENT_TYPES = ['POLICY', 'PROCEDURE', 'WORK_INSTRUCTION', 'FORM', 'OTHER'] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const DOCUMENT_NUMBER_DEFAULTS: Readonly<
  Record<DocumentType, { prefix: string; padding: number }>
> = {
  POLICY: { prefix: 'POL', padding: 4 },
  PROCEDURE: { prefix: 'PRO', padding: 4 },
  WORK_INSTRUCTION: { prefix: 'INS', padding: 4 },
  FORM: { prefix: 'FOR', padding: 4 },
  OTHER: { prefix: 'DOC', padding: 4 },
};

const title = z.string().trim().min(2).max(200);
/** What changed in this version, written by its author. */
const changeNote = z.string().trim().max(500);

/** `POST /documents`: a numbered document, without content until a version is added. */
export const createDocumentSchema = z.strictObject({
  id: clientIdSchema.optional(),
  type: z.enum(DOCUMENT_TYPES),
  title,
  /** Company the document belongs to. */
  companyId: z.uuid(),
  /** Optional site of that company; without it the document concerns the whole company. */
  siteId: z.uuid().optional(),
});
export type CreateDocumentRequest = z.infer<typeof createDocumentSchema>;

/**
 * Text fields sent with the file in the multipart body of `POST /documents/:id/versions`.
 * Multipart fields are strings: `version` is converted here.
 */
export const addDocumentVersionFieldsSchema = z.strictObject({
  /** Identifier chosen by the client, so that a retried upload adds the version once. */
  id: clientIdSchema.optional(),
  /** Version of the document the client read (optimistic concurrency). */
  version: z.coerce.number().int().min(1),
  changeNote: changeNote.optional(),
});
export type AddDocumentVersionFields = z.infer<typeof addDocumentVersionFieldsSchema>;

export const DOCUMENT_SORT_FIELDS = ['number', 'title', 'createdAt', 'updatedAt'] as const;

/** `workflow=in_progress`: a version is in its circuit; `review=due`: its review is due. */
export const DOCUMENT_WORKFLOW_FILTERS = ['all', 'in_progress'] as const;
export const DOCUMENT_REVIEW_FILTERS = ['all', 'due'] as const;

export const documentListQuerySchema = paginationQuerySchema.extend({
  workflow: z.enum(DOCUMENT_WORKFLOW_FILTERS).default('all'),
  review: z.enum(DOCUMENT_REVIEW_FILTERS).default('all'),
  /** Searches the number and the title. */
  search: z.string().trim().max(100).optional(),
  type: z.enum(DOCUMENT_TYPES).optional(),
  companyId: z.uuid().optional(),
  siteId: z.uuid().optional(),
  status: z.enum(ARCHIVE_FILTERS).default('active'),
  sort: z.enum(DOCUMENT_SORT_FIELDS).default('number'),
  order: z.enum(['asc', 'desc']).default('asc'),
});
export type DocumentListQuery = z.infer<typeof documentListQuerySchema>;

export const documentVersionListQuerySchema = paginationQuerySchema;
export type DocumentVersionListQuery = z.infer<typeof documentVersionListQuerySchema>;

export interface DocumentVersionView {
  id: string;
  /** 1 for the first version, then 2, 3... Attributed by the server. */
  versionNumber: number;
  /** Where the version stands in its validation circuit (lot P3-13). */
  status: DocumentVersionStatus;
  /** Named at submission; null before. */
  reviewer: DocumentPerson | null;
  approver: DocumentPerson | null;
  /** Months between two reviews, chosen at submission; null: no periodic review. */
  reviewIntervalMonths: number | null;
  /** ISO 8601 UTC, when the approval published it. */
  publishedAt: string | null;
  /** Day of the site's calendar (UTC without site) when the next review is due. */
  reviewDueOn: string | null;
  /** What the caller may do with this version now. */
  availableActions: DocumentVersionAction[];
  /** Exactly one version of a document is current once it has any. */
  isCurrent: boolean;
  changeNote: string | null;
  file: {
    id: string;
    originalName: string;
    mediaType: FileMediaType;
    sizeBytes: number;
    sha256: string;
    scanStatus: FileScanStatus;
  };
  createdBy: { id: string; email: string };
  /** ISO 8601 UTC, server time. */
  createdAt: string;
}

export interface DocumentView {
  id: string;
  /** Readable number attributed by the server, e.g. "PRO-0042". Never changes. */
  number: string;
  type: DocumentType;
  title: string;
  companyId: string;
  companyName: string;
  siteId: string | null;
  siteName: string | null;
  /** IANA zone of the site, to show dates where the document applies; null without site. */
  siteTimeZone: string | null;
  version: number;
  currentVersion: DocumentVersionView | null;
  /** The version in its circuit (draft, in review, in approval), for whoever may see it. */
  workingVersion: DocumentVersionView | null;
  /** The current version's review is due (its day reached on the site's calendar). */
  reviewDue: boolean;
  /** The caller is a recipient of the document. */
  isRecipient: boolean;
  /** When the caller acknowledged the current version; null if not (yet). */
  acknowledgedAt: string | null;
  /** The caller may manage the document (new version, recipients, archiving). */
  canManage: boolean;
  createdBy: { id: string; email: string };
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

/** Stable reasons carried in `details.reason` of document errors. */
export const DOCUMENT_ERROR_REASONS = [
  'stale_version',
  'archived',
  'parent_archived',
  'site_not_in_company',
  'outside_scope',
  'id_taken',
  'version_in_progress',
  'invalid_assignee',
  'not_assignee',
  'invalid_recipient',
  'not_recipient',
  'not_current',
  'transition_not_allowed',
  'transition_forbidden',
  'reason_required',
] as const;
export type DocumentErrorReason = (typeof DOCUMENT_ERROR_REASONS)[number];

// ------------------------------------------------------------------ circuit (lot P3-13)

/**
 * A version is written as a draft, checked by a reviewer, then published by an approver;
 * either of them may send it back to its author with a reason. Only a published version
 * becomes current. A draft may be abandoned, with a reason; it keeps its number.
 */
export const DOCUMENT_VERSION_STATUSES = [
  'DRAFT',
  'IN_REVIEW',
  'IN_APPROVAL',
  'PUBLISHED',
  'ABANDONED',
] as const;
export type DocumentVersionStatus = (typeof DOCUMENT_VERSION_STATUSES)[number];

/** The statuses of a version still in its circuit: one at most per document. */
export const DOCUMENT_WORKING_STATUSES: readonly DocumentVersionStatus[] = [
  'DRAFT',
  'IN_REVIEW',
  'IN_APPROVAL',
];

export const DOCUMENT_VERSION_ACTIONS = [
  'submit',
  'review',
  'approve',
  'return',
  'abandon',
] as const;
export type DocumentVersionAction = (typeof DOCUMENT_VERSION_ACTIONS)[number];

/** Actions that require a reason (compared with the server's table by a test). */
export const DOCUMENT_ACTIONS_REQUIRING_REASON: readonly DocumentVersionAction[] = [
  'return',
  'abandon',
];

export const DOCUMENT_REVIEW_INTERVAL_MAX_MONTHS = 60;

export interface DocumentPerson {
  id: string;
  email: string;
}

const reason = z.string().trim().min(3).max(1000);

/**
 * `POST /documents/:id/versions/:versionId/transitions`. `version` is the document's.
 * Submitting names the reviewer and the approver: two people, neither the author.
 */
export const documentVersionTransitionSchema = z
  .strictObject({
    action: z.enum(DOCUMENT_VERSION_ACTIONS),
    version: z.number().int().min(1),
    reason: reason.optional(),
    reviewerId: z.uuid().optional(),
    approverId: z.uuid().optional(),
    reviewIntervalMonths: z
      .number()
      .int()
      .min(1)
      .max(DOCUMENT_REVIEW_INTERVAL_MAX_MONTHS)
      .nullable()
      .optional(),
  })
  .superRefine((body, context) => {
    if (body.action === 'submit') {
      if (!body.reviewerId) {
        context.addIssue({ code: 'custom', path: ['reviewerId'], message: 'Required' });
      }
      if (!body.approverId) {
        context.addIssue({ code: 'custom', path: ['approverId'], message: 'Required' });
      }
      if (body.reviewerId && body.reviewerId === body.approverId) {
        context.addIssue({
          code: 'custom',
          path: ['approverId'],
          message: 'The approver is not the reviewer',
        });
      }
    } else if (
      body.reviewerId !== undefined ||
      body.approverId !== undefined ||
      body.reviewIntervalMonths !== undefined
    ) {
      context.addIssue({
        code: 'custom',
        path: ['action'],
        message: 'Only a submission names its reviewer and approver',
      });
    }
  });
export type DocumentVersionTransitionRequest = z.infer<typeof documentVersionTransitionSchema>;

/**
 * The day the next review is due: the day of publication on the site's calendar plus the
 * interval (end of month when needed); null without periodic review.
 */
export function documentReviewDueOn(
  publishedOn: string,
  reviewIntervalMonths: number | null,
): string | null {
  return reviewIntervalMonths === null ? null : addMonths(publishedOn, reviewIntervalMonths);
}

/** The review is due once its day is reached on the site's calendar. */
export function isDocumentReviewDue(reviewDueOn: string | null, today: string): boolean {
  return reviewDueOn !== null && reviewDueOn <= today;
}

/** `GET /documents/:id/candidates?role=`: who may review or approve, or receive it. */
export const DOCUMENT_CANDIDATE_ROLES = ['approver', 'recipient'] as const;
export type DocumentCandidateRole = (typeof DOCUMENT_CANDIDATE_ROLES)[number];
export const documentCandidateQuerySchema = z.strictObject({
  role: z.enum(DOCUMENT_CANDIDATE_ROLES),
});
export type DocumentCandidateQuery = z.infer<typeof documentCandidateQuerySchema>;

// ------------------------------------------------------------------ distribution

export const DOCUMENT_RECIPIENTS_MAX_PER_REQUEST = 100;

/** `POST /documents/:id/recipients`: accounts the document is distributed to. */
export const addDocumentRecipientsSchema = z.strictObject({
  userIds: z.array(z.uuid()).min(1).max(DOCUMENT_RECIPIENTS_MAX_PER_REQUEST),
});
export type AddDocumentRecipientsRequest = z.infer<typeof addDocumentRecipientsSchema>;

/** `POST /documents/:id/acknowledgements`: the caller has read this (current) version. */
export const acknowledgeDocumentSchema = z.strictObject({
  versionId: z.uuid(),
});
export type AcknowledgeDocumentRequest = z.infer<typeof acknowledgeDocumentSchema>;

export interface DocumentRecipientView {
  user: DocumentPerson;
  addedAt: string;
  addedBy: DocumentPerson;
  /** When they acknowledged the current version; null if not (yet) or no current version. */
  acknowledgedAt: string | null;
}

export interface DocumentRecipientsView {
  /** The version the acknowledgements are about; null before any publication. */
  currentVersionId: string | null;
  currentVersionNumber: number | null;
  recipients: DocumentRecipientView[];
  acknowledged: number;
}

/** `GET /documents/reading-list`: current versions the caller has still to acknowledge. */
export interface DocumentReadingItem {
  documentId: string;
  number: string;
  title: string;
  versionId: string;
  versionNumber: number;
  publishedAt: string;
}

/** An event of the document's history, read from the audit log. */
export interface DocumentHistoryEntry {
  id: string;
  occurredAt: string;
  action: string;
  actorEmail: string | null;
  fromStatus: string | null;
  toStatus: string | null;
  reason: string | null;
  /** The version concerned, for a version event. */
  versionNumber: number | null;
  /** The account concerned, for a distribution event. */
  userEmail: string | null;
}
