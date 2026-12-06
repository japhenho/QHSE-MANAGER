import { describe, expect, it } from 'vitest';
import {
  addMonths,
  type FitnessEntry,
  fitnessOn,
  fitOn,
  grantQualificationSchema,
  personEligibility,
  qualificationEnd,
  qualificationState,
  qualificationValidOn,
  recordFitnessSchema,
  updateQualificationTypeSchema,
} from './qualifications';

const period = { obtainedOn: '2026-03-10', expiresOn: '2027-03-10', withdrawnOn: null };

describe('qualification periods', () => {
  it('adds months on the calendar, down to the last day of a shorter month', () => {
    expect(addMonths('2026-03-10', 12)).toBe('2027-03-10');
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-11-30', 3)).toBe('2027-02-28');
  });

  it('takes the end given, else the default validity of the type, else none', () => {
    expect(qualificationEnd('2026-03-10', '2026-06-01', 12)).toBe('2026-06-01');
    expect(qualificationEnd('2026-03-10', undefined, 24)).toBe('2028-03-10');
    expect(qualificationEnd('2026-03-10', undefined, null)).toBeNull();
  });

  it('is valid from the day obtained to the end day inclusive, never after', () => {
    expect(qualificationState(period, '2026-03-09')).toBe('NOT_YET_VALID');
    expect(qualificationValidOn(period, '2026-03-10')).toBe(true);
    expect(qualificationValidOn(period, '2027-03-10')).toBe(true);
    expect(qualificationState(period, '2027-03-11')).toBe('EXPIRED');
    expect(qualificationValidOn({ ...period, expiresOn: null }, '2099-01-01')).toBe(true);
  });

  it('is never valid from the day it was withdrawn', () => {
    const withdrawn = { ...period, withdrawnOn: '2026-06-15' };
    expect(qualificationValidOn(withdrawn, '2026-06-14')).toBe(true);
    expect(qualificationState(withdrawn, '2026-06-15')).toBe('WITHDRAWN');
    expect(qualificationState(withdrawn, '2028-01-01')).toBe('WITHDRAWN');
  });
});

const entry = (overrides: Partial<FitnessEntry>): FitnessEntry => ({
  status: 'FIT',
  assessedOn: '2026-01-05',
  validUntil: '2026-12-31',
  recordedAt: '2026-01-05T08:00:00.000Z',
  ...overrides,
});

describe('fitness', () => {
  it('is unknown, hence not fit, before any assessment', () => {
    expect(fitnessOn([], '2026-05-01')).toBeNull();
    expect(fitOn([], '2026-05-01')).toBe(false);
    expect(fitOn([entry({})], '2026-01-04')).toBe(false);
  });

  it('holds to its last day; fit with restrictions is fit', () => {
    expect(fitOn([entry({})], '2026-12-31')).toBe(true);
    expect(fitOn([entry({})], '2027-01-01')).toBe(false);
    expect(fitOn([entry({ status: 'FIT_WITH_RESTRICTIONS' })], '2026-06-01')).toBe(true);
  });

  it('follows the latest assessment, the latest recorded on the same day', () => {
    const history = [
      entry({}),
      entry({ status: 'UNFIT', assessedOn: '2026-04-01', validUntil: null }),
      entry({
        assessedOn: '2026-04-01',
        recordedAt: '2026-04-01T15:00:00.000Z',
        validUntil: '2026-09-30',
      }),
    ];
    expect(fitOn(history, '2026-03-31')).toBe(true);
    expect(fitnessOn(history, '2026-04-01')?.status).toBe('FIT');
    expect(fitOn(history.slice(0, 2), '2026-04-01')).toBe(false);
    expect(fitOn(history.slice(0, 2), '2026-11-01')).toBe(false);
  });
});

describe('eligibility', () => {
  const HOT = 'type-hot';
  const HEIGHT = 'type-height';
  it('needs fitness and a valid qualification of every required type on the day', () => {
    const input = {
      qualifications: [{ ...period, typeId: HOT }],
      fitness: [entry({ validUntil: '2027-12-31' })],
      requiredTypeIds: [HOT, HEIGHT, HOT],
      day: '2026-06-01',
    };
    expect(personEligibility(input)).toEqual({
      eligible: false,
      fit: true,
      missingTypeIds: [HEIGHT],
    });
    expect(personEligibility({ ...input, requiredTypeIds: [HOT] }).eligible).toBe(true);
    expect(personEligibility({ ...input, requiredTypeIds: [HOT], day: '2027-03-11' })).toEqual({
      eligible: false,
      fit: true,
      missingTypeIds: [HOT],
    });
    expect(personEligibility({ ...input, requiredTypeIds: [], fitness: [] }).eligible).toBe(false);
  });
});

describe('schemas', () => {
  it('refuses an end before the day obtained', () => {
    const base = { typeId: '0193a000-0000-7000-8000-000000000001', obtainedOn: '2026-03-10' };
    expect(grantQualificationSchema.safeParse(base).success).toBe(true);
    expect(grantQualificationSchema.safeParse({ ...base, expiresOn: '2026-03-09' }).success).toBe(
      false,
    );
  });

  it('asks a last day of a fit status, none of an unfit one', () => {
    const base = { assessedOn: '2026-03-10' };
    expect(recordFitnessSchema.safeParse({ ...base, status: 'FIT' }).success).toBe(false);
    expect(
      recordFitnessSchema.safeParse({ ...base, status: 'FIT', validUntil: '2026-03-01' }).success,
    ).toBe(false);
    expect(
      recordFitnessSchema.safeParse({ ...base, status: 'UNFIT', validUntil: '2026-12-01' }).success,
    ).toBe(false);
    expect(recordFitnessSchema.safeParse({ ...base, status: 'UNFIT' }).success).toBe(true);
  });

  it('refuses a type change that changes nothing', () => {
    expect(updateQualificationTypeSchema.safeParse({ version: 1 }).success).toBe(false);
    expect(
      updateQualificationTypeSchema.safeParse({ version: 1, defaultValidityMonths: null }).success,
    ).toBe(true);
  });
});
