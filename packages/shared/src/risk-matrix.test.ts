import { describe, expect, it } from 'vitest';
import {
  type RiskMatrixDefinition,
  createRiskMatrixSchema,
  emptyRiskMatrixDefinition,
  resolveRiskMatrix,
  riskLevelOf,
  riskMatrixDefinitionSchema,
  riskMatrixGaps,
  riskMatrixTransitionSchema,
} from './risk-matrix';

/** The element at an index the test knows to exist. */
function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`No element ${index}`);
  return item;
}

const labels = (text: string) => ({ fr: `DÉMO ${text}`, en: `DEMO ${text}` });
const LEVELS = ['LOW', 'MEDIUM', 'HIGH', 'EXTREME'] as const;

/** A complete square matrix: the level grows with likelihood + severity. */
function complete(size: number): RiskMatrixDefinition {
  return {
    likelihood: Array.from({ length: size }, (_, i) => ({ labels: labels(`P${i + 1}`) })),
    severity: Array.from({ length: size }, (_, i) => ({ labels: labels(`G${i + 1}`) })),
    levels: [
      { code: 'LOW', labels: labels('faible'), color: 'green', requiresMeasures: false },
      { code: 'MEDIUM', labels: labels('moyen'), color: 'yellow', requiresMeasures: false },
      { code: 'HIGH', labels: labels('élevé'), color: 'orange', requiresMeasures: true },
      { code: 'EXTREME', labels: labels('extrême'), color: 'red', requiresMeasures: true },
    ],
    grid: Array.from({ length: size }, (_, l) =>
      Array.from({ length: size }, (_, s) => {
        const score = (l + 1) * (s + 1);
        const ratio = score / (size * size);
        return LEVELS[ratio <= 0.2 ? 0 : ratio <= 0.4 ? 1 : ratio <= 0.65 ? 2 : 3];
      }),
    ),
  };
}

describe('risk matrix definition', () => {
  it.each([4, 5])('a complete %i × %i matrix is valid and has no gap', (size) => {
    const definition = riskMatrixDefinitionSchema.parse(complete(size));
    expect(riskMatrixGaps(definition)).toEqual([]);
    expect(definition.grid).toHaveLength(size);
  });

  it('a rectangular matrix (3 × 5) is accepted: dimensions are free', () => {
    const definition = complete(5);
    definition.likelihood = definition.likelihood.slice(0, 3);
    definition.grid = definition.grid.slice(0, 3);
    expect(riskMatrixDefinitionSchema.safeParse(definition).success).toBe(true);
  });

  it('refuses a grid whose shape does not match the scales', () => {
    const missingRow = complete(4);
    missingRow.grid = missingRow.grid.slice(0, 3);
    expect(riskMatrixDefinitionSchema.safeParse(missingRow).success).toBe(false);

    const shortRow = complete(4);
    shortRow.grid[2] = at(shortRow.grid, 2).slice(0, 3);
    const result = riskMatrixDefinitionSchema.safeParse(shortRow);
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([['grid', 2]]);
  });

  it('refuses a cell that names no level, and two levels with one code', () => {
    const unknown = complete(4);
    at(unknown.grid, 1)[3] = 'CATASTROPHIC';
    expect(
      riskMatrixDefinitionSchema.safeParse(unknown).error?.issues.map((issue) => issue.path),
    ).toEqual([['grid', 1, 3]]);

    const duplicate = complete(4);
    at(duplicate.levels, 3).code = 'HIGH';
    duplicate.grid = duplicate.grid.map((row) =>
      row.map((cell) => (cell === 'EXTREME' ? 'HIGH' : cell)),
    );
    expect(
      riskMatrixDefinitionSchema.safeParse(duplicate).error?.issues.map((issue) => issue.path),
    ).toEqual([['levels', 3, 'code']]);
  });

  it.each([
    ['a scale of one step', (d: RiskMatrixDefinition) => (d.severity = d.severity.slice(0, 1))],
    [
      'a scale of eleven steps',
      (d: RiskMatrixDefinition) =>
        (d.severity = Array.from({ length: 11 }, () => ({ labels: labels('x') }))),
    ],
    ['a single level', (d: RiskMatrixDefinition) => (d.levels = d.levels.slice(0, 1))],
    [
      'a colour out of the palette',
      (d: RiskMatrixDefinition) => Object.assign(at(d.levels, 0), { color: '#00ff00' }),
    ],
    [
      'a label missing a language',
      (d: RiskMatrixDefinition) => Object.assign(at(d.likelihood, 0), { labels: { fr: 'DÉMO' } }),
    ],
  ])('refuses %s', (_, change) => {
    const definition = complete(4);
    change(definition);
    expect(riskMatrixDefinitionSchema.safeParse(definition).success).toBe(false);
  });

  it('normalises level codes to upper case', () => {
    const definition = complete(4);
    at(definition.levels, 0).code = 'low';
    expect(at(riskMatrixDefinitionSchema.parse(definition).levels, 0).code).toBe('LOW');
  });
});

describe('gaps before publication', () => {
  it('lists every open cell and every empty label, ranks counted from 1', () => {
    const definition = complete(4);
    at(definition.grid, 0)[3] = null;
    at(definition.grid, 3)[0] = null;
    at(definition.severity, 1).labels.en = '  ';
    at(definition.levels, 2).labels.fr = '';
    expect(riskMatrixGaps(riskMatrixDefinitionSchema.parse(definition))).toEqual([
      { kind: 'label', part: 'severity', rank: 2, locale: 'en' },
      { kind: 'label', part: 'level', rank: 3, locale: 'fr' },
      { kind: 'cell', likelihood: 1, severity: 4 },
      { kind: 'cell', likelihood: 4, severity: 1 },
    ]);
  });

  it('an empty draft is valid but lacks everything', () => {
    const empty = emptyRiskMatrixDefinition(4, 5);
    expect(riskMatrixDefinitionSchema.safeParse(empty).success).toBe(true);
    const gaps = riskMatrixGaps(empty);
    expect(gaps.filter((gap) => gap.kind === 'cell')).toHaveLength(20);
    // 4 + 5 steps and 2 levels, in two languages.
    expect(gaps.filter((gap) => gap.kind === 'label')).toHaveLength(22);
  });
});

describe('level of a cell', () => {
  it('reads likelihood and severity ranks from 1', () => {
    const definition = complete(5);
    expect(riskLevelOf(definition, 1, 1)?.code).toBe('LOW');
    expect(riskLevelOf(definition, 5, 5)?.code).toBe('EXTREME');
    expect(riskLevelOf(definition, 5, 5)?.requiresMeasures).toBe(true);
  });

  it('answers null out of the grid or on an open cell', () => {
    const definition = complete(4);
    at(definition.grid, 0)[0] = null;
    expect(riskLevelOf(definition, 1, 1)).toBeNull();
    expect(riskLevelOf(definition, 5, 1)).toBeNull();
    expect(riskLevelOf(definition, 0, 1)).toBeNull();
  });
});

describe('resolution on a site', () => {
  const SITE = '0193a000-0000-7000-8000-000000000001';
  const OTHER = '0193a000-0000-7000-8000-000000000002';
  const tenant = { siteId: null, id: 'tenant-v3' };
  const own = { siteId: SITE, id: 'site-v1' };

  it('the site version wins over the tenant version', () => {
    expect(resolveRiskMatrix([tenant, own], SITE)).toEqual({ ...own, origin: 'site' });
  });

  it('otherwise the tenant version applies', () => {
    expect(resolveRiskMatrix([tenant, own], OTHER)).toEqual({ ...tenant, origin: 'tenant' });
  });

  it('nothing published: nothing applies', () => {
    expect(resolveRiskMatrix([own], OTHER)).toBeNull();
  });
});

describe('requests', () => {
  it('creates the tenant matrix without a site, a site matrix with one', () => {
    expect(createRiskMatrixSchema.safeParse({ definition: complete(4) }).success).toBe(true);
    expect(
      createRiskMatrixSchema.safeParse({
        siteId: '0193a000-0000-7000-8000-000000000001',
        definition: complete(4),
      }).success,
    ).toBe(true);
    expect(
      createRiskMatrixSchema.safeParse({ definition: complete(4), level: 'tenant' }).success,
    ).toBe(false);
  });

  it('a transition names a known action and the version read', () => {
    expect(riskMatrixTransitionSchema.safeParse({ action: 'publish', version: 1 }).success).toBe(
      true,
    );
    expect(riskMatrixTransitionSchema.safeParse({ action: 'delete', version: 1 }).success).toBe(
      false,
    );
    expect(riskMatrixTransitionSchema.safeParse({ action: 'retire' }).success).toBe(false);
  });
});
