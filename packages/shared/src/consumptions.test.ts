import { describe, expect, it } from 'vitest';
import {
  consumptionEntrySchema,
  consumptionPeriodMissing,
  consumptionQuantityUnits,
  formatConsumptionQuantityUnits,
  parseConsumptionCsv,
} from './consumptions';

const SITE = '0193d000-0000-7000-8000-000000000001';
const ITEM = '0193d000-0000-7000-8000-000000000002';

describe('consumption quantities', () => {
  it('counts in thousandths and writes a canonical text', () => {
    expect(consumptionQuantityUnits('12.5')).toBe(12_500n);
    expect(consumptionQuantityUnits('0')).toBe(0n);
    expect(formatConsumptionQuantityUnits(consumptionQuantityUnits('0012.500'))).toBe('12.5');
    expect(formatConsumptionQuantityUnits(0n)).toBe('0');
  });

  it('accepts zero as an entry and refuses a negative or a too precise quantity', () => {
    const entry = { siteId: SITE, period: '2026-11', itemId: ITEM, version: null };
    expect(consumptionEntrySchema.safeParse({ ...entry, quantity: '0' }).success).toBe(true);
    expect(consumptionEntrySchema.safeParse({ ...entry, quantity: '1250.125' }).success).toBe(true);
    expect(consumptionEntrySchema.safeParse({ ...entry, quantity: '-1' }).success).toBe(false);
    expect(consumptionEntrySchema.safeParse({ ...entry, quantity: '1.2345' }).success).toBe(false);
    expect(consumptionEntrySchema.safeParse({ ...entry, quantity: '' }).success).toBe(false);
    expect(
      consumptionEntrySchema.safeParse({ ...entry, quantity: '1', period: '2026-13' }).success,
    ).toBe(false);
  });

  it('a month misses every active item not entered; zero counts as entered', () => {
    expect(consumptionPeriodMissing(['a', 'b', 'c'], ['b'])).toEqual(['a', 'c']);
    expect(consumptionPeriodMissing(['a'], ['a'])).toEqual([]);
  });
});

describe('consumption import', () => {
  it('reads French headers, a decimal comma and spaces between thousands', () => {
    const parsed = parseConsumptionCsv(
      '\uFEFFSite;Période;Poste;Quantité\nS1;2026-10;EAU;1 250,5\n\nS1;2026-10;GAZOLE;0\n',
    );
    expect(parsed.errors).toEqual([]);
    expect(parsed.lines).toEqual([
      { line: 2, siteCode: 'S1', period: '2026-10', itemCode: 'EAU', quantity: '1250.5' },
      { line: 4, siteCode: 'S1', period: '2026-10', itemCode: 'GAZOLE', quantity: '0' },
    ]);
  });

  it('reads English headers in any order with a comma separator', () => {
    const parsed = parseConsumptionCsv('quantity,item,month,site\n12.25,POWER,2026-09,S2');
    expect(parsed.lines).toEqual([
      { line: 2, siteCode: 'S2', period: '2026-09', itemCode: 'POWER', quantity: '12.25' },
    ]);
  });

  it('names each faulty line and never mixes them with the good ones', () => {
    const parsed = parseConsumptionCsv(
      [
        'site;periode;poste;quantite',
        'S1;2026-10;EAU;10',
        ';2026-10;EAU;10',
        'S1;10-2026;EAU;10',
        'S1;2026-10;;10',
        'S1;2026-11;EAU;-3',
        's1;2026-10;eau;12',
        'S1;2026-10',
      ].join('\n'),
    );
    expect(parsed.errors).toEqual([
      { line: 3, reason: 'site' },
      { line: 4, reason: 'period' },
      { line: 5, reason: 'item' },
      { line: 6, reason: 'quantity' },
      { line: 7, reason: 'duplicate' },
      { line: 8, reason: 'columns' },
    ]);
    expect(parsed.lines).toHaveLength(1);
  });

  it('refuses a file without the four columns or without lines', () => {
    expect(parseConsumptionCsv('site;periode;quantite\nS1;2026-10;1').errors).toEqual([
      { line: 1, reason: 'header' },
    ]);
    expect(parseConsumptionCsv('site;periode;poste;quantite\n').errors).toEqual([
      { line: 1, reason: 'empty' },
    ]);
    expect(parseConsumptionCsv('').errors).toEqual([{ line: 1, reason: 'empty' }]);
  });
});
