import type { PeopleErrorReason } from '@qhse/shared';
import type { TFunction } from 'i18next';
import { isApiRequestError } from '../../lib/api';
import { describeAccessError } from '../access/labels';

const REASON_LABELS = {
  employee_number_taken: 'people.errors.employee_number_taken',
  account_linked: 'people.errors.account_linked',
  stale_version: 'people.errors.stale_version',
  archived: 'people.errors.archived',
  site_archived: 'people.errors.site_archived',
  employer_archived: 'people.errors.employer_archived',
  contractor_unavailable: 'people.errors.contractor_unavailable',
  id_taken: 'people.errors.id_taken',
  outside_scope: 'people.errors.outside_scope',
} as const satisfies Record<PeopleErrorReason, string>;

/** The stable reason a failed request on the register of people carries, if any. */
export function peopleErrorReason(error: unknown): PeopleErrorReason | undefined {
  if (!isApiRequestError(error) || error.kind !== 'http') return undefined;
  const reason = (error.apiError?.details as { reason?: unknown } | undefined)?.reason;
  return typeof reason === 'string' && reason in REASON_LABELS
    ? (reason as PeopleErrorReason)
    : undefined;
}

/** Translated explanation of a failed request on the register of people. */
export function describePeopleError(error: unknown, t: TFunction): string {
  const reason = peopleErrorReason(error);
  if (reason) return t(REASON_LABELS[reason]);
  if (isApiRequestError(error) && error.kind === 'http' && error.status === 400) {
    return t('people.invalid');
  }
  return describeAccessError(error, t);
}
