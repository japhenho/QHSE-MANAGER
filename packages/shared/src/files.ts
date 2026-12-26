import { z } from 'zod';
import { clientIdSchema } from './organization';
import { paginationQuerySchema } from './pagination';

/**
 * File types the platform knows how to recognise from their content (magic bytes).
 * The type of a file is never taken from its name nor from what the browser declares:
 * a type without a reliable signature (plain text, CSV) cannot be accepted. Each
 * deployment narrows this list with `FILE_ALLOWED_TYPES`.
 */
export const FILE_MEDIA_TYPES = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
} as const;
export type FileMediaType = keyof typeof FILE_MEDIA_TYPES;
export const FILE_MEDIA_TYPE_LIST = Object.keys(FILE_MEDIA_TYPES) as FileMediaType[];

export function isFileMediaType(value: string): value is FileMediaType {
  return Object.hasOwn(FILE_MEDIA_TYPES, value);
}

/** Absolute upper bound of an upload, whatever the configuration (100 MiB). */
export const FILE_MAX_BYTES_LIMIT = 100 * 1024 * 1024;
/** Longest original name kept, in characters. */
export const FILE_NAME_MAX_LENGTH = 200;

/** Antivirus analysis of a stored file. No scanner is configured by default. */
export const FILE_SCAN_STATUSES = ['NOT_SCANNED', 'CLEAN'] as const;
export type FileScanStatus = (typeof FILE_SCAN_STATUSES)[number];

/** Text fields sent with the file in the multipart body of `POST /files`. */
export const uploadFileFieldsSchema = z.strictObject({
  /** Identifier chosen by the client, so that a retried upload is stored only once. */
  id: clientIdSchema.optional(),
});
export type UploadFileFields = z.infer<typeof uploadFileFieldsSchema>;

export const fileListQuerySchema = paginationQuerySchema;
export type FileListQuery = z.infer<typeof fileListQuerySchema>;

export interface FileView {
  id: string;
  /** Name given by the person who uploaded it, cleaned; never used to store or serve it. */
  originalName: string;
  /** Type recognised from the content. */
  mediaType: FileMediaType;
  sizeBytes: number;
  /** SHA-256 of the content, hexadecimal. */
  sha256: string;
  scanStatus: FileScanStatus;
  uploadedBy: { id: string; email: string };
  createdAt: string;
}

/** What the server accepts, so that the web can warn before sending. */
export interface FilePolicy {
  maxBytes: number;
  allowedTypes: FileMediaType[];
  /** True when an antivirus analyses every upload. */
  scanEnabled: boolean;
}

/** Short-lived download link, valid without any other credential. */
export interface FileDownloadLink {
  url: string;
  expiresAt: string;
}

/**
 * Header announcing the SHA-256 of an uploaded file (ADR 0012, § 4), 64 lowercase or
 * uppercase hexadecimal characters. The routes that attach a photo to a record compare it
 * with the content received: a difference stores nothing (`422` `content_hash_mismatch`).
 * Optional for the web; required for a write sent by a field device.
 */
export const CONTENT_SHA256_HEADER = 'X-Content-SHA256';
export const CONTENT_SHA256_PATTERN = /^[0-9a-fA-F]{64}$/;

export const FILE_ERROR_REASONS = [
  'file_missing',
  'file_empty',
  'file_too_large',
  'file_type_not_allowed',
  'file_infected',
  'id_taken',
  'content_hash_required',
  'content_hash_mismatch',
] as const;
export type FileErrorReason = (typeof FILE_ERROR_REASONS)[number];
