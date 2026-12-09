import type { ContractorErrorReason } from '@qhse/shared';
import type { TFunction } from 'i18next';
import { isApiRequestError } from '../../lib/api';
import { describeAccessError } from '../access/labels';

const REASON_LABELS = {
  id_taken: 'contractors.errors.id_taken',
  stale_version: 'contractors.errors.stale_version',
  not_editable: 'contractors.errors.not_editable',
  documents_incomplete: 'contractors.errors.documents_incomplete',
  too_many_documents: 'contractors.errors.too_many_documents',
  document_withdrawn: 'contractors.errors.document_withdrawn',
  contractor_unavailable: 'contractors.errors.contractor_unavailable',
  contractor_detail_entered: 'contractors.errors.contractor_detail_entered',
  transition_not_allowed: 'contractors.errors.transition_not_allowed',
  transition_forbidden: 'contractors.errors.transition_forbidden',
  reason_required: 'contractors.errors.reason_required',
} as const satisfies Record<ContractorErrorReason, string>;

/** Translated explanation of a failed contractor request. */
export function describeContractorError(error: unknown, t: TFunction): string {
  if (isApiRequestError(error) && error.kind === 'http') {
    const reason = (error.apiError?.details as { reason?: unknown } | undefined)?.reason;
    if (typeof reason === 'string' && reason in REASON_LABELS) {
      return t(REASON_LABELS[reason as ContractorErrorReason]);
    }
    if (error.status === 400) return t('contractors.invalid');
  }
  return describeAccessError(error, t);
}
