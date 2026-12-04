import { describe, expect, it } from 'vitest';
import { localDateTimeSchema, utcToZonedLocal, zonedLocalToUtc } from './zoned-time';

describe('site wall-clock times', () => {
  it('converts a time read in Brazzaville (UTC+01:00) to UTC and back', () => {
    const instant = zonedLocalToUtc('2026-12-04T10:30', 'Africa/Brazzaville');
    expect(instant?.toISOString()).toBe('2026-12-04T09:30:00.000Z');
    expect(utcToZonedLocal('2026-12-04T09:30:00.000Z', 'Africa/Brazzaville')).toBe(
      '2026-12-04T10:30',
    );
  });

  it('crosses midnight with the offset', () => {
    expect(zonedLocalToUtc('2026-12-05T00:15', 'Africa/Libreville')?.toISOString()).toBe(
      '2026-12-04T23:15:00.000Z',
    );
  });

  it('refuses a time skipped by summer time, and takes the first of a repeated one', () => {
    expect(zonedLocalToUtc('2026-03-29T02:30', 'Europe/Paris')).toBeUndefined();
    expect(zonedLocalToUtc('2026-10-25T02:30', 'Europe/Paris')?.toISOString()).toBe(
      '2026-10-25T00:30:00.000Z',
    );
  });

  it.each(['2026-02-30T10:00', '2026-12-04T24:00', '2026-12-04 10:00', '2026-12-04T10:00Z'])(
    'refuses %s',
    (value) => {
      expect(localDateTimeSchema.safeParse(value).success).toBe(false);
      expect(zonedLocalToUtc(value, 'Africa/Brazzaville')).toBeUndefined();
    },
  );
});
