import { describe, expect, it } from 'vitest';
import {
  applicableVersion,
  computeKpi,
  createKpiDefinitionSchema,
  type KpiDefinitionContent,
  kpiDefinitionContentSchema,
  kpiDefinitionGaps,
  kpiMeasureHasRecords,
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

describe('environmental measures', () => {
  const total = (numerator: KpiDefinitionContent['numerator']): KpiDefinitionContent => ({
    ...RATE,
    formula: 'COUNT',
    numerator,
    denominator: null,
    factor: null,
  });

  it('accepts each measure with its options and refuses unknown ones', () => {
    for (const numerator of [
      { source: 'WASTE_PRODUCED', wasteType: 'DEMO_HUILES' },
      { source: 'SPILLS', media: ['SOIL', 'SEA'] },
      { source: 'SPILLED_QUANTITY', unit: 'L', media: [] },
      { source: 'EMISSION_READINGS', parameters: ['DEMO_PH'], exceededOnly: true },
      { source: 'CONSUMPTION', item: 'DEMO_EAU' },
    ] satisfies KpiDefinitionContent['numerator'][]) {
      expect(kpiDefinitionContentSchema.safeParse(total(numerator)).success).toBe(true);
    }
    const parse = (numerator: unknown) =>
      kpiDefinitionContentSchema.safeParse({ ...total({ source: 'SPILLS', media: [] }), numerator })
        .success;
    expect(parse({ source: 'SPILLED_QUANTITY', unit: 'GAL', media: [] })).toBe(false);
    expect(parse({ source: 'SPILLS', media: ['SOIL', 'SOIL'] })).toBe(false);
    expect(
      parse({
        source: 'EMISSION_READINGS',
        parameters: ['DEMO_PH', 'DEMO_PH'],
        exceededOnly: false,
      }),
    ).toBe(false);
    expect(parse({ source: 'WASTE_PRODUCED', wasteType: '' })).toBe(false);
    expect(parse({ source: 'CONSUMPTION', item: 'DEMO_EAU', factor: 2 })).toBe(false);
  });

  it('an unknown consumption is never zero, on either side', () => {
    const share: Parameters<typeof computeKpi>[0] = {
      formula: 'PERCENTAGE',
      factor: null,
      denominator: { source: 'CONSUMPTION', item: 'DEMO_EAU' },
    };
    expect(computeKpi(share, null, 10)).toEqual({ value: null, reason: 'consumption_missing' });
    expect(computeKpi(share, 2, null)).toEqual({ value: null, reason: 'consumption_missing' });
    expect(computeKpi({ formula: 'COUNT', factor: null }, null, null)).toEqual({
      value: null,
      reason: 'consumption_missing',
    });
    expect(computeKpi(share, 2.5, 10)).toEqual({ value: 25, reason: null });
    // A rate on hours still names the hours.
    expect(computeKpi(RATE, 4, null)).toEqual({ value: null, reason: 'hours_missing' });
  });

  it('lists records for counted records only', () => {
    expect(kpiMeasureHasRecords({ source: 'SPILLED_QUANTITY', unit: 'L', media: [] })).toBe(true);
    expect(kpiMeasureHasRecords({ source: 'WASTE_PRODUCED', wasteType: 'DEMO_HUILES' })).toBe(true);
    expect(kpiMeasureHasRecords({ source: 'CONSUMPTION', item: 'DEMO_EAU' })).toBe(false);
    expect(kpiMeasureHasRecords({ source: 'WORKED_HOURS', population: 'ALL' })).toBe(false);
  });

  it('never puts hours as a numerator, whatever the denominator', () => {
    expect(
      kpiDefinitionGaps({
        ...RATE,
        formula: 'PERCENTAGE',
        numerator: { source: 'WORKED_HOURS', population: 'ALL' },
        denominator: { source: 'CONSUMPTION', item: 'DEMO_EAU' },
        factor: null,
      }),
    ).toEqual(['hours_as_numerator']);
  });
});
