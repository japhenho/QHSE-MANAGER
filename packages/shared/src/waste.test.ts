import { describe, expect, it } from 'vitest';
import {
  createWasteLotSchema,
  createWasteTypeSchema,
  isFutureDay,
  sumWasteQuantities,
  updateWasteLotSchema,
  wasteQuantitySchema,
  wasteQuantityUnits,
} from './waste';

const ID = '0193b3a0-0000-7000-8000-000000000001';
const labels = { fr: 'DÉMO Chiffons souillés', en: 'DEMO Soiled rags' };

describe('waste', () => {
  it('quantities are positive decimals with 3 decimals at most, summed exactly', () => {
    expect(wasteQuantitySchema.safeParse('12.5').success).toBe(true);
    expect(wasteQuantitySchema.safeParse('0.001').success).toBe(true);
    expect(wasteQuantitySchema.safeParse('0').success).toBe(false);
    expect(wasteQuantitySchema.safeParse('0.000').success).toBe(false);
    expect(wasteQuantitySchema.safeParse('-1').success).toBe(false);
    expect(wasteQuantitySchema.safeParse('1.2345').success).toBe(false);
    expect(wasteQuantitySchema.safeParse('1e3').success).toBe(false);
    expect(wasteQuantityUnits('1.5')).toBe(1500n);
    expect(sumWasteQuantities(['0.1', '0.2'])).toBe('0.3');
    expect(sumWasteQuantities(['999999999999999.999', '0.001'])).toBe('1000000000000000');
    expect(sumWasteQuantities([])).toBe('0');
  });

  it('a type accepts at least one route, with distinct codes', () => {
    const base = { code: 'demo_rags', labels, hazardous: true, unit: 'KG' };
    const route = { code: 'DEMO_ROUTE_A', labels: { fr: 'DÉMO Filière A', en: 'DEMO Route A' } };
    const parsed = createWasteTypeSchema.parse({ ...base, routes: [route] });
    expect(parsed.code).toBe('DEMO_RAGS');
    expect(createWasteTypeSchema.safeParse({ ...base, routes: [] }).success).toBe(false);
    expect(createWasteTypeSchema.safeParse({ ...base, routes: [route, route] }).success).toBe(
      false,
    );
    expect(createWasteTypeSchema.safeParse({ ...base, unit: 'G', routes: [route] }).success).toBe(
      false,
    );
  });

  it('a lot has a calendar day; a correction always carries a reason and a change', () => {
    const lot = {
      siteId: ID,
      typeId: ID,
      quantity: '3',
      producedOn: '2026-02-30',
      storageLocation: 'DÉMO Aire 1',
    };
    expect(createWasteLotSchema.safeParse(lot).success).toBe(false);
    expect(createWasteLotSchema.safeParse({ ...lot, producedOn: '2026-02-28' }).success).toBe(true);
    expect(updateWasteLotSchema.safeParse({ version: 1, quantity: '2' }).success).toBe(false);
    expect(updateWasteLotSchema.safeParse({ version: 1, reason: 'Pesée' }).success).toBe(false);
    expect(
      updateWasteLotSchema.safeParse({ version: 1, reason: 'Pesée', quantity: '2' }).success,
    ).toBe(true);
  });

  it('a day is in the future after today on the clocks of the site', () => {
    const now = new Date('2026-03-01T23:30:00Z');
    expect(isFutureDay('2026-03-02', 'Africa/Douala', now)).toBe(false);
    expect(isFutureDay('2026-03-02', 'UTC', now)).toBe(true);
    expect(isFutureDay('2026-03-01', 'UTC', now)).toBe(false);
  });
});
