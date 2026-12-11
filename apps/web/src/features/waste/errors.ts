import type { WasteErrorReason } from '@qhse/shared';
import type { TFunction } from 'i18next';
import { isApiRequestError } from '../../lib/api';
import { describeAccessError } from '../access/labels';

const REASON_LABELS = {
  type_code_taken: 'waste.errors.type_code_taken',
  type_archived: 'waste.errors.type_archived',
  archived: 'waste.errors.archived',
  site_archived: 'waste.errors.site_archived',
  future_date: 'waste.errors.future_date',
  cancelled: 'waste.errors.cancelled',
  stale_version: 'waste.errors.stale_version',
  id_taken: 'waste.errors.id_taken',
  outside_scope: 'waste.errors.outside_scope',
  transition_not_allowed: 'waste.errors.transition_not_allowed',
  transition_forbidden: 'waste.errors.transition_forbidden',
  reason_required: 'waste.errors.reason_required',
  in_manifest: 'waste.errors.in_manifest',
  lot_taken: 'waste.errors.lot_taken',
  lot_not_in_stock: 'waste.errors.lot_not_in_stock',
  lot_mismatch: 'waste.errors.lot_mismatch',
  route_unknown: 'waste.errors.route_unknown',
  collector_unknown: 'waste.errors.collector_unknown',
  collector_not_cleared: 'waste.errors.collector_not_cleared',
  no_lots: 'waste.errors.no_lots',
  receipt_missing: 'waste.errors.receipt_missing',
  discrepancy_reason_required: 'waste.errors.discrepancy_reason_required',
  receipt_file_required: 'waste.errors.receipt_file_required',
  before_removal: 'waste.errors.before_removal',
  not_editable: 'waste.errors.not_editable',
} as const satisfies Record<WasteErrorReason, string>;
type Reason = keyof typeof REASON_LABELS;

/** Translated explanation of a failed waste request. */
export function describeWasteError(error: unknown, t: TFunction): string {
  if (isApiRequestError(error) && error.kind === 'http') {
    const reason = (error.apiError?.details as { reason?: unknown } | undefined)?.reason;
    if (typeof reason === 'string' && reason in REASON_LABELS) {
      return t(REASON_LABELS[reason as Reason]);
    }
    if (error.status === 400) return t('waste.invalid');
  }
  return describeAccessError(error, t);
}
