import i18next, { type i18n as I18n, type Resource } from 'i18next';
import type { LocaleDefinition } from './locales';

/**
 * Builds a ready-to-use i18next instance from a language registry. Everything about the
 * languages (resources, supported list) is derived from the registry: nothing else in
 * the application lists them.
 */
export function createI18nInstance(
  registry: Readonly<Record<string, LocaleDefinition>>,
  options: { language: string; fallback: string },
): I18n {
  const resources: Resource = Object.fromEntries(
    Object.entries(registry).map(([locale, definition]) => [
      locale,
      { translation: definition.translation },
    ]),
  );
  const instance = i18next.createInstance();
  // Resources are bundled, so initialisation is synchronous: no flash of untranslated
  // keys and no extra network request on a poor connection.
  void instance.init({
    resources,
    lng: options.language,
    fallbackLng: options.fallback,
    supportedLngs: Object.keys(registry),
    defaultNS: 'translation',
    initAsync: false,
    interpolation: { escapeValue: false }, // React already escapes rendered values.
    returnNull: false,
  });
  return instance;
}

/** Dotted paths of every text of a translation tree, e.g. "home.title". */
export function translationKeys(tree: unknown, prefix = ''): string[] {
  if (typeof tree !== 'object' || tree === null) return prefix ? [prefix] : [];
  return Object.entries(tree).flatMap(([key, value]) =>
    translationKeys(value, prefix ? `${prefix}.${key}` : key),
  );
}

/** Keys present in `reference` but absent from `candidate`, and the other way round. */
export function compareTranslations(
  reference: unknown,
  candidate: unknown,
): { missing: string[]; extra: string[] } {
  const expected = new Set(translationKeys(reference));
  const actual = new Set(translationKeys(candidate));
  return {
    missing: [...expected].filter((key) => !actual.has(key)).sort(),
    extra: [...actual].filter((key) => !expected.has(key)).sort(),
  };
}
