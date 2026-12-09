import type { ComplianceErrorReason } from '@qhse/shared';
import type { TFunction } from 'i18next';
import { isApiRequestError } from '../../lib/api';
import { describeAccessError } from '../access/labels';

const REASON_LABELS = {
  id_taken: 'compliance.errors.id_taken',
  code_taken: 'compliance.errors.code_taken',
  stale_version: 'compliance.errors.stale_version',
  site_archived: 'compliance.errors.site_archived',
  not_editable: 'compliance.errors.not_editable',
  draft_exists: 'compliance.errors.draft_exists',
  not_draft: 'compliance.errors.not_draft',
  framework_incomplete: 'compliance.errors.framework_incomplete',
  framework_unavailable: 'compliance.errors.framework_unavailable',
  already_applied: 'compliance.errors.already_applied',
  not_applied: 'compliance.errors.not_applied',
  unknown_requirement: 'compliance.errors.unknown_requirement',
  date_in_future: 'compliance.errors.date_in_future',
  invalid_reference: 'compliance.errors.invalid_reference',
  transition_not_allowed: 'compliance.errors.transition_not_allowed',
  transition_forbidden: 'compliance.errors.transition_forbidden',
  reason_required: 'compliance.errors.reason_required',
} as const satisfies Record<ComplianceErrorReason, string>;

/** The stable reason a failed compliance request carries, if any. */
export function complianceErrorReason(error: unknown): ComplianceErrorReason | undefined {
  if (!isApiRequestError(error) || error.kind !== 'http') return undefined;
  const reason = (error.apiError?.details as { reason?: unknown } | undefined)?.reason;
  return typeof reason === 'string' && reason in REASON_LABELS
    ? (reason as ComplianceErrorReason)
    : undefined;
}

/** Translated explanation of a failed compliance request. */
export function describeComplianceError(error: unknown, t: TFunction): string {
  const reason = complianceErrorReason(error);
  if (reason) return t(REASON_LABELS[reason]);
  if (isApiRequestError(error) && error.kind === 'http' && error.status === 400) {
    return t('compliance.invalid');
  }
  return describeAccessError(error, t);
}
