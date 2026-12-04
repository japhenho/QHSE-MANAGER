import { describe, expect, it } from 'vitest';
import {
  type ChecklistDefinition,
  checklistDefinitionSchema,
  checklistGaps,
  checklistListQuerySchema,
  checklistPointCount,
  createChecklistSchema,
  updateChecklistDraftSchema,
} from './checklist';

const id = (n: number) => `0193a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const labels = (text: string) => ({ fr: `DÉMO ${text}`, en: `DEMO ${text}` });
const point = (
  n: number,
  overrides: Partial<ChecklistDefinition['sections'][number]['points'][number]> = {},
) => ({
  id: id(100 + n),
  labels: labels(`Point ${n}`),
  response: { type: 'CONFORMITY' as const },
  required: true,
  photoRequired: false,
  ...overrides,
});
const COMPLETE: ChecklistDefinition = {
  sections: [
    { id: id(1), labels: labels('Accès'), points: [point(1), point(2)] },
    {
      id: id(2),
      labels: labels('Mesures'),
      points: [point(3, { response: { type: 'NUMBER', unit: 'bar', min: 0, max: 10 } })],
    },
  ],
};

describe('checklistDefinitionSchema', () => {
  it('accepts a complete definition and keeps its order', () => {
    const parsed = checklistDefinitionSchema.parse(COMPLETE);
    expect(parsed.sections.map((section) => section.points.map((p) => p.id))).toEqual([
      [id(101), id(102)],
      [id(103)],
    ]);
    expect(checklistPointCount(parsed)).toBe(3);
  });

  it('refuses an identifier used twice in a version', () => {
    const twice = {
      sections: [{ ...COMPLETE.sections[0]!, points: [point(1), point(1)] }],
    };
    expect(checklistDefinitionSchema.safeParse(twice).success).toBe(false);
    const sectionAsPoint = {
      sections: [{ ...COMPLETE.sections[0]!, points: [point(1, { id: id(1) })] }],
    };
    expect(checklistDefinitionSchema.safeParse(sectionAsPoint).success).toBe(false);
  });

  it('refuses an unknown response type and unknown fields', () => {
    const bad = (response: unknown) =>
      checklistDefinitionSchema.safeParse({
        sections: [{ ...COMPLETE.sections[0]!, points: [{ ...point(1), response }] }],
      }).success;
    expect(bad({ type: 'PHOTO' })).toBe(false);
    expect(bad({ type: 'CONFORMITY', unit: 'bar' })).toBe(false);
    expect(bad({ type: 'NUMBER', unit: '', min: null, max: null })).toBe(true);
  });
});

describe('checklistGaps', () => {
  it('is empty for a complete definition', () => {
    expect(checklistGaps(COMPLETE)).toEqual([]);
  });

  it('needs at least one point', () => {
    expect(checklistGaps({ sections: [] })).toEqual([{ kind: 'no_points' }]);
    expect(
      checklistGaps({ sections: [{ id: id(1), labels: labels('Vide'), points: [] }] }),
    ).toEqual([{ kind: 'no_points' }, { kind: 'empty_section', section: 1 }]);
  });

  it('names each missing label, each empty section and each inverted bound', () => {
    const draft: ChecklistDefinition = {
      sections: [
        {
          id: id(1),
          labels: { fr: 'DÉMO Accès', en: '' },
          points: [
            point(1, { labels: { fr: '', en: 'DEMO' } }),
            point(2, { response: { type: 'NUMBER', unit: '', min: 5, max: 1 } }),
          ],
        },
        { id: id(2), labels: labels('Vide'), points: [] },
      ],
    };
    expect(checklistGaps(draft)).toEqual([
      { kind: 'label', section: 1, point: null, locale: 'en' },
      { kind: 'label', section: 1, point: 1, locale: 'fr' },
      { kind: 'bounds', section: 1, point: 2 },
      { kind: 'empty_section', section: 2 },
    ]);
  });
});

describe('checklist request schemas', () => {
  it('creates a template with a title in every language', () => {
    const body = { title: labels('Inspection'), definition: { sections: [] } };
    expect(createChecklistSchema.safeParse(body).success).toBe(true);
    expect(
      createChecklistSchema.safeParse({ ...body, title: { fr: 'DÉMO', en: '' } }).success,
    ).toBe(false);
  });

  it('replaces a draft with the version read', () => {
    expect(updateChecklistDraftSchema.safeParse({ definition: COMPLETE }).success).toBe(false);
    expect(updateChecklistDraftSchema.safeParse({ version: 1, definition: COMPLETE }).success).toBe(
      true,
    );
  });

  it('lists the active templates of every place by default', () => {
    expect(checklistListQuerySchema.parse({})).toMatchObject({ status: 'ACTIVE', level: 'all' });
  });
});
