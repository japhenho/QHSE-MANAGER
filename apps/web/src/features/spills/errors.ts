import type { SpillErrorReason } from '@qhse/shared';
import type { TFunction } from 'i18next';
import { isApiRequestError } from '../../lib/api';
import { describeAccessError } from '../access/labels';

const REASON_LABELS = {
  containment_measures_missing: 'spills.errors.containment_measures_missing',
  cleanup_measures_missing: 'spills.errors.cleanup_measures_missing',
  recovered_quantity_missing: 'spills.errors.recovered_quantity_missing',
  stale_version: 'spills.errors.stale_version',
  id_taken: 'spills.errors.id_taken',
  not_editable: 'spills.errors.not_editable',
  future_date: 'spills.errors.future_date',
  nonexistent_local_time: 'spills.errors.nonexistent_local_time',
  site_archived: 'spills.errors.site_archived',
  invalid_reference: 'spills.errors.invalid_reference',
  outside_scope: 'spills.errors.outside_scope',
  transition_not_allowed: 'spills.errors.transition_not_allowed',
  transition_forbidden: 'spills.errors.transition_forbidden',
  reason_required: 'spills.errors.reason_required',
  already_removed: 'spills.errors.already_removed',
  too_many_attachments: 'spills.errors.too_many_attachments',
} as const satisfies Record<SpillErrorReason, string>;

/** The spill's own reason of a failed request, if it carries one. */
export function spillErrorReason(error: unknown): SpillErrorReason | undefined {
  if (!isApiRequestError(error) || error.kind !== 'http') return undefined;
  const reason = (error.apiError?.details as { reason?: unknown } | undefined)?.reason;
  return typeof reason === 'string' && reason in REASON_LABELS
    ? (reason as SpillErrorReason)
    : undefined;
}

/** Translated explanation of a failed spill request. */
export function describeSpillError(error: unknown, t: TFunction): string {
  const reason = spillErrorReason(error);
  if (reason) return t(REASON_LABELS[reason]);
  if (isApiRequestError(error) && error.kind === 'http' && error.status === 400) {
    return t('spills.invalid');
  }
  return describeAccessError(error, t);
}
