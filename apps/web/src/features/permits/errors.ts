import type { PermitTypeErrorReason } from '@qhse/shared';
import type { TFunction } from 'i18next';
import { isApiRequestError } from '../../lib/api';
import { describeAccessError } from '../access/labels';

const REASON_LABELS = {
  id_taken: 'permitTypes.errors.id_taken',
  code_taken: 'permitTypes.errors.code_taken',
  stale_version: 'permitTypes.errors.stale_version',
  site_archived: 'permitTypes.errors.site_archived',
  outside_scope: 'permitTypes.errors.outside_scope',
  not_editable: 'permitTypes.errors.not_editable',
  draft_exists: 'permitTypes.errors.draft_exists',
  not_draft: 'permitTypes.errors.not_draft',
  permit_type_incomplete: 'permitTypes.errors.permit_type_incomplete',
  transition_not_allowed: 'permitTypes.errors.transition_not_allowed',
  transition_forbidden: 'permitTypes.errors.transition_forbidden',
  reason_required: 'permitTypes.errors.reason_required',
} as const satisfies Record<PermitTypeErrorReason, string>;

/** The stable reason a failed permit type request carries, if any. */
export function permitTypeErrorReason(error: unknown): PermitTypeErrorReason | undefined {
  if (!isApiRequestError(error) || error.kind !== 'http') return undefined;
  const reason = (error.apiError?.details as { reason?: unknown } | undefined)?.reason;
  return typeof reason === 'string' && reason in REASON_LABELS
    ? (reason as PermitTypeErrorReason)
    : undefined;
}

/** Translated explanation of a failed permit type request. */
export function describePermitTypeError(error: unknown, t: TFunction): string {
  const reason = permitTypeErrorReason(error);
  if (reason) return t(REASON_LABELS[reason]);
  if (isApiRequestError(error) && error.kind === 'http' && error.status === 400) {
    return t('permitTypes.invalid');
  }
  return describeAccessError(error, t);
}
