import { describe, expect, it } from 'vitest';
import {
  checkDueState,
  equipmentAvailability,
  nextCheckDueOn,
  recordEquipmentCheckFieldsSchema,
} from './equipment-checks';

const PLAN = '0193a000-0000-7000-8000-000000000c01';

describe('equipment checks', () => {
  it('is due on the first day until a check, then the check day plus the interval', () => {
    expect(
      nextCheckDueOn({ intervalMonths: 6, firstDueOn: '2026-12-15', lastPerformedOn: null }),
    ).toBe('2026-12-15');
    expect(
      nextCheckDueOn({
        intervalMonths: 1,
        firstDueOn: '2026-01-01',
        lastPerformedOn: '2026-01-31',
      }),
    ).toBe('2026-02-28');
  });

  it('is overdue the day after its due day and due soon within thirty days', () => {
    expect(checkDueState('2026-12-09', '2026-12-10')).toBe('OVERDUE');
    expect(checkDueState('2026-12-10', '2026-12-10')).toBe('DUE_SOON');
    expect(checkDueState('2027-01-09', '2026-12-10')).toBe('DUE_SOON');
    expect(checkDueState('2027-01-10', '2026-12-10')).toBe('UP_TO_DATE');
  });

  it('derives availability from status, mandatory overdue checks and non-conformities', () => {
    const today = '2026-12-10';
    const plan = { mandatory: true, nextDueOn: '2027-06-01', lastResult: 'CONFORMING' as const };
    expect(equipmentAvailability({ status: 'IN_SERVICE', plans: [plan] }, today)).toEqual({
      available: true,
      reasons: [],
    });
    // A check not mandatory, overdue, or with reservations, leaves it available.
    expect(
      equipmentAvailability(
        {
          status: 'IN_SERVICE',
          plans: [
            { mandatory: false, nextDueOn: '2026-01-01', lastResult: null },
            { ...plan, lastResult: 'RESERVATIONS' },
          ],
        },
        today,
      ).available,
    ).toBe(true);
    expect(
      equipmentAvailability(
        {
          status: 'OUT_OF_SERVICE',
          plans: [
            { ...plan, nextDueOn: '2026-12-09' },
            { ...plan, lastResult: 'NONCONFORMING' },
          ],
        },
        today,
      ),
    ).toEqual({
      available: false,
      reasons: ['not_in_service', 'check_overdue', 'nonconforming'],
    });
  });

  it('asks observations unless conforming, and a reason with a correction', () => {
    const base = {
      planId: PLAN,
      performedOn: '2026-12-10',
      performedBy: 'DÉMO Organisme',
      result: 'CONFORMING',
    };
    expect(recordEquipmentCheckFieldsSchema.safeParse(base).success).toBe(true);
    expect(
      recordEquipmentCheckFieldsSchema.safeParse({
        ...base,
        result: 'NONCONFORMING',
        observations: ' ',
      }).success,
    ).toBe(false);
    expect(
      recordEquipmentCheckFieldsSchema.safeParse({ ...base, correctsCheckId: PLAN }).success,
    ).toBe(false);
    expect(
      recordEquipmentCheckFieldsSchema.safeParse({
        ...base,
        correctsCheckId: PLAN,
        correctionReason: 'DÉMO Mauvaise date',
      }).success,
    ).toBe(true);
  });
});
