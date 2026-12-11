import type { EquipmentCheckErrorReason, EquipmentErrorReason } from '@qhse/shared';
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
  check_type_code_taken: 'equipment.errors.check_type_code_taken',
  check_type_archived: 'equipment.errors.check_type_archived',
  plan_exists: 'equipment.errors.plan_exists',
  plan_ended: 'equipment.errors.plan_ended',
  date_in_future: 'equipment.errors.date_in_future',
  not_correctable: 'equipment.errors.not_correctable',
  not_measuring_instrument: 'equipment.errors.not_measuring_instrument',
} as const satisfies Record<EquipmentErrorReason | EquipmentCheckErrorReason, string>;
type Reason = keyof typeof REASON_LABELS;

/** Translated explanation of a failed equipment request. */
export function describeEquipmentError(error: unknown, t: TFunction): string {
  if (isApiRequestError(error) && error.kind === 'http') {
    const reason = (error.apiError?.details as { reason?: unknown } | undefined)?.reason;
    if (typeof reason === 'string' && reason in REASON_LABELS) {
      return t(REASON_LABELS[reason as Reason]);
    }
    if (error.status === 400) return t('equipment.invalid');
  }
  return describeAccessError(error, t);
}
