import { describe, expect, it } from 'vitest';
import {
  createPermitTypeSchema,
  emptyPermitTypeDefinition,
  permitApprovalCount,
  type PermitTypeDefinition,
  permitTypeDefinitionSchema,
  permitTypeGaps,
  resolvePermitTypes,
} from './permits';

const id = (n: number) => `0193a000-0000-7000-8000-${String(n).padStart(12, '0')}`;

const complete = (overrides: Partial<PermitTypeDefinition> = {}): PermitTypeDefinition => ({
  maxDurationHours: 12,
  extensions: { maxCount: 2, maxHours: 4 },
  approvals: {
    steps: [
      { id: id(1), permission: 'permit:approve', count: 1 },
      { id: id(2), permission: 'task-analysis:validate', count: 2 },
    ],
    separationOfDuties: true,
  },
  qualificationTypeIds: [id(10)],
  taskAnalysisRequired: true,
  checklistTemplateId: id(20),
  lockoutRequired: false,
  contractorsClearedRequired: false,
  ...overrides,
});

describe('permit type definition', () => {
  it('accepts a complete definition and finds nothing missing', () => {
    const definition = permitTypeDefinitionSchema.parse(complete());
    expect(
      permitTypeGaps(definition, {
        usableQualificationTypeIds: new Set([id(10)]),
        checklistUsable: true,
      }),
    ).toEqual([]);
    expect(permitApprovalCount(definition)).toBe(3);
  });

  it('starts a draft with one approval and strict separation of duties', () => {
    const draft = emptyPermitTypeDefinition(id(1));
    expect(permitTypeDefinitionSchema.safeParse(draft).success).toBe(true);
    expect(draft.approvals.separationOfDuties).toBe(true);
    expect(permitTypeGaps(draft)).toEqual([{ kind: 'max_duration' }]);
  });

  it('refuses out-of-range values, unknown permissions and duplicates', () => {
    const invalid: unknown[] = [
      { ...complete(), maxDurationHours: 0 },
      { ...complete(), maxDurationHours: 721 },
      { ...complete(), extensions: { maxCount: 11, maxHours: 4 } },
      {
        ...complete(),
        approvals: {
          steps: [{ id: id(1), permission: 'permit:everything', count: 1 }],
          separationOfDuties: true,
        },
      },
      {
        ...complete(),
        approvals: {
          steps: [{ id: id(1), permission: 'permit:approve', count: 0 }],
          separationOfDuties: true,
        },
      },
      {
        ...complete(),
        approvals: {
          steps: [
            { id: id(1), permission: 'permit:approve', count: 1 },
            { id: id(1), permission: 'risk:validate', count: 1 },
          ],
          separationOfDuties: true,
        },
      },
      { ...complete(), qualificationTypeIds: [id(10), id(10)] },
      { ...complete(), unknown: true },
    ];
    for (const value of invalid) {
      expect(permitTypeDefinitionSchema.safeParse(value).success).toBe(false);
    }
  });

  it('reports an incoherent configuration', () => {
    expect(
      permitTypeGaps(
        complete({
          maxDurationHours: null,
          extensions: { maxCount: 2, maxHours: null },
          approvals: { steps: [], separationOfDuties: false },
        }),
      ),
    ).toEqual([{ kind: 'max_duration' }, { kind: 'extensions' }, { kind: 'no_approval' }]);
    expect(permitTypeGaps(complete({ extensions: { maxCount: 0, maxHours: 4 } }))).toEqual([
      { kind: 'extensions' },
    ]);
    expect(
      permitTypeGaps(complete({ maxDurationHours: 8, extensions: { maxCount: 1, maxHours: 9 } })),
    ).toEqual([{ kind: 'extension_too_long' }]);
    expect(
      permitTypeGaps(
        complete({
          approvals: {
            steps: [
              { id: id(1), permission: 'permit:approve', count: 1 },
              { id: id(2), permission: 'permit:approve', count: 1 },
            ],
            separationOfDuties: true,
          },
        }),
      ),
    ).toEqual([{ kind: 'duplicate_approval', step: 2 }]);
  });

  it('reports unusable references only when the server knows them', () => {
    const definition = complete();
    expect(permitTypeGaps(definition)).toEqual([]);
    expect(
      permitTypeGaps(definition, { usableQualificationTypeIds: new Set(), checklistUsable: false }),
    ).toEqual([{ kind: 'qualification_type', id: id(10) }, { kind: 'checklist' }]);
    expect(
      permitTypeGaps(complete({ checklistTemplateId: null }), {
        usableQualificationTypeIds: new Set([id(10)]),
        checklistUsable: false,
      }),
    ).toEqual([]);
  });

  it('normalises the code of a new type', () => {
    const parsed = createPermitTypeSchema.parse({
      code: ' hot_work ',
      title: { fr: 'DÉMO Travail à chaud', en: 'DEMO Hot work' },
      definition: complete(),
    });
    expect(parsed.code).toBe('HOT_WORK');
    expect(createPermitTypeSchema.safeParse({ ...parsed, code: '1HOT' }).success).toBe(false);
  });
});

describe('resolvePermitTypes', () => {
  const S1 = id(101);
  const S2 = id(102);
  const types = [
    { name: 'tenant hot work', code: 'HOT_WORK', siteId: null },
    { name: 'tenant height', code: 'HEIGHT', siteId: null },
    { name: 'S1 hot work', code: 'HOT_WORK', siteId: S1 },
    { name: 'S2 confined', code: 'CONFINED', siteId: S2 },
  ];

  it('prefers the site’s type of a code, then the tenant’s, by code', () => {
    expect(resolvePermitTypes(types, S1).map((type) => type.name)).toEqual([
      'tenant height',
      'S1 hot work',
    ]);
    expect(resolvePermitTypes(types, S2).map((type) => type.name)).toEqual([
      'S2 confined',
      'tenant height',
      'tenant hot work',
    ]);
  });

  it('keeps the site’s type even when it comes first or last', () => {
    expect(resolvePermitTypes([...types].reverse(), S1).map((type) => type.name)).toEqual([
      'tenant height',
      'S1 hot work',
    ]);
  });
});
