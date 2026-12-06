import { describe, expect, it } from 'vitest';
import {
  currentPeriod,
  isFuturePeriod,
  parseWorkedHoursCsv,
  periodsOfYear,
  WORKED_HOURS_IMPORT_MAX_LINES,
  WORKED_HOURS_MAX,
  workedHoursEntrySchema,
} from './worked-hours';

const SITE = '0193a000-0000-7000-8000-0000000000e1';

describe('periods', () => {
  it('are the months of the site clocks: 31 Dec 23:30 UTC is already January in Douala', () => {
    const now = new Date('2026-12-31T23:30:00Z');
    expect(currentPeriod('Africa/Douala', now)).toBe('2027-01');
    expect(currentPeriod('UTC', now)).toBe('2026-12');
    expect(isFuturePeriod('2027-01', 'UTC', now)).toBe(true);
    expect(isFuturePeriod('2027-01', 'Africa/Douala', now)).toBe(false);
    expect(isFuturePeriod('2026-11', 'UTC', now)).toBe(false);
  });

  it('lists the twelve months of a year', () => {
    expect(periodsOfYear(2026)).toEqual([
      '2026-01',
      '2026-02',
      '2026-03',
      '2026-04',
      '2026-05',
      '2026-06',
      '2026-07',
      '2026-08',
      '2026-09',
      '2026-10',
      '2026-11',
      '2026-12',
    ]);
  });
});

describe('an entry', () => {
  const entry = {
    siteId: SITE,
    period: '2026-11',
    category: 'OWN_STAFF',
    hours: 1200,
    version: null,
  };

  it('accepts whole hours from zero to the maximum', () => {
    expect(workedHoursEntrySchema.parse({ ...entry, hours: 0 }).hours).toBe(0);
    expect(workedHoursEntrySchema.parse({ ...entry, hours: WORKED_HOURS_MAX }).hours).toBe(
      WORKED_HOURS_MAX,
    );
  });

  it.each([
    { hours: -1 },
    { hours: 12.5 },
    { hours: WORKED_HOURS_MAX + 1 },
    { period: '2026-13' },
    { period: '2026-1' },
    { category: 'VISITORS' },
    { version: 0 },
    { reason: '   ' },
  ])('refuses %o', (change) => {
    expect(workedHoursEntrySchema.safeParse({ ...entry, ...change }).success).toBe(false);
  });
});

describe('an import file', () => {
  it('reads French headers in any order, `;`, BOM, quotes and spaced thousands', () => {
    const file =
      '\uFEFFCatégorie;Site;Période;Heures\r\n' +
      'Personnel propre;DEMO-S1;2026-10;"12 500"\r\n' +
      '\r\n' +
      'sous-traitants;DEMO-S1;2026-10;0\r\n';
    expect(parseWorkedHoursCsv(file)).toEqual({
      lines: [
        { line: 2, siteCode: 'DEMO-S1', period: '2026-10', category: 'OWN_STAFF', hours: 12500 },
        { line: 4, siteCode: 'DEMO-S1', period: '2026-10', category: 'CONTRACTORS', hours: 0 },
      ],
      errors: [],
    });
  });

  it('reads English headers with `,` and category codes', () => {
    const file = 'site,period,category,hours\nDEMO-S2,2026-09,CONTRACTORS,800\n';
    expect(parseWorkedHoursCsv(file).lines).toEqual([
      { line: 2, siteCode: 'DEMO-S2', period: '2026-09', category: 'CONTRACTORS', hours: 800 },
    ]);
  });

  it('names each faulty line and why, counting the header as line 1', () => {
    const file = [
      'site;periode;categorie;heures',
      'DEMO-S1;2026-10;OWN_STAFF;-5',
      'DEMO-S1;10/2026;OWN_STAFF;5',
      'DEMO-S1;2026-10;visiteurs;5',
      ';2026-10;OWN_STAFF;5',
      'DEMO-S1;2026-10;OWN_STAFF',
      'DEMO-S1;2026-10;OWN_STAFF;12,5',
      'DEMO-S1;2026-11;OWN_STAFF;10',
      'demo-s1;2026-11;personnel propre;10',
      `DEMO-S1;2026-12;OWN_STAFF;${String(WORKED_HOURS_MAX + 1)}`,
    ].join('\n');
    expect(parseWorkedHoursCsv(file).errors).toEqual([
      { line: 2, reason: 'hours' },
      { line: 3, reason: 'period' },
      { line: 4, reason: 'category' },
      { line: 5, reason: 'site' },
      { line: 6, reason: 'columns' },
      { line: 7, reason: 'hours' },
      { line: 9, reason: 'duplicate' },
      { line: 10, reason: 'hours' },
    ]);
  });

  it('refuses a file without the four columns, an empty one, and one too long', () => {
    expect(parseWorkedHoursCsv('site;heures\nDEMO-S1;5').errors).toEqual([
      { line: 1, reason: 'header' },
    ]);
    expect(parseWorkedHoursCsv('').errors).toEqual([{ line: 1, reason: 'empty' }]);
    expect(parseWorkedHoursCsv('site;periode;categorie;heures\n').errors).toEqual([
      { line: 1, reason: 'empty' },
    ]);
    const long = ['site;periode;categorie;heures'];
    for (let index = 0; index <= WORKED_HOURS_IMPORT_MAX_LINES; index += 1) {
      long.push(`S${String(index)};2026-01;OWN_STAFF;1`);
    }
    expect(parseWorkedHoursCsv(long.join('\n')).errors).toEqual([
      { line: 1, reason: 'too_many_lines' },
    ]);
  });
});
