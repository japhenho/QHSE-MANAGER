import { ERROR_CODES, type ErrorCode } from '@qhse/shared';
import type { TFunction } from 'i18next';
import { isApiRequestError } from './api';

/**
 * Translation key of every stable API error code. Typed against `ERROR_CODES`: adding a
 * code to the API without a message in the application is a compile error.
 */
export const ERROR_CODE_MESSAGES = {
  BAD_REQUEST: 'errors.codes.BAD_REQUEST',
  VALIDATION_FAILED: 'errors.codes.VALIDATION_FAILED',
  UNAUTHENTICATED: 'errors.codes.UNAUTHENTICATED',
  FORBIDDEN: 'errors.codes.FORBIDDEN',
  NOT_FOUND: 'errors.codes.NOT_FOUND',
  CONFLICT: 'errors.codes.CONFLICT',
  RATE_LIMITED: 'errors.codes.RATE_LIMITED',
  SERVICE_UNAVAILABLE: 'errors.codes.SERVICE_UNAVAILABLE',
  INTERNAL_ERROR: 'errors.codes.INTERNAL_ERROR',
} as const satisfies Record<ErrorCode, string>;

const KNOWN_CODES: ReadonlySet<string> = new Set(Object.values(ERROR_CODES));

/**
 * Translated, user-facing explanation for any error thrown by the data layer.
 *
 * The text always comes from the application's own translations, chosen by the stable
 * error code: the `message` of the API envelope is written for developers, in English,
 * and is never shown. An unknown code gives a generic message, never a raw technical text.
 */
export function describeError(error: unknown, t: TFunction): string {
  if (!isApiRequestError(error)) return t('errors.unexpected');
  switch (error.kind) {
    case 'offline':
      return t('errors.offline');
    case 'network':
      return t('errors.network');
    case 'timeout':
      return t('errors.timeout');
    case 'invalid_response':
      return t('errors.invalidResponse');
    case 'http': {
      const code = error.code;
      if (code !== undefined && KNOWN_CODES.has(code)) return t(ERROR_CODE_MESSAGES[code]);
      return error.status !== undefined && error.status >= 500
        ? t('errors.server')
        : t('errors.client');
    }
  }
}
