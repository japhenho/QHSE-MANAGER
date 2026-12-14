import { describe, expect, it } from 'vitest';
import {
  createEmissionLimitSchema,
  emissionInstrumentFlagged,
  emissionLimitInForce,
  emissionLimitResult,
  recordEmissionReadingFieldsSchema,
} from './emissions';

const POINT = '0193d000-0000-7000-8000-000000000001';
const PARAMETER = '0193d000-0000-7000-8000-000000000002';

describe('emission limits', () => {
  it('compares exactly, bounds included in the allowed range', () => {
    const limit = { minValue: '6.5', maxValue: '8.5' };
    expect(emissionLimitResult('8.5', limit)).toBe('WITHIN');
    expect(emissionLimitResult('8.500001', limit)).toBe('EXCEEDED');
    expect(emissionLimitResult('6.5', limit)).toBe('WITHIN');
    expect(emissionLimitResult('6.499999', limit)).toBe('EXCEEDED');
    expect(emissionLimitResult('-1', { minValue: null, maxValue: '0' })).toBe('WITHIN');
    expect(emissionLimitResult('1000000', { minValue: '0.1', maxValue: null })).toBe('WITHIN');
    expect(emissionLimitResult('12', null)).toBe('NO_LIMIT');
  });

  it('takes the latest limit effective on or before the day', () => {
    const limits = [
      { id: 'a', effectiveFrom: '2026-01-01', minValue: null, maxValue: '50' },
      { id: 'c', effectiveFrom: '2026-09-01', minValue: null, maxValue: '30' },
      { id: 'b', effectiveFrom: '2026-06-01', minValue: null, maxValue: '40' },
    ];
    expect(emissionLimitInForce(limits, '2025-12-31')).toBeNull();
    expect(emissionLimitInForce(limits, '2026-01-01')?.id).toBe('a');
    expect(emissionLimitInForce(limits, '2026-08-31')?.id).toBe('b');
    expect(emissionLimitInForce(limits, '2026-09-01')?.id).toBe('c');
  });

  it('needs a bound, never a minimum above the maximum', () => {
    const base = { parameterId: PARAMETER, effectiveFrom: '2026-01-01', origin: 'DÉMO' };
    expect(createEmissionLimitSchema.safeParse({ ...base, maxValue: '50' }).success).toBe(true);
    expect(createEmissionLimitSchema.safeParse(base).success).toBe(false);
    expect(
      createEmissionLimitSchema.safeParse({ ...base, minValue: '9', maxValue: '8.5' }).success,
    ).toBe(false);
    expect(
      createEmissionLimitSchema.safeParse({ ...base, minValue: 'x', maxValue: '8.5' }).success,
    ).toBe(false);
  });

  it('flags an instrument that was not calibrated on the day', () => {
    expect(emissionInstrumentFlagged(null)).toBe(false);
    expect(emissionInstrumentFlagged('CALIBRATED')).toBe(false);
    expect(emissionInstrumentFlagged('OVERDUE')).toBe(true);
    expect(emissionInstrumentFlagged('NEVER_CALIBRATED')).toBe(true);
  });
});

describe('emission readings', () => {
  const base = { pointId: POINT, parameterId: PARAMETER, sampledOn: '2026-03-02', value: '12.5' };

  it('takes a decimal value and empty optional fields', () => {
    const parsed = recordEmissionReadingFieldsSchema.parse({
      ...base,
      method: '',
      equipmentId: '',
    });
    expect(parsed).toMatchObject({ value: '12.5', method: undefined, equipmentId: undefined });
    expect(recordEmissionReadingFieldsSchema.safeParse({ ...base, value: '1e3' }).success).toBe(
      false,
    );
  });

  it('gives a reason to a correction, and only to it', () => {
    expect(
      recordEmissionReadingFieldsSchema.safeParse({ ...base, correctsReadingId: POINT }).success,
    ).toBe(false);
    expect(
      recordEmissionReadingFieldsSchema.safeParse({
        ...base,
        correctsReadingId: POINT,
        correctionReason: 'DÉMO Erreur de saisie',
      }).success,
    ).toBe(true);
    expect(
      recordEmissionReadingFieldsSchema.safeParse({ ...base, correctionReason: 'DÉMO' }).success,
    ).toBe(false);
  });
});
