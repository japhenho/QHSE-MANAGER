import { ERROR_CODES } from '@qhse/shared';
import { describe, expect, it } from 'vitest';
import { ApiRequestError } from '../lib/api';
import { describeError, ERROR_CODE_MESSAGES } from '../lib/errors';
import { LOCALE_REGISTRY, type Translation, translations } from './locales';
import { compareTranslations, createI18nInstance, translationKeys } from './registry';

describe('translation completeness (CC-4)', () => {
  it('every key of French exists in English, and the other way round', () => {
    expect(compareTranslations(translations.fr, translations.en)).toEqual({
      missing: [],
      extra: [],
    });
  });

  it('every language of the registry has exactly the keys of the French reference', () => {
    for (const [locale, definition] of Object.entries(LOCALE_REGISTRY)) {
      expect([locale, compareTranslations(translations.fr, definition.translation)]).toEqual([
        locale,
        { missing: [], extra: [] },
      ]);
    }
  });

  it('detects a missing and an extra key', () => {
    const reference = { a: { b: 'x', c: 'y' }, d: 'z' };
    expect(compareTranslations(reference, { a: { b: 'x', e: 'w' }, d: 'z' })).toEqual({
      missing: ['a.c'],
      extra: ['a.e'],
    });
  });

  it('keys use camelCase, snake_case or the stable API code, separated by dots', () => {
    const malformed = translationKeys(translations.fr).filter(
      (key) => !/^[a-z][a-zA-Z0-9]*(\.([a-z][a-zA-Z0-9_]*|[A-Z][A-Z0-9_]*))*$/.test(key),
    );
    expect(malformed).toEqual([]);
  });
});

describe('API error messages', () => {
  it('every stable error code has a message in French and in English', () => {
    for (const code of Object.values(ERROR_CODES)) {
      for (const locale of ['fr', 'en'] as const) {
        const text = (translations[locale].errors.codes as Record<string, string>)[code];
        expect([locale, code, typeof text === 'string' && text.length > 0]).toEqual([
          locale,
          code,
          true,
        ]);
      }
      expect(ERROR_CODE_MESSAGES[code]).toBe(`errors.codes.${code}`);
    }
  });

  it('describes an error from its code, in the current language, never with the server text', () => {
    const i18n = createI18nInstance(LOCALE_REGISTRY, { language: 'en', fallback: 'fr' });
    const error = new ApiRequestError({
      kind: 'http',
      message: 'Raw developer text',
      status: 409,
      apiError: { code: 'CONFLICT', message: 'Raw developer text' },
    });
    expect(describeError(error, i18n.t)).toBe(translations.en.errors.codes.CONFLICT);
    void i18n.changeLanguage('fr');
    expect(describeError(error, i18n.t)).toBe(translations.fr.errors.codes.CONFLICT);
  });

  it('an unknown code gives a generic message, never a raw technical text', () => {
    const i18n = createI18nInstance(LOCALE_REGISTRY, { language: 'fr', fallback: 'fr' });
    const unknown = (status: number) =>
      new ApiRequestError({ kind: 'http', message: 'SQLSTATE 42P01 relation missing', status });
    expect(describeError(unknown(500), i18n.t)).toBe(translations.fr.errors.server);
    expect(describeError(unknown(418), i18n.t)).toBe(translations.fr.errors.client);
    expect(describeError(new Error('TypeError: x is undefined'), i18n.t)).toBe(
      translations.fr.errors.unexpected,
    );
  });
});

describe('adding a language', () => {
  /** A fake language: every text of French, prefixed, to recognise it on screen. */
  function fakeTranslation(): Translation {
    const prefix = (node: unknown): unknown =>
      typeof node === 'string'
        ? `[xx] ${node}`
        : Object.fromEntries(
            Object.entries(node as object).map(([key, value]) => [key, prefix(value)]),
          );
    return prefix(translations.fr) as Translation;
  }

  it('takes one translation file and one registry entry, nothing else', () => {
    const registry = {
      ...LOCALE_REGISTRY,
      xx: { name: 'Fakelang', translation: fakeTranslation() },
    };
    const i18n = createI18nInstance(registry, { language: 'xx', fallback: 'fr' });

    expect(i18n.t('dashboard.title')).toBe(`[xx] ${translations.fr.dashboard.title}`);
    expect(i18n.t('roles.permissionCount', { count: 3 })).toBe(
      `[xx] ${translations.fr.roles.permissionCount_other.replace('{{count}}', '3')}`,
    );
    expect(compareTranslations(translations.fr, registry.xx.translation)).toEqual({
      missing: [],
      extra: [],
    });
    // The existing languages keep working beside it.
    void i18n.changeLanguage('en');
    expect(i18n.t('dashboard.title')).toBe(translations.en.dashboard.title);
  });

  it('a text missing in the new language falls back to French instead of showing a key', () => {
    const partial = {
      ...fakeTranslation(),
      dashboard: { ...fakeTranslation().dashboard, title: undefined },
    };
    const registry = {
      ...LOCALE_REGISTRY,
      xx: { name: 'Fakelang', translation: partial as unknown as Translation },
    };
    const i18n = createI18nInstance(registry, { language: 'xx', fallback: 'fr' });
    expect(i18n.t('dashboard.title')).toBe(translations.fr.dashboard.title);
  });
});
