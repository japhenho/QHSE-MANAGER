import type { EquipmentErrorReason } from '@qhse/shared';
import type { TFunction } from 'i18next';
import { isApiRequestError } from '../../lib/api';
import { describeAccessError } from '../access/labels';

const REASON_LABELS = {
  category_code_taken: 'equipment.errors.category_code_taken',
  category_archived: 'equipment.errors.category_archived',
  archived: 'equipment.errors.archived',
  site_archived: 'equipment.errors.site_archived',
  decommissioned: 'equipment.errors.decommissioned',
  stale_version: 'equipment.errors.stale_version',
  id_taken: 'equipment.errors.id_taken',
  outside_scope: 'equipment.errors.outside_scope',
  transition_not_allowed: 'equipment.errors.transition_not_allowed',
  transition_forbidden: 'equipment.errors.transition_forbidden',
  reason_required: 'equipment.errors.reason_required',
} as const satisfies Record<EquipmentErrorReason, string>;

/** Translated explanation of a failed equipment request. */
export function describeEquipmentError(error: unknown, t: TFunction): string {
  if (isApiRequestError(error) && error.kind === 'http') {
    const reason = (error.apiError?.details as { reason?: unknown } | undefined)?.reason;
    if (typeof reason === 'string' && reason in REASON_LABELS) {
      return t(REASON_LABELS[reason as EquipmentErrorReason]);
    }
    if (error.status === 400) return t('equipment.invalid');
  }
  return describeAccessError(error, t);
}
