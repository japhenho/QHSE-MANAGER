import { describe, expect, it } from 'vitest';
import type { ChecklistDefinition } from './checklist';
import {
  answerFits,
  createInspectionSchema,
  type InspectionAnswerValue,
  inspectionBlockers,
  inspectionListQuerySchema,
  isInspectionOverdue,
  isOutOfRange,
  needsPhoto,
  nonCompliantPoints,
  saveInspectionAnswerSchema,
  updateInspectionSchema,
} from './inspection';

const id = (n: number) => `0193a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const labels = (text: string) => ({ fr: `DÉMO ${text}`, en: `DEMO ${text}` });
const DEFINITION: ChecklistDefinition = {
  sections: [
    {
      id: id(1),
      labels: labels('Accès'),
      points: [
        {
          id: id(101),
          labels: labels('Balisage'),
          response: { type: 'CONFORMITY' },
          required: true,
          photoRequired: true,
        },
        {
          id: id(102),
          labels: labels('Pression'),
          response: { type: 'NUMBER', unit: 'bar', min: 2, max: 10 },
          required: true,
          photoRequired: false,
        },
      ],
    },
    {
      id: id(2),
      labels: labels('Observations'),
      points: [
        {
          id: id(103),
          labels: labels('Remarque'),
          response: { type: 'TEXT' },
          required: false,
          photoRequired: true,
        },
      ],
    },
  ],
};
const [first, second] = DEFINITION.sections;
const [beacon, pressure] = first?.points ?? [];
const remark = second?.points[0];
if (!beacon || !pressure || !remark) throw new Error('fixture');

const compliant: InspectionAnswerValue = { type: 'CONFORMITY', value: 'COMPLIANT' };
const notCompliant: InspectionAnswerValue = { type: 'CONFORMITY', value: 'NON_COMPLIANT' };
const notApplicable: InspectionAnswerValue = { type: 'CONFORMITY', value: 'NOT_APPLICABLE' };

describe('isInspectionOverdue', () => {
  const now = new Date('2026-12-10T23:30:00Z');
  it('is late once the planned day is over on the site clock', () => {
    // 10 December, 23:30 UTC is already the 11th in Brazzaville (UTC+1).
    expect(
      isInspectionOverdue(
        { status: 'PLANNED', plannedDate: '2026-12-10' },
        'Africa/Brazzaville',
        now,
      ),
    ).toBe(true);
    expect(isInspectionOverdue({ status: 'PLANNED', plannedDate: '2026-12-10' }, 'UTC', now)).toBe(
      false,
    );
  });
  it('is never late once completed, closed or cancelled', () => {
    for (const status of ['COMPLETED', 'CLOSED', 'CANCELLED'] as const) {
      expect(isInspectionOverdue({ status, plannedDate: '2026-01-01' }, 'UTC', now)).toBe(false);
    }
    expect(
      isInspectionOverdue({ status: 'IN_PROGRESS', plannedDate: '2026-01-01' }, 'UTC', now),
    ).toBe(true);
  });
});

describe('answers', () => {
  it('fits only the type its point asks for', () => {
    expect(answerFits(beacon, compliant)).toBe(true);
    expect(answerFits(beacon, { type: 'NUMBER', value: 3 })).toBe(false);
    expect(answerFits(remark, { type: 'TEXT', value: 'ok' })).toBe(true);
  });
  it('flags a number outside the bounds without refusing it', () => {
    expect(isOutOfRange(pressure, { type: 'NUMBER', value: 1 })).toBe(true);
    expect(isOutOfRange(pressure, { type: 'NUMBER', value: 11 })).toBe(true);
    expect(isOutOfRange(pressure, { type: 'NUMBER', value: 2 })).toBe(false);
    expect(isOutOfRange(beacon, compliant)).toBe(false);
  });
  it('needs a photo when the point asks for one, unless not applicable or unanswered', () => {
    expect(needsPhoto(beacon, compliant)).toBe(true);
    expect(needsPhoto(beacon, notApplicable)).toBe(false);
    expect(needsPhoto(beacon, null)).toBe(false);
    expect(needsPhoto(pressure, { type: 'NUMBER', value: 3 })).toBe(false);
  });
});

describe('inspectionBlockers', () => {
  it('lists the required points without answer, then the missing photos', () => {
    expect(inspectionBlockers(DEFINITION, new Map(), new Set())).toEqual([
      { kind: 'answer', section: 1, point: 1 },
      { kind: 'answer', section: 1, point: 2 },
    ]);
    const answers = new Map<string, InspectionAnswerValue>([
      [beacon.id, compliant],
      [pressure.id, { type: 'NUMBER', value: 4 }],
      [remark.id, { type: 'TEXT', value: 'RAS' }],
    ]);
    expect(inspectionBlockers(DEFINITION, answers, new Set())).toEqual([
      { kind: 'photo', section: 1, point: 1 },
      { kind: 'photo', section: 2, point: 1 },
    ]);
    expect(inspectionBlockers(DEFINITION, answers, new Set([beacon.id, remark.id]))).toEqual([]);
  });
  it('lets an optional point stay unanswered, without asking its photo', () => {
    const answers = new Map<string, InspectionAnswerValue>([
      [beacon.id, notApplicable],
      [pressure.id, { type: 'NUMBER', value: 4 }],
    ]);
    expect(inspectionBlockers(DEFINITION, answers, new Set())).toEqual([]);
  });
});

describe('nonCompliantPoints', () => {
  it('gives the "not compliant" points in the order of the definition', () => {
    const answers = new Map<string, InspectionAnswerValue>([
      [beacon.id, notCompliant],
      [pressure.id, { type: 'NUMBER', value: 1 }],
    ]);
    expect(nonCompliantPoints(DEFINITION, answers)).toEqual([
      { point: beacon, section: 1, rank: 1 },
    ]);
    expect(nonCompliantPoints(DEFINITION, new Map([[beacon.id, compliant]]))).toEqual([]);
  });
});

describe('request schemas', () => {
  it('plans on a valid day only', () => {
    const body = {
      siteId: id(1),
      templateId: id(2),
      inspectorId: id(3),
      plannedDate: '2026-12-31',
    };
    expect(createInspectionSchema.safeParse(body).success).toBe(true);
    expect(createInspectionSchema.safeParse({ ...body, plannedDate: '2026-02-30' }).success).toBe(
      false,
    );
  });
  it('changes something when a planned inspection is updated', () => {
    expect(updateInspectionSchema.safeParse({ version: 1 }).success).toBe(false);
    expect(
      updateInspectionSchema.safeParse({ version: 1, plannedDate: '2026-12-31' }).success,
    ).toBe(true);
  });
  it('takes one typed answer, an empty comment meaning none', () => {
    expect(
      saveInspectionAnswerSchema.parse({ version: null, answer: compliant, comment: '  ' }),
    ).toEqual({ version: null, answer: compliant, comment: null });
    expect(
      saveInspectionAnswerSchema.safeParse({
        version: null,
        answer: { type: 'CONFORMITY', value: 'MAYBE' },
      }).success,
    ).toBe(false);
    expect(
      saveInspectionAnswerSchema.safeParse({ version: null, answer: { type: 'TEXT', value: ' ' } })
        .success,
    ).toBe(false);
  });
  it('reads the list filters', () => {
    expect(inspectionListQuerySchema.parse({ overdue: 'true', mine: 'false' })).toMatchObject({
      overdue: true,
      mine: false,
      page: 1,
    });
  });
});
