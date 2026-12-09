import type { PermitActivationCondition, PermitBlocker, PermitErrorReason } from '@qhse/shared';
import type { TFunction } from 'i18next';
import { isApiRequestError } from '../../lib/api';
import { describeAccessError } from '../access/labels';

const REASON_LABELS = {
  id_taken: 'permits.errors.id_taken',
  stale_version: 'permits.errors.stale_version',
  site_archived: 'permits.errors.site_archived',
  type_unavailable: 'permits.errors.type_unavailable',
  invalid_reference: 'permits.errors.invalid_reference',
  invalid_period: 'permits.errors.invalid_period',
  nonexistent_local_time: 'permits.errors.nonexistent_local_time',
  not_editable: 'permits.errors.not_editable',
  blockers: 'permits.errors.blockers',
  separation_of_duties: 'permits.errors.separation_of_duties',
  extension_refused: 'permits.errors.extension_refused',
  not_started: 'permits.errors.not_started',
  workers_not_eligible: 'permits.errors.workers_not_eligible',
  task_analysis_not_validated: 'permits.errors.task_analysis_not_validated',
  checklist_not_completed: 'permits.errors.checklist_not_completed',
  lockout_not_verified: 'permits.errors.lockout_not_verified',
  simops_not_accepted: 'permits.errors.simops_not_accepted',
  contractor_not_cleared: 'permits.errors.contractor_not_cleared',
  not_overlapping: 'permits.errors.not_overlapping',
  simops_not_allowed: 'permits.errors.simops_not_allowed',
  zone_code_taken: 'permits.errors.zone_code_taken',
  archived: 'permits.errors.archived',
  isolation_not_allowed: 'permits.errors.isolation_not_allowed',
  isolation_not_removed: 'permits.errors.isolation_not_removed',
  isolation_points_limit: 'permits.errors.isolation_points_limit',
  outside_scope: 'permits.errors.outside_scope',
  transition_not_allowed: 'permits.errors.transition_not_allowed',
  transition_forbidden: 'permits.errors.transition_forbidden',
  reason_required: 'permits.errors.reason_required',
} as const satisfies Record<PermitErrorReason, string>;

/** Translated explanation of a failed permit request. */
export function describePermitError(error: unknown, t: TFunction): string {
  if (isApiRequestError(error) && error.kind === 'http') {
    const reason = (error.apiError?.details as { reason?: unknown } | undefined)?.reason;
    if (typeof reason === 'string' && reason in REASON_LABELS) {
      return t(REASON_LABELS[reason as PermitErrorReason]);
    }
    if (error.status === 400) return t('permits.invalid');
  }
  return describeAccessError(error, t);
}

/** What keeps a draft from being submitted, in words. */
export function describePermitBlocker(blocker: PermitBlocker, t: TFunction): string {
  if (blocker.kind === 'too_long') {
    return t('permits.blockers.too_long', { hours: blocker.maxHours });
  }
  return t(`permits.blockers.${blocker.kind}`);
}

/** A condition of activation, in words. */
export function describeCondition(condition: PermitActivationCondition, t: TFunction): string {
  return t(`permits.conditions.${condition}`);
}
