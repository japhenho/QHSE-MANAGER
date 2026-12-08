import type { TaskAnalysisBlocker, TaskAnalysisErrorReason } from '@qhse/shared';
import type { TFunction } from 'i18next';
import { isApiRequestError } from '../../lib/api';
import { describeAccessError } from '../access/labels';

const REASON_LABELS = {
  id_taken: 'taskAnalyses.errors.id_taken',
  stale_version: 'taskAnalyses.errors.stale_version',
  site_archived: 'taskAnalyses.errors.site_archived',
  not_editable: 'taskAnalyses.errors.not_editable',
  not_copyable: 'taskAnalyses.errors.not_copyable',
  blockers: 'taskAnalyses.errors.blockers',
  separation_of_duties: 'taskAnalyses.errors.separation_of_duties',
  outside_scope: 'taskAnalyses.errors.outside_scope',
  transition_not_allowed: 'taskAnalyses.errors.transition_not_allowed',
  transition_forbidden: 'taskAnalyses.errors.transition_forbidden',
  reason_required: 'taskAnalyses.errors.reason_required',
} as const satisfies Record<TaskAnalysisErrorReason, string>;

/** Translated explanation of a failed task analysis request. */
export function describeTaskAnalysisError(error: unknown, t: TFunction): string {
  if (isApiRequestError(error) && error.kind === 'http') {
    const reason = (error.apiError?.details as { reason?: unknown } | undefined)?.reason;
    if (typeof reason === 'string' && reason in REASON_LABELS) {
      return t(REASON_LABELS[reason as TaskAnalysisErrorReason]);
    }
    if (error.status === 400) return t('taskAnalyses.invalid');
  }
  return describeAccessError(error, t);
}

/** What keeps an analysis from being submitted, in words, with its place in the content. */
export function describeBlocker(blocker: TaskAnalysisBlocker, t: TFunction): string {
  switch (blocker.kind) {
    case 'no_matrix':
      return t('taskAnalyses.blockers.no_matrix');
    case 'no_step':
      return t('taskAnalyses.blockers.no_step');
    case 'step_text':
      return t('taskAnalyses.blockers.step_text', { step: blocker.step });
    case 'no_hazard':
      return t('taskAnalyses.blockers.no_hazard', { step: blocker.step });
    case 'hazard_text':
      return t('taskAnalyses.blockers.hazard_text', blocker);
    case 'no_measure':
      return t('taskAnalyses.blockers.no_measure', blocker);
    case 'measure_text':
      return t('taskAnalyses.blockers.measure_text', blocker);
    case 'rating':
      return t(`taskAnalyses.blockers.rating_${blocker.which}`, blocker);
    case 'justification':
      return t('taskAnalyses.blockers.justification', blocker);
  }
}
