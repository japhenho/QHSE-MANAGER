import type { UserErrorReason } from '@qhse/shared';
import type { TFunction } from 'i18next';
import { isApiRequestError } from '../../lib/api';
import { describeError } from '../../lib/errors';

const REASONS = {
  invalid_link: 'account.errors.invalid_link',
  wrong_password: 'account.errors.wrong_password',
  email_taken: 'account.errors.email_taken',
  not_invited: 'account.errors.not_invited',
  self_disable: 'account.errors.self_disable',
  last_administrator: 'account.errors.last_administrator',
} as const satisfies Record<Exclude<UserErrorReason, 'weak_password'>, string>;

const WEAK = {
  too_short: 'account.errors.weak.too_short',
  too_long: 'account.errors.weak.too_long',
  too_common: 'account.errors.weak.too_common',
  too_personal: 'account.errors.weak.too_personal',
} as const;

/** Translated explanation of a failed account request (links, passwords, users). */
export function describeAccountError(error: unknown, t: TFunction): string {
  if (isApiRequestError(error) && error.kind === 'http') {
    const details = error.apiError?.details as { reason?: unknown; problem?: unknown } | undefined;
    if (
      details?.reason === 'weak_password' &&
      typeof details.problem === 'string' &&
      details.problem in WEAK
    ) {
      return t(WEAK[details.problem as keyof typeof WEAK]);
    }
    if (typeof details?.reason === 'string' && details.reason in REASONS) {
      return t(REASONS[details.reason as keyof typeof REASONS]);
    }
  }
  return describeError(error, t);
}
