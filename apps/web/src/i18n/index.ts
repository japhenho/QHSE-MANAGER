import { DEFAULT_LOCALE, isLocale, type Locale } from '@qhse/shared';
import { initReactI18next } from 'react-i18next';
import { detectLocale, persistLocale } from './locale-storage';
import { LOCALE_REGISTRY } from './locales';
import { createI18nInstance } from './registry';

const i18n = createI18nInstance(LOCALE_REGISTRY, {
  language: detectLocale(),
  fallback: DEFAULT_LOCALE,
});
// Binds this instance to react-i18next (the init above already ran synchronously).
initReactI18next.init(i18n);

function syncDocumentLanguage(language: string): void {
  document.documentElement.lang = language;
}

i18n.on('languageChanged', syncDocumentLanguage);

syncDocumentLanguage(i18n.language);

/** Locale currently displayed. */
export function getCurrentLocale(): Locale {
  const current = i18n.resolvedLanguage ?? i18n.language;
  return isLocale(current) ? current : DEFAULT_LOCALE;
}

/** Switches the UI language and remembers the choice for the next visits. */
export async function changeLocale(locale: Locale): Promise<void> {
  persistLocale(locale);
  await i18n.changeLanguage(locale);
}

export { i18n };
export { LOCALE_NAMES } from './locales';

/** IANA time zone of this device, used when a date has no site to relate to. */
export function deviceTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}
