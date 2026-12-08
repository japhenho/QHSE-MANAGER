import type { PpeErrorReason } from '@qhse/shared';
import type { TFunction } from 'i18next';
import { isApiRequestError } from '../../lib/api';
import { describeAccessError } from '../access/labels';

const REASON_LABELS = {
  item_code_taken: 'ppe.errors.item_code_taken',
  item_archived: 'ppe.errors.item_archived',
  archived: 'ppe.errors.archived',
  site_archived: 'ppe.errors.site_archived',
  person_archived: 'ppe.errors.person_archived',
  stale_version: 'ppe.errors.stale_version',
  id_taken: 'ppe.errors.id_taken',
  date_in_future: 'ppe.errors.date_in_future',
  date_before_issue: 'ppe.errors.date_before_issue',
  outside_scope: 'ppe.errors.outside_scope',
  transition_not_allowed: 'ppe.errors.transition_not_allowed',
  transition_forbidden: 'ppe.errors.transition_forbidden',
  reason_required: 'ppe.errors.reason_required',
} as const satisfies Record<PpeErrorReason, string>;

/** Translated explanation of a failed PPE request. */
export function describePpeError(error: unknown, t: TFunction): string {
  if (isApiRequestError(error) && error.kind === 'http') {
    const reason = (error.apiError?.details as { reason?: unknown } | undefined)?.reason;
    if (typeof reason === 'string' && reason in REASON_LABELS) {
      return t(REASON_LABELS[reason as PpeErrorReason]);
    }
    if (error.status === 400) return t('ppe.invalid');
  }
  return describeAccessError(error, t);
}
