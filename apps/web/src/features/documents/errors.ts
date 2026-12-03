import type { DocumentErrorReason } from '@qhse/shared';
import type { TFunction } from 'i18next';
import { isApiRequestError } from '../../lib/api';
import { describeAccessError } from '../access/labels';
import { describeFileError, fileErrorReason } from '../files/errors';

const REASON_LABELS = {
  stale_version: 'documents.errors.stale_version',
  archived: 'documents.errors.archived',
  parent_archived: 'documents.errors.parent_archived',
  site_not_in_company: 'documents.errors.site_not_in_company',
  outside_scope: 'access.errors.outside_scope',
  id_taken: 'documents.errors.id_taken',
} as const satisfies Record<DocumentErrorReason, string>;

export function documentErrorReason(error: unknown): DocumentErrorReason | undefined {
  if (!isApiRequestError(error) || error.kind !== 'http') return undefined;
  const reason = (error.apiError?.details as { reason?: unknown } | undefined)?.reason;
  return typeof reason === 'string' && reason in REASON_LABELS
    ? (reason as DocumentErrorReason)
    : undefined;
}

/** Translated explanation of a failed document request (file checks included). */
export function describeDocumentError(error: unknown, t: TFunction): string {
  const reason = documentErrorReason(error);
  if (reason) return t(REASON_LABELS[reason]);
  if (
    fileErrorReason(error) ||
    (isApiRequestError(error) && error.code === 'SERVICE_UNAVAILABLE')
  ) {
    return describeFileError(error, t);
  }
  if (isApiRequestError(error) && error.kind === 'http' && error.status === 400) {
    return t('documents.invalid');
  }
  return describeAccessError(error, t);
}
