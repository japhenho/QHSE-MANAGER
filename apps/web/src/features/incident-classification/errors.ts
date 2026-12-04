import type { ClassificationErrorReason } from '@qhse/shared';
import type { TFunction } from 'i18next';
import { isApiRequestError } from '../../lib/api';
import { describeAccessError } from '../access/labels';

const REASON_LABELS = {
  code_taken: 'incidentClassification.errors.code_taken',
  id_taken: 'incidentClassification.errors.id_taken',
  stale_version: 'incidentClassification.errors.stale_version',
  site_archived: 'incidentClassification.errors.site_archived',
  outside_scope: 'incidentClassification.errors.outside_scope',
} as const satisfies Record<ClassificationErrorReason, string>;

export function classificationErrorReason(error: unknown): ClassificationErrorReason | undefined {
  if (!isApiRequestError(error) || error.kind !== 'http') return undefined;
  const reason = (error.apiError?.details as { reason?: unknown } | undefined)?.reason;
  return typeof reason === 'string' && reason in REASON_LABELS
    ? (reason as ClassificationErrorReason)
    : undefined;
}

/** Translated explanation of a failed classification request. */
export function describeClassificationError(error: unknown, t: TFunction): string {
  const reason = classificationErrorReason(error);
  if (reason) return t(REASON_LABELS[reason]);
  if (isApiRequestError(error) && error.kind === 'http' && error.status === 400) {
    return t('incidentClassification.invalid');
  }
  return describeAccessError(error, t);
}
