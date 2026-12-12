import { describe, expect, it } from 'vitest';
import { createSpillSchema, spillBlockers, updateSpillSchema } from './spills';

const SITE = '0193a000-0000-7000-8000-0000000000e1';
const base = {
  siteId: SITE,
  occurredAtLocal: '2026-12-10T08:30',
  product: 'DÉMO Gazole',
  estimatedQuantity: '120',
  unit: 'L',
  media: ['SOIL'],
};

describe('Spill requests', () => {
  it('need a positive estimate, one medium at least and distinct media', () => {
    expect(createSpillSchema.safeParse(base).success).toBe(true);
    expect(createSpillSchema.safeParse({ ...base, estimatedQuantity: '0' }).success).toBe(false);
    expect(createSpillSchema.safeParse({ ...base, estimatedQuantity: '1.2345' }).success).toBe(
      false,
    );
    expect(createSpillSchema.safeParse({ ...base, media: [] }).success).toBe(false);
    expect(createSpillSchema.safeParse({ ...base, media: ['SEA', 'SEA'] }).success).toBe(false);
    expect(createSpillSchema.safeParse({ ...base, status: 'CLOSED' }).success).toBe(false);
  });

  it('accept a recovered quantity of zero, never a negative one', () => {
    expect(updateSpillSchema.safeParse({ version: 1, recoveredQuantity: '0' }).success).toBe(true);
    expect(updateSpillSchema.safeParse({ version: 1, recoveredQuantity: '-1' }).success).toBe(
      false,
    );
    expect(updateSpillSchema.safeParse({ version: 1 }).success).toBe(false);
    expect(updateSpillSchema.safeParse({ version: 1, siteId: SITE }).success).toBe(false);
  });
});

describe('spillBlockers', () => {
  const empty = { containmentMeasures: null, cleanupMeasures: null, recoveredQuantity: null };
  it('asks for what each forward step needs', () => {
    expect(spillBlockers({ status: 'DECLARED', ...empty })).toEqual([
      'containment_measures_missing',
    ]);
    expect(
      spillBlockers({ status: 'CONTAINED', ...empty, containmentMeasures: 'Barrage absorbant' }),
    ).toEqual(['cleanup_measures_missing']);
    expect(
      spillBlockers({
        status: 'CLEANED',
        containmentMeasures: 'Barrage absorbant',
        cleanupMeasures: '  ',
        recoveredQuantity: null,
      }),
    ).toEqual(['cleanup_measures_missing', 'recovered_quantity_missing']);
    expect(
      spillBlockers({
        status: 'CLEANED',
        containmentMeasures: 'Barrage absorbant',
        cleanupMeasures: 'Terre excavée',
        recoveredQuantity: '0',
      }),
    ).toEqual([]);
    expect(spillBlockers({ status: 'CLOSED', ...empty })).toEqual([]);
  });
});
