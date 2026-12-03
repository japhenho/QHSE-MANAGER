import { z } from 'zod';
import type { FileMediaType, FileScanStatus } from './files';
import { ARCHIVE_FILTERS, clientIdSchema } from './organization';
import { paginationQuerySchema } from './pagination';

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

export const documentListQuerySchema = paginationQuerySchema.extend({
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
] as const;
export type DocumentErrorReason = (typeof DOCUMENT_ERROR_REASONS)[number];
