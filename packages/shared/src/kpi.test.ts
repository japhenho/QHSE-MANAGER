import { describe, expect, it } from 'vitest';
import {
  applicableVersion,
  computeKpi,
  createKpiDefinitionSchema,
  type KpiDefinitionContent,
  kpiDefinitionGaps,
  kpiResultsQuerySchema,
  monthsBetween,
} from './kpi';

const RATE: KpiDefinitionContent = {
  name: { fr: 'DÉMO Taux de fréquence', en: 'DEMO Frequency rate' },
  unit: { fr: 'par million d’heures', en: 'per million hours' },
  kind: 'LAGGING',
  formula: 'RATE',
  numerator: { source: 'INCIDENTS', eventTypes: ['ACCIDENT'], severities: [] },
  denominator: { source: 'WORKED_HOURS', population: 'ALL' },
  factor: 1_000_000,
  decimals: 2,
};

describe('computeKpi', () => {
  it('computes a rate with the factor of the definition, by hand', () => {
    // 3 accidents over 250 000 hours: 3 × 1 000 000 / 250 000 = 12; per 200 000: 2.4.
    expect(computeKpi(RATE, 3, 250_000)).toEqual({ value: 12, reason: null });
    expect(computeKpi({ ...RATE, factor: 200_000 }, 3, 250_000)).toEqual({
      value: 2.4,
      reason: null,
    });
  });

  it('never gives zero for a missing or zero denominator', () => {
    expect(computeKpi(RATE, 3, null)).toEqual({ value: null, reason: 'hours_missing' });
    expect(computeKpi(RATE, 0, 0)).toEqual({ value: null, reason: 'denominator_zero' });
    expect(computeKpi({ formula: 'PERCENTAGE', factor: null }, 0, 0)).toEqual({
      value: null,
      reason: 'denominator_zero',
    });
  });

  it('computes a percentage and a count', () => {
    // 7 actions completed on time out of 8 due: 87.5 %.
    expect(computeKpi({ formula: 'PERCENTAGE', factor: null }, 7, 8)).toEqual({
      value: 87.5,
      reason: null,
    });
    expect(computeKpi({ formula: 'COUNT', factor: null }, 0, null)).toEqual({
      value: 0,
      reason: null,
    });
  });
});

describe('kpiDefinitionGaps', () => {
  it('accepts a coherent definition', () => {
    expect(kpiDefinitionGaps(RATE)).toEqual([]);
  });

  it('refuses a rate without factor or without hours, hours as numerator', () => {
    expect(kpiDefinitionGaps({ ...RATE, factor: null })).toEqual(['rate_needs_factor']);
    expect(
      kpiDefinitionGaps({
        ...RATE,
        denominator: { source: 'ACTIONS_DUE', completedOnTime: false },
      }),
    ).toEqual(['rate_needs_hours']);
    expect(
      kpiDefinitionGaps({
        ...RATE,
        formula: 'COUNT',
        numerator: { source: 'WORKED_HOURS', population: 'ALL' },
      }),
    ).toEqual(['hours_as_numerator', 'count_with_denominator', 'count_with_factor']);
    expect(kpiDefinitionGaps({ ...RATE, formula: 'PERCENTAGE', factor: null })).toEqual([
      'percentage_needs_count',
    ]);
  });

  it('is enforced by the request schema, with no default factor', () => {
    const body = { code: 'demo-tf1', effectiveFrom: '2026-01', content: RATE };
    expect(createKpiDefinitionSchema.parse(body).code).toBe('DEMO-TF1');
    const withoutFactor: Partial<KpiDefinitionContent> = { ...RATE };
    delete withoutFactor.factor;
    expect(createKpiDefinitionSchema.safeParse({ ...body, content: withoutFactor }).success).toBe(
      false,
    );
    expect(
      createKpiDefinitionSchema.safeParse({ ...body, content: { ...RATE, factor: null } }).success,
    ).toBe(false);
  });
});

describe('periods and versions', () => {
  it('lists the months of a period across a year', () => {
    expect(monthsBetween('2025-11', '2026-02')).toEqual([
      '2025-11',
      '2025-12',
      '2026-01',
      '2026-02',
    ]);
    expect(kpiResultsQuerySchema.safeParse({ from: '2026-03', to: '2026-01' }).success).toBe(false);
    expect(kpiResultsQuerySchema.safeParse({ from: '2024-01', to: '2026-01' }).success).toBe(false);
    expect(kpiResultsQuerySchema.safeParse({ from: '2024-02', to: '2026-01' }).success).toBe(true);
  });

  it('takes the version in force at the last month of the period', () => {
    const versions = [
      { number: 1, effectiveFrom: '2026-01' },
      { number: 2, effectiveFrom: '2026-07' },
      { number: 3, effectiveFrom: '2026-07' },
    ];
    expect(applicableVersion(versions, '2025-12')).toBeUndefined();
    expect(applicableVersion(versions, '2026-06')?.number).toBe(1);
    expect(applicableVersion(versions, '2026-07')?.number).toBe(3);
  });
});
