import type { Locale } from '@qhse/shared';
import { en } from './en';
import { fr } from './fr';
import type { Translation } from './types';

/** What the application needs to offer one language. */
export interface LocaleDefinition {
  /** Language name shown in the switcher, written in that language (never translated). */
  readonly name: string;
  readonly translation: Translation;
}

/**
 * The languages of the application.
 *
 * Adding a language (Portuguese is planned) takes exactly two steps:
 *  1. add its code to `SUPPORTED_LOCALES` in `packages/shared/src/locales.ts` (the API
 *     then accepts it on the profile);
 *  2. add a translation file next to this one and its entry below.
 * Typed as `Record<Locale, …>`, so step 2 cannot be forgotten: the build fails.
 */
export const LOCALE_REGISTRY: Record<Locale, LocaleDefinition> = {
  fr: { name: 'Français', translation: fr },
  en: { name: 'English', translation: en },
};

export const translations: Record<Locale, Translation> = { fr, en };

export const LOCALE_NAMES: Record<Locale, string> = {
  fr: LOCALE_REGISTRY.fr.name,
  en: LOCALE_REGISTRY.en.name,
};

export type { Translation };
