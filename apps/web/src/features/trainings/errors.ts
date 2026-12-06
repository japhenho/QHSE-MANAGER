import type { TrainingErrorReason } from '@qhse/shared';
import type { TFunction } from 'i18next';
import { isApiRequestError } from '../../lib/api';
import { describeAccessError } from '../access/labels';

const REASON_LABELS = {
  course_code_taken: 'trainings.errors.course_code_taken',
  course_archived: 'trainings.errors.course_archived',
  type_archived: 'trainings.errors.type_archived',
  archived: 'trainings.errors.archived',
  site_archived: 'trainings.errors.site_archived',
  stale_version: 'trainings.errors.stale_version',
  id_taken: 'trainings.errors.id_taken',
  not_editable: 'trainings.errors.not_editable',
  person_archived: 'trainings.errors.person_archived',
  participant_taken: 'trainings.errors.participant_taken',
  participants_full: 'trainings.errors.participants_full',
  invalid_period: 'trainings.errors.invalid_period',
  not_ended: 'trainings.blockers.not_ended',
  no_participant: 'trainings.blockers.no_participant',
  attendance_missing: 'trainings.blockers.attendance_missing',
  result_missing: 'trainings.blockers.result_missing',
  participant_archived: 'trainings.errors.participant_archived',
  not_attested: 'trainings.errors.not_attested',
  outside_scope: 'trainings.errors.outside_scope',
  transition_not_allowed: 'trainings.errors.transition_not_allowed',
  transition_forbidden: 'trainings.errors.transition_forbidden',
  reason_required: 'trainings.errors.reason_required',
} as const satisfies Record<TrainingErrorReason, string>;

/** The stable reason a failed training request carries, if any. */
export function trainingErrorReason(error: unknown): TrainingErrorReason | undefined {
  if (!isApiRequestError(error) || error.kind !== 'http') return undefined;
  const reason = (error.apiError?.details as { reason?: unknown } | undefined)?.reason;
  return typeof reason === 'string' && reason in REASON_LABELS
    ? (reason as TrainingErrorReason)
    : undefined;
}

/** Translated explanation of a failed training request. */
export function describeTrainingError(error: unknown, t: TFunction): string {
  const reason = trainingErrorReason(error);
  if (reason) return t(REASON_LABELS[reason]);
  if (isApiRequestError(error) && error.kind === 'http' && error.status === 400) {
    return t('trainings.invalid');
  }
  return describeAccessError(error, t);
}
