import type { InspectionErrorReason } from '@qhse/shared';
import type { TFunction } from 'i18next';
import { isApiRequestError } from '../../lib/api';
import { describeAccessError } from '../access/labels';
import { describeFileError, fileErrorReason } from '../files/errors';

const REASON_LABELS = {
  id_taken: 'inspections.errors.id_taken',
  stale_version: 'inspections.errors.stale_version',
  site_archived: 'inspections.errors.site_archived',
  date_in_past: 'inspections.errors.date_in_past',
  template_unavailable: 'inspections.errors.template_unavailable',
  inspector_not_eligible: 'inspections.errors.inspector_not_eligible',
  not_editable: 'inspections.errors.not_editable',
  not_answerable: 'inspections.errors.not_answerable',
  answer_mismatch: 'inspections.errors.answer_mismatch',
  inspection_incomplete: 'inspections.errors.inspection_incomplete',
  too_many_photos: 'inspections.errors.too_many_photos',
  already_removed: 'inspections.errors.already_removed',
  not_inspector: 'inspections.errors.not_inspector',
  transition_not_allowed: 'inspections.errors.transition_not_allowed',
  transition_forbidden: 'inspections.errors.transition_forbidden',
  reason_required: 'inspections.errors.reason_required',
} as const satisfies Record<InspectionErrorReason, string>;

/** The stable reason a failed inspection request carries, if any. */
export function inspectionErrorReason(error: unknown): InspectionErrorReason | undefined {
  if (!isApiRequestError(error) || error.kind !== 'http') return undefined;
  const reason = (error.apiError?.details as { reason?: unknown } | undefined)?.reason;
  return typeof reason === 'string' && reason in REASON_LABELS
    ? (reason as InspectionErrorReason)
    : undefined;
}

/** Translated explanation of a failed inspection request (photos included). */
export function describeInspectionError(error: unknown, t: TFunction): string {
  const reason = inspectionErrorReason(error);
  if (reason) return t(REASON_LABELS[reason]);
  if (fileErrorReason(error)) return describeFileError(error, t);
  if (isApiRequestError(error) && error.kind === 'http' && error.status === 400) {
    return t('inspections.invalid');
  }
  return describeAccessError(error, t);
}
