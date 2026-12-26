import { describe, expect, it } from 'vitest';
import { describeRefusal, ERROR_CODE_TEXTS, SYNC_REASON_TEXTS } from './error-messages';
import { ERROR_CODES } from './errors';
import { SUPPORTED_LOCALES } from './locales';

describe('shared error texts', () => {
  it('every language has a text for every error code and every sync reason', () => {
    for (const locale of SUPPORTED_LOCALES) {
      expect(Object.keys(ERROR_CODE_TEXTS[locale]).sort()).toEqual(
        Object.values(ERROR_CODES).sort(),
      );
      expect(Object.keys(SYNC_REASON_TEXTS[locale]).sort()).toEqual(
        Object.keys(SYNC_REASON_TEXTS.fr).sort(),
      );
      for (const text of [
        ...Object.values(ERROR_CODE_TEXTS[locale]),
        ...Object.values(SYNC_REASON_TEXTS[locale]),
      ]) {
        expect(text.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it('describes a refusal by its reason, then its code, then the fallback', () => {
    expect(
      describeRefusal('fr', { code: 'BAD_REQUEST', reason: 'content_hash_mismatch' }, 'x'),
    ).toBe(SYNC_REASON_TEXTS.fr.content_hash_mismatch);
    expect(describeRefusal('en', { code: 'FORBIDDEN', reason: 'not_inspector' }, 'x')).toBe(
      ERROR_CODE_TEXTS.en.FORBIDDEN,
    );
    expect(describeRefusal('en', { code: 'SOMETHING', reason: null }, 'fallback')).toBe('fallback');
    expect(describeRefusal('fr', { code: null, reason: 'toString' }, 'fallback')).toBe('fallback');
  });
});
