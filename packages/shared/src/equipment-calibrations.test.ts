import { describe, expect, it } from 'vitest';
import {
  type CalibrationInForce,
  calibrationDueOn,
  calibrationDueState,
  calibrationResult,
  calibrationReviewFrom,
  calibrationStateOn,
  decimalUnits,
  recordEquipmentCalibrationFieldsSchema,
} from './equipment-calibrations';
import { equipmentAvailability } from './equipment-checks';

const FIELDS = {
  performedOn: '2026-12-01',
  performedBy: 'Laboratoire',
  quantity: 'Pression',
  unit: 'bar',
  tolerance: '0.5',
  asFoundDeviation: '0.2',
  intervalMonths: '12',
};

describe('equipment calibrations', () => {
  it('reads decimals exactly, in millionths', () => {
    expect(decimalUnits('1.5')).toBe(1_500_000n);
    expect(decimalUnits('-0.000001')).toBe(-1n);
    expect(decimalUnits('12')).toBe(12_000_000n);
  });

  it('computes the result from the deviations and the tolerance, bounds included', () => {
    const tolerance = '0.5';
    expect(calibrationResult({ tolerance, asFoundDeviation: '-0.5', asLeftDeviation: null })).toBe(
      'WITHIN_TOLERANCE',
    );
    expect(
      calibrationResult({ tolerance, asFoundDeviation: '0.500001', asLeftDeviation: null }),
    ).toBe('OUT_OF_TOLERANCE');
    expect(calibrationResult({ tolerance, asFoundDeviation: '0.8', asLeftDeviation: '0.1' })).toBe(
      'ADJUSTED',
    );
    expect(calibrationResult({ tolerance, asFoundDeviation: '0.8', asLeftDeviation: '-0.6' })).toBe(
      'OUT_OF_TOLERANCE',
    );
    // An adjustment of an instrument found within tolerance changes nothing to the result.
    expect(calibrationResult({ tolerance, asFoundDeviation: '0.1', asLeftDeviation: '0' })).toBe(
      'WITHIN_TOLERANCE',
    );
  });

  it('is due its interval after its day', () => {
    expect(calibrationDueOn('2026-01-31', 1)).toBe('2026-02-28');
    expect(calibrationDueOn('2026-06-15', 12)).toBe('2027-06-15');
  });

  it('accepts decimals as text and refuses a zero tolerance, an inverted range, a lone reason', () => {
    expect(recordEquipmentCalibrationFieldsSchema.parse(FIELDS).intervalMonths).toBe(12);
    const refused = (change: Record<string, string>) =>
      recordEquipmentCalibrationFieldsSchema.safeParse({ ...FIELDS, ...change }).success;
    expect(refused({ tolerance: '0' })).toBe(false);
    expect(refused({ tolerance: '1e3' })).toBe(false);
    expect(refused({ asFoundDeviation: '0.1234567' })).toBe(false);
    expect(refused({ rangeMin: '10', rangeMax: '5' })).toBe(false);
    expect(refused({ rangeMin: '0', rangeMax: '10' })).toBe(true);
    expect(refused({ correctionReason: 'Erreur' })).toBe(false);
    expect(refused({ asLeftDeviation: '' })).toBe(true);
  });

  const history: CalibrationInForce[] = [
    { rank: 1, performedOn: '2026-01-10', dueOn: '2026-07-10', result: 'WITHIN_TOLERANCE' },
    { rank: 2, performedOn: '2026-07-01', dueOn: '2027-01-01', result: 'ADJUSTED' },
    { rank: 3, performedOn: '2026-09-01', dueOn: '2027-03-01', result: 'OUT_OF_TOLERANCE' },
  ];

  it('says whether an instrument was calibrated on a day', () => {
    expect(calibrationStateOn(history, '2026-01-09')).toBe('NEVER_CALIBRATED');
    // Readings between the first calibration and the adjusted one are to review.
    expect(calibrationStateOn(history, '2026-03-01')).toBe('UNDER_REVIEW');
    expect(calibrationStateOn(history, '2026-07-01')).toBe('UNDER_REVIEW');
    expect(calibrationStateOn(history, '2026-09-01')).toBe('OUT_OF_TOLERANCE');
    expect(calibrationStateOn(history.slice(0, 1), '2026-07-11')).toBe('OVERDUE');
    expect(calibrationStateOn(history.slice(0, 1), '2026-07-10')).toBe('CALIBRATED');
  });

  it('names the readings to review after a calibration found out of tolerance', () => {
    expect(calibrationReviewFrom(history, history[0]!)).toBeUndefined();
    expect(calibrationReviewFrom(history, history[1]!)).toBe('2026-01-10');
    expect(calibrationReviewFrom(history.slice(1), history[1]!)).toBeNull();
  });

  it('puts never calibrated and out of tolerance before due days', () => {
    const today = '2026-12-10';
    expect(calibrationDueState({ dueOn: null, result: null }, today)).toBe('NEVER_CALIBRATED');
    expect(calibrationDueState({ dueOn: '2027-12-01', result: 'OUT_OF_TOLERANCE' }, today)).toBe(
      'OUT_OF_TOLERANCE',
    );
    expect(calibrationDueState({ dueOn: '2026-12-01', result: 'ADJUSTED' }, today)).toBe('OVERDUE');
  });

  it('makes an instrument unavailable without a current calibration in tolerance', () => {
    const base = { status: 'IN_SERVICE' as const, plans: [] };
    const today = '2026-12-10';
    expect(equipmentAvailability({ ...base, calibration: null }, today).available).toBe(true);
    expect(
      equipmentAvailability({ ...base, calibration: { dueOn: null, result: null } }, today).reasons,
    ).toEqual(['calibration_missing']);
    expect(
      equipmentAvailability(
        { ...base, calibration: { dueOn: '2026-12-09', result: 'WITHIN_TOLERANCE' } },
        today,
      ).reasons,
    ).toEqual(['calibration_overdue']);
    expect(
      equipmentAvailability(
        { ...base, calibration: { dueOn: '2027-12-09', result: 'OUT_OF_TOLERANCE' } },
        today,
      ).reasons,
    ).toEqual(['out_of_tolerance']);
    expect(
      equipmentAvailability(
        { ...base, calibration: { dueOn: '2026-12-10', result: 'ADJUSTED' } },
        today,
      ).available,
    ).toBe(true);
  });
});
