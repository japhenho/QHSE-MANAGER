import type { RiskMatrixErrorReason } from '@qhse/shared';
import type { TFunction } from 'i18next';
import { isApiRequestError } from '../../lib/api';
import { describeAccessError } from '../access/labels';

const REASON_LABELS = {
  id_taken: 'riskMatrices.errors.id_taken',
  stale_version: 'riskMatrices.errors.stale_version',
  site_archived: 'riskMatrices.errors.site_archived',
  outside_scope: 'riskMatrices.errors.outside_scope',
  matrix_exists: 'riskMatrices.errors.matrix_exists',
  draft_exists: 'riskMatrices.errors.draft_exists',
  not_draft: 'riskMatrices.errors.not_draft',
  matrix_incomplete: 'riskMatrices.errors.matrix_incomplete',
  transition_not_allowed: 'riskMatrices.errors.transition_not_allowed',
  transition_forbidden: 'riskMatrices.errors.transition_forbidden',
  reason_required: 'riskMatrices.errors.reason_required',
} as const satisfies Record<RiskMatrixErrorReason, string>;

/** The stable reason a failed risk matrix request carries, if any. */
export function riskMatrixErrorReason(error: unknown): RiskMatrixErrorReason | undefined {
  if (!isApiRequestError(error) || error.kind !== 'http') return undefined;
  const reason = (error.apiError?.details as { reason?: unknown } | undefined)?.reason;
  return typeof reason === 'string' && reason in REASON_LABELS
    ? (reason as RiskMatrixErrorReason)
    : undefined;
}

/** Translated explanation of a failed risk matrix request. */
export function describeRiskMatrixError(error: unknown, t: TFunction): string {
  const reason = riskMatrixErrorReason(error);
  if (reason) return t(REASON_LABELS[reason]);
  if (isApiRequestError(error) && error.kind === 'http' && error.status === 400) {
    return t('riskMatrices.invalid');
  }
  return describeAccessError(error, t);
}
