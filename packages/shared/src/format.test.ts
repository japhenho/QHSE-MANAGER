import { describe, expect, it } from 'vitest';
import {
  formatAmount,
  formatDate,
  formatDateTime,
  formatFileSize,
  formatNumber,
  plainSpaces,
} from './format';

// 23:30 UTC on 13 November: already 14 November at UTC+1 and UTC+2.
const LATE_EVENING_UTC = '2026-11-13T23:30:00.000Z';

describe('formatDateTime', () => {
  it('shows an instant in the time zone of the site, with the zone written', () => {
    expect(formatDateTime(LATE_EVENING_UTC, { locale: 'fr', timeZone: 'Africa/Brazzaville' })).toBe(
      '14/11/2026 00:30 UTC+1',
    );
    expect(formatDateTime(LATE_EVENING_UTC, { locale: 'fr', timeZone: 'Africa/Lubumbashi' })).toBe(
      '14/11/2026 01:30 UTC+2',
    );
  });

  it('the same instant can fall on two different days depending on the site', () => {
    const utc = formatDate(LATE_EVENING_UTC, { locale: 'fr', timeZone: 'UTC' });
    const douala = formatDate(LATE_EVENING_UTC, { locale: 'fr', timeZone: 'Africa/Douala' });
    expect([utc, douala]).toEqual(['13/11/2026', '14/11/2026']);
  });

  it('follows the language of the user, not the place', () => {
    expect(formatDateTime(LATE_EVENING_UTC, { locale: 'en', timeZone: 'Africa/Kinshasa' })).toBe(
      '11/14/2026, 12:30 AM GMT+1',
    );
  });

  it('can include seconds and hide the zone', () => {
    expect(
      formatDateTime('2026-11-13T08:05:09Z', {
        locale: 'fr',
        timeZone: 'Africa/Libreville',
        seconds: true,
        showZone: false,
      }),
    ).toBe('13/11/2026 09:05:09');
  });

  it('accepts a Date and never throws on an invalid value', () => {
    expect(formatDateTime(new Date(LATE_EVENING_UTC), { locale: 'fr', timeZone: 'UTC' })).toBe(
      '13/11/2026 23:30 UTC+0',
    );
    expect(formatDateTime('not a date', { locale: 'fr', timeZone: 'UTC' })).toBe('—');
    expect(formatDate('', { locale: 'fr', timeZone: 'UTC' })).toBe('—');
  });
});

describe('formatAmount', () => {
  it('CFA franc (XAF) has no decimals', () => {
    expect(plainSpaces(formatAmount(1234567.891, 'XAF', 'fr'))).toBe('1 234 568 FCFA');
    expect(plainSpaces(formatAmount(1234567.891, 'XAF', 'en'))).toBe('FCFA 1,234,568');
  });

  it('other currencies keep their own decimals', () => {
    expect(plainSpaces(formatAmount(1234.5, 'EUR', 'fr'))).toBe('1 234,50 €');
    expect(plainSpaces(formatAmount(1234.5, 'USD', 'en'))).toBe('$1,234.50');
    expect(plainSpaces(formatAmount(1234.5, 'CDF', 'fr'))).toBe('1 234,50 CDF');
  });
});

describe('formatNumber', () => {
  it('uses the separators of the language', () => {
    expect(plainSpaces(formatNumber(1234567.25, 'fr'))).toBe('1 234 567,25');
    expect(formatNumber(1234567.25, 'en')).toBe('1,234,567.25');
    expect(formatNumber(0.4166, 'fr', { maximumFractionDigits: 2 })).toBe('0,42');
  });
});

describe('formatFileSize', () => {
  it.each([
    [0, 'fr', '0 octet'],
    [512, 'fr', '512 octets'],
    [1536, 'fr', '1,5 ko'],
    [25 * 1024 * 1024, 'fr', '25 Mo'],
    [1536, 'en', '1.5 kB'],
    [3.25 * 1024 * 1024, 'en', '3.3 MB'],
  ])('formats %d bytes in %s', (bytes, locale, expected) => {
    expect(plainSpaces(formatFileSize(bytes, locale))).toBe(expected);
  });
});
