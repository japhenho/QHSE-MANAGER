import type { FileErrorReason } from '@qhse/shared';
import type { TFunction } from 'i18next';
import { isApiRequestError } from '../../lib/api';
import { describeError } from '../../lib/errors';

const REASONS = {
  file_missing: 'files.errors.file_missing',
  file_empty: 'files.errors.file_empty',
  file_too_large: 'files.errors.file_too_large',
  file_type_not_allowed: 'files.errors.file_type_not_allowed',
  file_infected: 'files.errors.file_infected',
  id_taken: 'files.errors.id_taken',
  content_hash_required: 'files.errors.content_hash',
  content_hash_mismatch: 'files.errors.content_hash',
} as const satisfies Record<FileErrorReason, string>;

export function fileErrorReason(error: unknown): FileErrorReason | undefined {
  if (!isApiRequestError(error) || error.kind !== 'http') return undefined;
  const reason = (error.apiError?.details as { reason?: unknown } | undefined)?.reason;
  return typeof reason === 'string' && reason in REASONS ? (reason as FileErrorReason) : undefined;
}

/** Translated explanation of a failed upload or download. */
export function describeFileError(error: unknown, t: TFunction): string {
  const reason = fileErrorReason(error);
  if (reason) return t(REASONS[reason]);
  if (isApiRequestError(error) && error.code === 'SERVICE_UNAVAILABLE') {
    return t('files.errors.storage');
  }
  return describeError(error, t);
}
