import {
  DEFAULT_LOCALE,
  describeRefusal,
  ERROR_CODE_TEXTS,
  formatDateTime,
  isLocale,
  type Locale,
} from '@qhse/shared';
import { getLocales } from 'expo-localization';
import { createContext, type ReactNode, useContext, useMemo } from 'react';
import type { Failure } from '../api/http';
import { en, fr, type Messages } from './messages';

const MESSAGES: Record<Locale, Messages> = { fr, en };

/** The language of the device when it is one of ours, French otherwise. */
export function deviceLocale(): Locale {
  const code = getLocales()[0]?.languageCode;
  return isLocale(code) ? code : DEFAULT_LOCALE;
}

export interface I18n {
  locale: Locale;
  text: Messages;
  /** Text of a failed call: the code and reason, never the server's message. */
  failure: (failure: Failure) => string;
  /** Text of a queued event the server refused. */
  refusal: (refusal: { code: string | null; reason: string | null }) => string;
  /** A date and time with its offset, in the given zone (the device's by default). */
  dateTime: (iso: string, timeZone?: string) => string;
}

export function i18nOf(locale: Locale): I18n {
  const text = MESSAGES[locale];
  const codes: Record<string, string> = ERROR_CODE_TEXTS[locale];
  const deviceZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return {
    locale,
    text,
    failure: (failure) => {
      if (failure.kind === 'http') {
        return describeRefusal(
          locale,
          failure,
          (failure.code ? codes[failure.code] : undefined) ?? text.failures.unknown,
        );
      }
      return text.failures[failure.kind];
    },
    refusal: (refusal) => describeRefusal(locale, refusal, text.failures.unknown),
    dateTime: (iso, timeZone) => formatDateTime(iso, { locale, timeZone: timeZone ?? deviceZone }),
  };
}

const I18nContext = createContext<I18n>(i18nOf(DEFAULT_LOCALE));

export function I18nProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  const value = useMemo(() => i18nOf(locale), [locale]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export const useI18n = (): I18n => useContext(I18nContext);
