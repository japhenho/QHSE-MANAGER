import type { ChecklistErrorReason } from '@qhse/shared';
import type { TFunction } from 'i18next';
import { isApiRequestError } from '../../lib/api';
import { describeAccessError } from '../access/labels';

const REASON_LABELS = {
  id_taken: 'checklists.errors.id_taken',
  stale_version: 'checklists.errors.stale_version',
  site_archived: 'checklists.errors.site_archived',
  outside_scope: 'checklists.errors.outside_scope',
  not_editable: 'checklists.errors.not_editable',
  draft_exists: 'checklists.errors.draft_exists',
  not_draft: 'checklists.errors.not_draft',
  checklist_incomplete: 'checklists.errors.checklist_incomplete',
  transition_not_allowed: 'checklists.errors.transition_not_allowed',
  transition_forbidden: 'checklists.errors.transition_forbidden',
  reason_required: 'checklists.errors.reason_required',
} as const satisfies Record<ChecklistErrorReason, string>;

/** The stable reason a failed checklist request carries, if any. */
export function checklistErrorReason(error: unknown): ChecklistErrorReason | undefined {
  if (!isApiRequestError(error) || error.kind !== 'http') return undefined;
  const reason = (error.apiError?.details as { reason?: unknown } | undefined)?.reason;
  return typeof reason === 'string' && reason in REASON_LABELS
    ? (reason as ChecklistErrorReason)
    : undefined;
}

/** Translated explanation of a failed checklist request. */
export function describeChecklistError(error: unknown, t: TFunction): string {
  const reason = checklistErrorReason(error);
  if (reason) return t(REASON_LABELS[reason]);
  if (isApiRequestError(error) && error.kind === 'http' && error.status === 400) {
    return t('checklists.invalid');
  }
  return describeAccessError(error, t);
}
