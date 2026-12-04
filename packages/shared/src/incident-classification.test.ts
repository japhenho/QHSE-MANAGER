import { describe, expect, it } from 'vitest';
import {
  classificationLabel,
  classificationValueListQuerySchema,
  createClassificationValueSchema,
  type IncidentClassificationKind,
  resolveClassification,
  updateClassificationValueSchema,
} from './incident-classification';

const SITE = '0193a000-0000-7000-8000-000000000001';
const OTHER_SITE = '0193a000-0000-7000-8000-000000000002';
const labels = { fr: 'Presque-accident', en: 'Near miss' };

describe('classification value schemas', () => {
  it('normalises the code to upper case and trims the labels', () => {
    expect(
      createClassificationValueSchema.parse({
        kind: 'EVENT_TYPE',
        code: ' near_miss ',
        labels: { fr: ' Presque-accident ', en: 'Near miss' },
        rank: 2,
      }),
    ).toEqual({ kind: 'EVENT_TYPE', code: 'NEAR_MISS', labels, rank: 2 });
  });

  it('refuses a value without its English label, and says which field is missing', () => {
    const result = createClassificationValueSchema.safeParse({
      kind: 'EVENT_TYPE',
      code: 'NEAR_MISS',
      labels: { fr: 'Presque-accident' },
      rank: 2,
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([['labels', 'en']]);
  });

  it.each([
    { kind: 'EVENT_TYPE', code: 'NEAR_MISS', labels: { fr: '  ', en: 'Near miss' }, rank: 2 },
    { kind: 'EVENT_TYPE', code: 'NEAR_MISS', labels: { ...labels, pt: 'Quase' }, rank: 2 },
    { kind: 'EVENT_TYPE', code: '1ACCIDENT', labels, rank: 2 },
    { kind: 'EVENT_TYPE', code: 'A', labels, rank: 2 },
    { kind: 'EVENT_TYPE', code: 'NEAR-MISS', labels, rank: 2 },
    { kind: 'EVENT_TYPE', code: 'NEAR_MISS', labels, rank: 0 },
    { kind: 'CATEGORY', code: 'NEAR_MISS', labels, rank: 2 },
    { kind: 'EVENT_TYPE', code: 'NEAR_MISS', labels, rank: 2, siteId: 'S1' },
  ])('refuses %j', (input) => {
    expect(createClassificationValueSchema.safeParse(input).success).toBe(false);
  });

  it('never lets an update change the kind, the code or the level', () => {
    expect(updateClassificationValueSchema.safeParse({ version: 1, rank: 3 }).success).toBe(true);
    for (const field of [{ code: 'OTHER' }, { kind: 'SEVERITY' }, { siteId: SITE }]) {
      expect(updateClassificationValueSchema.safeParse({ version: 1, ...field }).success).toBe(
        false,
      );
    }
    expect(updateClassificationValueSchema.safeParse({ version: 1 }).success).toBe(false);
  });

  it('lists active values of every level by default', () => {
    expect(classificationValueListQuerySchema.parse({})).toMatchObject({
      level: 'all',
      status: 'active',
      page: 1,
    });
  });
});

describe('classificationLabel', () => {
  it('uses the language asked for, then the default language, then the code', () => {
    expect(classificationLabel({ code: 'NEAR_MISS', labels }, 'en')).toBe('Near miss');
    expect(classificationLabel({ code: 'NEAR_MISS', labels: { fr: 'Presque' } }, 'en')).toBe(
      'Presque',
    );
    expect(classificationLabel({ code: 'NEAR_MISS', labels: {} }, 'en')).toBe('NEAR_MISS');
  });
});

describe('resolveClassification', () => {
  const value = (
    code: string,
    siteId: string | null,
    rank: number,
    active = true,
    kind: IncidentClassificationKind = 'EVENT_TYPE',
  ) => ({ id: `${code}-${siteId ?? 'tenant'}`, kind, code, siteId, rank, active });

  const values = [
    value('ACCIDENT', null, 1),
    value('NEAR_MISS', null, 2),
    value('OBSERVATION', null, 3),
    value('MAJOR', null, 4, true, 'SEVERITY'),
    // Site S1 relabels NEAR_MISS, withdraws OBSERVATION and adds its own type.
    value('NEAR_MISS', SITE, 2),
    value('OBSERVATION', SITE, 3, false),
    value('SPILL', SITE, 4),
    // Another site's values never apply to S1.
    value('ACCIDENT', OTHER_SITE, 1, false),
  ];

  it('the site value wins over the tenant value when it exists', () => {
    expect(resolveClassification(values, SITE).map((item) => item.id)).toEqual([
      'ACCIDENT-tenant',
      `NEAR_MISS-${SITE}`,
      `SPILL-${SITE}`,
      'MAJOR-tenant',
    ]);
  });

  it('the tenant value applies where the site has none', () => {
    expect(resolveClassification(values, OTHER_SITE).map((item) => item.id)).toEqual([
      'NEAR_MISS-tenant',
      'OBSERVATION-tenant',
      'MAJOR-tenant',
    ]);
  });

  it('without a site, only the tenant values apply', () => {
    expect(resolveClassification(values, null).map((item) => item.id)).toEqual([
      'ACCIDENT-tenant',
      'NEAR_MISS-tenant',
      'OBSERVATION-tenant',
      'MAJOR-tenant',
    ]);
  });
});
