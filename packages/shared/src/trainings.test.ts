import { describe, expect, it } from 'vitest';
import {
  createTrainingCourseSchema,
  createTrainingSessionSchema,
  recordTrainingParticipantSchema,
  trainingPassed,
  trainingSessionBlockers,
  updateTrainingSessionSchema,
} from './trainings';

const TYPE = '0190a0b0-0000-7000-8000-000000000001';

describe('training courses', () => {
  it('takes a validity only with a delivered qualification', () => {
    const base = { code: 'h2s_aware', labels: { fr: 'DÉMO H2S', en: 'DEMO H2S' } };
    expect(
      createTrainingCourseSchema.parse({ ...base, qualificationTypeId: TYPE, validityMonths: 12 })
        .code,
    ).toBe('H2S_AWARE');
    expect(
      createTrainingCourseSchema.safeParse({
        ...base,
        qualificationTypeId: null,
        validityMonths: null,
      }).success,
    ).toBe(true);
    expect(
      createTrainingCourseSchema.safeParse({
        ...base,
        qualificationTypeId: null,
        validityMonths: 6,
      }).success,
    ).toBe(false);
  });
});

describe('training sessions', () => {
  const session = {
    courseId: TYPE,
    siteId: TYPE,
    startsOn: '2026-12-01',
    endsOn: '2026-12-02',
    trainer: ' DÉMO Formateur ',
  };

  it('ends on or after its first day', () => {
    expect(createTrainingSessionSchema.parse(session).trainer).toBe('DÉMO Formateur');
    expect(
      createTrainingSessionSchema.safeParse({
        ...session,
        startsOn: '2026-12-01',
        endsOn: '2026-12-01',
      }).success,
    ).toBe(true);
    expect(
      createTrainingSessionSchema.safeParse({ ...session, endsOn: '2026-11-30' }).success,
    ).toBe(false);
  });

  it('changes something when patched', () => {
    expect(updateTrainingSessionSchema.safeParse({ version: 1 }).success).toBe(false);
    expect(updateTrainingSessionSchema.safeParse({ version: 1, trainer: 'X' }).success).toBe(true);
  });

  it('gives a result only to a person present', () => {
    const record = (attendance: string | null, result: string | null) =>
      recordTrainingParticipantSchema.safeParse({ version: 1, attendance, result }).success;
    expect(record('PRESENT', 'PASSED')).toBe(true);
    expect(record('PRESENT', null)).toBe(true);
    expect(record('ABSENT', null)).toBe(true);
    expect(record('ABSENT', 'FAILED')).toBe(false);
    expect(record(null, 'PASSED')).toBe(false);
    expect(record(null, null)).toBe(true);
  });
});

describe('trainingSessionBlockers', () => {
  it('lists what keeps a session from being validated', () => {
    expect(
      trainingSessionBlockers({ endsOn: '2026-12-07', today: '2026-12-06', participants: [] }),
    ).toEqual(['not_ended', 'no_participant']);
    expect(
      trainingSessionBlockers({
        endsOn: '2026-12-06',
        today: '2026-12-06',
        participants: [
          { attendance: null, result: null },
          { attendance: 'PRESENT', result: null },
        ],
      }),
    ).toEqual(['attendance_missing', 'result_missing']);
    expect(
      trainingSessionBlockers({
        endsOn: '2026-12-05',
        today: '2026-12-06',
        participants: [
          { attendance: 'ABSENT', result: null },
          { attendance: 'PRESENT', result: 'FAILED' },
        ],
      }),
    ).toEqual([]);
  });

  it('delivers only to a person present who passed', () => {
    expect(trainingPassed({ attendance: 'PRESENT', result: 'PASSED' })).toBe(true);
    expect(trainingPassed({ attendance: 'PRESENT', result: 'FAILED' })).toBe(false);
    expect(trainingPassed({ attendance: 'ABSENT', result: null })).toBe(false);
    expect(trainingPassed({ attendance: null, result: null })).toBe(false);
  });
});
