import type { IncidentErrorReason } from '@qhse/shared';
import type { TFunction } from 'i18next';
import { isApiRequestError } from '../../lib/api';
import { describeAccessError } from '../access/labels';

const REASON_LABELS = {
  id_taken: 'incidents.errors.id_taken',
  stale_version: 'incidents.errors.stale_version',
  not_editable: 'incidents.errors.not_editable',
  site_archived: 'incidents.errors.site_archived',
  occurred_in_future: 'incidents.errors.occurred_in_future',
  nonexistent_local_time: 'incidents.errors.nonexistent_local_time',
  classification_not_applicable: 'incidents.errors.classification_not_applicable',
  incomplete: 'incidents.errors.incomplete',
  transition_not_allowed: 'incidents.errors.transition_not_allowed',
  transition_forbidden: 'incidents.errors.transition_forbidden',
  reason_required: 'incidents.errors.reason_required',
  not_qualified: 'incidents.errors.not_qualified',
  separation_of_duties: 'incidents.errors.separation_of_duties',
  too_many_attachments: 'incidents.errors.too_many_attachments',
  already_removed: 'incidents.errors.already_removed',
  investigation_not_approved: 'incidents.errors.investigation_not_approved',
} as const satisfies Record<IncidentErrorReason, string>;

export function incidentErrorReason(error: unknown): IncidentErrorReason | undefined {
  if (!isApiRequestError(error) || error.kind !== 'http') return undefined;
  const reason = (error.apiError?.details as { reason?: unknown } | undefined)?.reason;
  return typeof reason === 'string' && reason in REASON_LABELS
    ? (reason as IncidentErrorReason)
    : undefined;
}

/** Translated explanation of a failed incident request. */
export function describeIncidentError(error: unknown, t: TFunction): string {
  const reason = incidentErrorReason(error);
  if (reason) return t(REASON_LABELS[reason]);
  if (isApiRequestError(error) && error.kind === 'http' && error.status === 400) {
    return t('incidents.invalid');
  }
  return describeAccessError(error, t);
}
