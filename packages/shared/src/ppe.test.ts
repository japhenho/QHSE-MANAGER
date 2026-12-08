import { describe, expect, it } from 'vitest';
import {
  addDays,
  createPpeIssueSchema,
  createPpeItemSchema,
  ppeDueOn,
  ppeIssueTransitionSchema,
  ppeRenewalState,
  updatePpeItemSchema,
} from './ppe';

const ID = '0190a0b0-0000-7000-8000-000000000001';

describe('ppe catalogue', () => {
  it('normalizes the code and accepts an article that is not renewed on a date', () => {
    const item = createPpeItemSchema.parse({
      code: 'helmet',
      labels: { fr: 'DÉMO Casque', en: 'DEMO Helmet' },
      lifespanMonths: null,
    });
    expect(item.code).toBe('HELMET');
    expect(
      createPpeItemSchema.safeParse({ code: 'BOOTS', labels: { fr: 'x' }, lifespanMonths: 0 })
        .success,
    ).toBe(false);
  });

  it('refuses an update that changes nothing, and the code', () => {
    expect(updatePpeItemSchema.safeParse({ version: 1 }).success).toBe(false);
    expect(updatePpeItemSchema.safeParse({ version: 1, code: 'X1' }).success).toBe(false);
    expect(updatePpeItemSchema.safeParse({ version: 1, lifespanMonths: 12 }).success).toBe(true);
  });
});

describe('ppe issues', () => {
  it('takes a calendar day and an optional size', () => {
    const base = { personId: ID, itemId: ID, issuedOn: '2026-02-29' };
    expect(createPpeIssueSchema.safeParse({ ...base, size: null }).success).toBe(false);
    expect(createPpeIssueSchema.parse({ ...base, issuedOn: '2026-02-28', size: ' 42 ' }).size).toBe(
      '42',
    );
    expect(ppeIssueTransitionSchema.safeParse({ action: 'return', version: 1 }).success).toBe(
      false,
    );
  });

  it('computes the renewal date at the end of a shorter month', () => {
    expect(ppeDueOn('2026-01-31', 1)).toBe('2026-02-28');
    expect(ppeDueOn('2026-03-15', 12)).toBe('2027-03-15');
    expect(ppeDueOn('2026-03-15', null)).toBeNull();
    expect(addDays('2026-12-20', 30)).toBe('2027-01-19');
  });

  it('is due from its date, announced 30 days before, and only while held', () => {
    const held = (dueOn: string | null) => ({ status: 'ISSUED' as const, dueOn });
    expect(ppeRenewalState(held('2026-06-10'), '2026-06-10')).toBe('DUE');
    expect(ppeRenewalState(held('2026-06-10'), '2026-06-09')).toBe('DUE_SOON');
    expect(ppeRenewalState(held('2026-06-10'), '2026-05-11')).toBe('DUE_SOON');
    expect(ppeRenewalState(held('2026-06-10'), '2026-05-10')).toBe('UP_TO_DATE');
    expect(ppeRenewalState(held(null), '2026-05-10')).toBe('NOT_RENEWED');
    expect(ppeRenewalState({ status: 'RETURNED', dueOn: '2026-01-01' }, '2026-05-10')).toBeNull();
    expect(ppeRenewalState({ status: 'LOST', dueOn: null }, '2026-05-10')).toBeNull();
  });
});
