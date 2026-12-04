import type { RiskErrorReason } from '@qhse/shared';
import type { TFunction } from 'i18next';
import { isApiRequestError } from '../../lib/api';
import { describeAccessError } from '../access/labels';

const REASON_LABELS = {
  id_taken: 'risks.errors.id_taken',
  stale_version: 'risks.errors.stale_version',
  site_archived: 'risks.errors.site_archived',
  not_editable: 'risks.errors.not_editable',
  draft_exists: 'risks.errors.draft_exists',
  not_draft: 'risks.errors.not_draft',
  no_matrix: 'risks.errors.no_matrix',
  assessment_incomplete: 'risks.errors.assessment_incomplete',
  rating_out_of_range: 'risks.errors.rating_out_of_range',
  measures_required: 'risks.errors.measures_required',
  transition_not_allowed: 'risks.errors.transition_not_allowed',
  transition_forbidden: 'risks.errors.transition_forbidden',
  reason_required: 'risks.errors.reason_required',
} as const satisfies Record<RiskErrorReason, string>;

/** The stable reason a failed risk register request carries, if any. */
export function riskErrorReason(error: unknown): RiskErrorReason | undefined {
  if (!isApiRequestError(error) || error.kind !== 'http') return undefined;
  const reason = (error.apiError?.details as { reason?: unknown } | undefined)?.reason;
  return typeof reason === 'string' && reason in REASON_LABELS
    ? (reason as RiskErrorReason)
    : undefined;
}

/** Translated explanation of a failed risk register request. */
export function describeRiskError(error: unknown, t: TFunction): string {
  const reason = riskErrorReason(error);
  if (reason) return t(REASON_LABELS[reason]);
  if (isApiRequestError(error) && error.kind === 'http' && error.status === 400) {
    return t('risks.invalid');
  }
  return describeAccessError(error, t);
}
