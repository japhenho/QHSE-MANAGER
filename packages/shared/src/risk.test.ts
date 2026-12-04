import { describe, expect, it } from 'vitest';
import {
  assessRisk,
  createRiskSchema,
  riskAssessmentBlockers,
  riskListQuerySchema,
  updateRiskAssessmentSchema,
  updateRiskSchema,
} from './risk';
import type { RiskMatrixDefinition } from './risk-matrix';

const labels = (text: string) => ({ fr: `DÉMO ${text}`, en: `DEMO ${text}` });

/** 4 × 4: LOW below a score of 4, HIGH (measures required) from 4 on. */
const MATRIX: RiskMatrixDefinition = {
  likelihood: [1, 2, 3, 4].map((n) => ({ labels: labels(`P${n}`) })),
  severity: [1, 2, 3, 4].map((n) => ({ labels: labels(`G${n}`) })),
  levels: [
    { code: 'LOW', labels: labels('Faible'), color: 'green', requiresMeasures: false },
    { code: 'HIGH', labels: labels('Élevé'), color: 'red', requiresMeasures: true },
  ],
  grid: [1, 2, 3, 4].map((l) => [1, 2, 3, 4].map((s) => (l * s < 4 ? 'LOW' : 'HIGH'))),
};

const rating = (likelihood: number | null, severity: number | null) => ({ likelihood, severity });
const MEASURE = { description: 'DÉMO Garde-corps', status: 'EXISTING' as const };

describe('assessRisk', () => {
  it('reads both levels from the grid, likelihood first', () => {
    const levels = assessRisk(MATRIX, rating(4, 2), rating(1, 2));
    expect(levels.initial?.code).toBe('HIGH');
    expect(levels.residual?.code).toBe('LOW');
  });

  it('gives no level for a missing or out-of-range rating', () => {
    const levels = assessRisk(MATRIX, rating(null, 2), rating(5, 1));
    expect(levels).toEqual({ initial: null, residual: null });
  });
});

describe('riskAssessmentBlockers', () => {
  const assessment = (initial = rating(4, 4), residual = rating(1, 1), measures = [MEASURE]) => ({
    initial,
    residual,
    measures,
  });

  it('is empty for a complete assessment with its measures', () => {
    expect(riskAssessmentBlockers(MATRIX, assessment())).toEqual([]);
  });

  it('needs a matrix', () => {
    expect(riskAssessmentBlockers(null, assessment())).toEqual(['no_matrix']);
  });

  it('needs every rating', () => {
    expect(riskAssessmentBlockers(MATRIX, assessment(rating(4, null)))).toEqual([
      'assessment_incomplete',
    ]);
    expect(riskAssessmentBlockers(MATRIX, assessment(rating(4, 4), rating(null, 1)))).toEqual([
      'assessment_incomplete',
    ]);
  });

  it('refuses a rating outside the matrix scales', () => {
    expect(riskAssessmentBlockers(MATRIX, assessment(rating(5, 4)))).toEqual([
      'rating_out_of_range',
    ]);
  });

  it('needs a measure when the initial or the residual level demands one', () => {
    expect(riskAssessmentBlockers(MATRIX, assessment(rating(4, 4), rating(1, 1), []))).toEqual([
      'measures_required',
    ]);
    expect(riskAssessmentBlockers(MATRIX, assessment(rating(1, 1), rating(2, 2), []))).toEqual([
      'measures_required',
    ]);
    expect(riskAssessmentBlockers(MATRIX, assessment(rating(1, 1), rating(1, 2), []))).toEqual([]);
  });
});

describe('risk request schemas', () => {
  const site = '0193a000-0000-7000-8000-0000000000e1';

  it('creates a risk with every field, trimmed', () => {
    const parsed = createRiskSchema.parse({
      siteId: site,
      activity: '  DÉMO Chargement  ',
      hazard: 'DÉMO Chute',
      consequences: 'DÉMO Blessure',
    });
    expect(parsed.activity).toBe('DÉMO Chargement');
    expect(
      createRiskSchema.safeParse({ siteId: site, activity: 'x', hazard: '', consequences: 'y' })
        .success,
    ).toBe(false);
  });

  it('changes something, with the version', () => {
    expect(updateRiskSchema.safeParse({ version: 1 }).success).toBe(false);
    expect(updateRiskSchema.safeParse({ version: 1, hazard: 'DÉMO Chute' }).success).toBe(true);
  });

  it('refuses a level sent by the client', () => {
    const body = {
      version: 1,
      initial: rating(1, 1),
      residual: rating(1, 1),
      measures: [],
    };
    expect(updateRiskAssessmentSchema.safeParse(body).success).toBe(true);
    expect(
      updateRiskAssessmentSchema.safeParse({ ...body, initial: { ...rating(1, 1), level: 'LOW' } })
        .success,
    ).toBe(false);
    expect(updateRiskAssessmentSchema.safeParse({ ...body, residualLevel: 'LOW' }).success).toBe(
      false,
    );
  });

  it('refuses a rank below 1 and too many measures', () => {
    const body = { version: 1, initial: rating(0, 1), residual: rating(1, 1), measures: [] };
    expect(updateRiskAssessmentSchema.safeParse(body).success).toBe(false);
    expect(
      updateRiskAssessmentSchema.safeParse({
        ...body,
        initial: rating(1, 1),
        measures: Array.from({ length: 31 }, () => MEASURE),
      }).success,
    ).toBe(false);
  });

  it('lists the active risks by default', () => {
    expect(riskListQuerySchema.parse({})).toMatchObject({ status: 'ACTIVE', sort: 'number' });
    expect(riskListQuerySchema.parse({ unassessed: 'true' }).unassessed).toBe(true);
    expect(riskListQuerySchema.safeParse({ residualLevel: 'low' }).success).toBe(false);
  });
});
