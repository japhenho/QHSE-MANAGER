import type { InvestigationErrorReason } from '@qhse/shared';
import type { TFunction } from 'i18next';
import { isApiRequestError } from '../../lib/api';
import { describeAccessError } from '../access/labels';

const REASON_LABELS = {
  id_taken: 'investigations.errors.id_taken',
  stale_version: 'investigations.errors.stale_version',
  incident_not_investigating: 'investigations.errors.incident_not_investigating',
  investigation_exists: 'investigations.errors.investigation_exists',
  not_editable: 'investigations.errors.not_editable',
  user_unavailable: 'investigations.errors.user_unavailable',
  incomplete: 'investigations.errors.incomplete',
  nonexistent_local_time: 'investigations.errors.nonexistent_local_time',
  transition_not_allowed: 'investigations.errors.transition_not_allowed',
  transition_forbidden: 'investigations.errors.transition_forbidden',
  reason_required: 'investigations.errors.reason_required',
  lead_only: 'investigations.errors.lead_only',
  separation_of_duties: 'investigations.errors.separation_of_duties',
  incident_moved_on: 'investigations.errors.incident_moved_on',
} as const satisfies Record<InvestigationErrorReason, string>;

function reasonOf(error: unknown): InvestigationErrorReason | undefined {
  if (!isApiRequestError(error) || error.kind !== 'http') return undefined;
  const reason = (error.apiError?.details as { reason?: unknown } | undefined)?.reason;
  return typeof reason === 'string' && reason in REASON_LABELS
    ? (reason as InvestigationErrorReason)
    : undefined;
}

/** Translated explanation of a failed investigation request. */
export function describeInvestigationError(error: unknown, t: TFunction): string {
  const reason = reasonOf(error);
  if (reason) return t(REASON_LABELS[reason]);
  if (isApiRequestError(error) && error.kind === 'http' && error.status === 400) {
    return t('investigations.invalid');
  }
  return describeAccessError(error, t);
}
