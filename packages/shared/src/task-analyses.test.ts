import { describe, expect, it } from 'vitest';
import type { RiskMatrixDefinition } from './risk-matrix';
import {
  createTaskAnalysisSchema,
  type TaskAnalysisContent,
  taskAnalysisBlockers,
  taskAnalysisContentSchema,
  taskAnalysisHazardLevels,
  updateTaskAnalysisSchema,
} from './task-analyses';

const label = (text: string) => ({ fr: `DÉMO ${text}`, en: `DEMO ${text}` });
/** 2 × 2: likelihood 2 and severity 2 is HIGH, which demands measures. */
const MATRIX: RiskMatrixDefinition = {
  likelihood: [{ labels: label('rare') }, { labels: label('fréquent') }],
  severity: [{ labels: label('léger') }, { labels: label('grave') }],
  levels: [
    { code: 'LOW', labels: label('faible'), color: 'green', requiresMeasures: false },
    { code: 'HIGH', labels: label('élevé'), color: 'red', requiresMeasures: true },
  ],
  grid: [
    ['LOW', 'LOW'],
    ['LOW', 'HIGH'],
  ],
};
const STEP = '0190a0b0-0000-7000-8000-000000000001';
const HAZARD = '0190a0b0-0000-7000-8000-000000000002';

function content(overrides: Partial<TaskAnalysisContent['steps'][number]['hazards'][number]> = {}) {
  return taskAnalysisContentSchema.parse({
    steps: [
      {
        id: STEP,
        description: ' Isoler la zone ',
        hazards: [
          {
            id: HAZARD,
            description: 'Chute',
            initial: { likelihood: 2, severity: 2 },
            measures: [{ description: 'Balisage' }],
            residual: { likelihood: 1, severity: 2 },
            justification: null,
            ...overrides,
          },
        ],
      },
    ],
  });
}

describe('task analysis contract', () => {
  it('trims texts and refuses a repeated id', () => {
    expect(content().steps[0]?.description).toBe('Isoler la zone');
    expect(
      taskAnalysisContentSchema.safeParse({
        steps: [
          { id: STEP, description: '', hazards: [] },
          { id: STEP, description: '', hazards: [] },
        ],
      }).success,
    ).toBe(false);
  });

  it('starts with an empty team and changes something when patched', () => {
    const created = createTaskAnalysisSchema.parse({ siteId: STEP, title: ' DÉMO Levage ' });
    expect(created).toEqual({ siteId: STEP, title: 'DÉMO Levage', team: '' });
    expect(updateTaskAnalysisSchema.safeParse({ version: 1 }).success).toBe(false);
    expect(updateTaskAnalysisSchema.safeParse({ version: 1, team: '' }).success).toBe(true);
  });
});

describe('taskAnalysisBlockers', () => {
  it('lets a complete analysis through', () => {
    expect(taskAnalysisBlockers(MATRIX, content())).toEqual([]);
  });

  it('needs a matrix and a step', () => {
    expect(taskAnalysisBlockers(null, { steps: [] })).toEqual([
      { kind: 'no_matrix' },
      { kind: 'no_step' },
    ]);
  });

  it('locates what is missing, in reading order', () => {
    const empty = taskAnalysisContentSchema.parse({
      steps: [
        { id: STEP, description: '', hazards: [] },
        {
          id: '0190a0b0-0000-7000-8000-000000000003',
          description: 'Lever',
          hazards: [
            {
              id: HAZARD,
              description: '',
              initial: { likelihood: null, severity: 1 },
              measures: [{ description: '' }],
              residual: { likelihood: 3, severity: 1 },
              justification: null,
            },
          ],
        },
      ],
    });
    expect(taskAnalysisBlockers(MATRIX, empty)).toEqual([
      { kind: 'step_text', step: 1 },
      { kind: 'no_hazard', step: 1 },
      { kind: 'hazard_text', step: 2, hazard: 1 },
      { kind: 'measure_text', step: 2, hazard: 1, measure: 1 },
      { kind: 'rating', step: 2, hazard: 1, which: 'initial' },
      { kind: 'rating', step: 2, hazard: 1, which: 'residual' },
    ]);
    expect(taskAnalysisBlockers(MATRIX, content({ measures: [] }))).toEqual([
      { kind: 'no_measure', step: 1, hazard: 1 },
    ]);
  });

  it('asks a justification when the residual level still demands measures', () => {
    const high = { residual: { likelihood: 2, severity: 2 } };
    expect(taskAnalysisBlockers(MATRIX, content(high))).toEqual([
      { kind: 'justification', step: 1, hazard: 1 },
    ]);
    expect(
      taskAnalysisBlockers(MATRIX, content({ ...high, justification: 'Travail de nuit exclu' })),
    ).toEqual([]);
  });

  it('computes the levels of a hazard on the matrix', () => {
    const levels = taskAnalysisHazardLevels(MATRIX, content().steps[0]!.hazards[0]!);
    expect([levels.initial?.code, levels.residual?.code]).toEqual(['HIGH', 'LOW']);
    expect(taskAnalysisHazardLevels(null, content().steps[0]!.hazards[0]!)).toEqual({
      initial: null,
      residual: null,
    });
  });
});
