import type { QualificationErrorReason } from '@qhse/shared';
import type { TFunction } from 'i18next';
import { isApiRequestError } from '../../lib/api';
import { describeAccessError } from '../access/labels';

const REASON_LABELS = {
  type_code_taken: 'qualifications.errors.type_code_taken',
  type_archived: 'qualifications.errors.type_archived',
  archived: 'qualifications.errors.archived',
  stale_version: 'qualifications.errors.stale_version',
  id_taken: 'qualifications.errors.id_taken',
  person_archived: 'qualifications.errors.person_archived',
  future_date: 'qualifications.errors.future_date',
  withdrawn: 'qualifications.errors.withdrawn',
  outside_scope: 'qualifications.errors.outside_scope',
  transition_not_allowed: 'qualifications.errors.transition_not_allowed',
  transition_forbidden: 'qualifications.errors.transition_forbidden',
  reason_required: 'qualifications.errors.reason_required',
} as const satisfies Record<QualificationErrorReason, string>;

/** The stable reason a failed qualification or fitness request carries, if any. */
export function qualificationErrorReason(error: unknown): QualificationErrorReason | undefined {
  if (!isApiRequestError(error) || error.kind !== 'http') return undefined;
  const reason = (error.apiError?.details as { reason?: unknown } | undefined)?.reason;
  return typeof reason === 'string' && reason in REASON_LABELS
    ? (reason as QualificationErrorReason)
    : undefined;
}

/** Translated explanation of a failed qualification or fitness request. */
export function describeQualificationError(error: unknown, t: TFunction): string {
  const reason = qualificationErrorReason(error);
  if (reason) return t(REASON_LABELS[reason]);
  if (isApiRequestError(error) && error.kind === 'http' && error.status === 400) {
    return t('qualifications.invalid');
  }
  return describeAccessError(error, t);
}
