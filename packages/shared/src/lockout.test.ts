import { describe, expect, it } from 'vitest';
import {
  createIsolationPointSchema,
  isolationAllowedOnPermit,
  isolationPointTransitionSchema,
  lockoutCleared,
  lockoutVerified,
  updateIsolationPointSchema,
} from './lockout';
import { PERMIT_ERROR_REASONS } from './work-permits';

const points = (...statuses: Parameters<typeof lockoutVerified>[0][number]['status'][]) =>
  statuses.map((status) => ({ status }));

describe('lockoutVerified', () => {
  it('needs at least one retained point', () => {
    expect(lockoutVerified([])).toBe(false);
    expect(lockoutVerified(points('CANCELLED'))).toBe(false);
    expect(lockoutVerified(points('REMOVED', 'CANCELLED'))).toBe(false);
  });

  it('needs every retained point verified', () => {
    expect(lockoutVerified(points('VERIFIED', 'CANCELLED'))).toBe(true);
    expect(lockoutVerified(points('VERIFIED', 'APPLIED'))).toBe(false);
    expect(lockoutVerified(points('VERIFIED', 'PLANNED'))).toBe(false);
    expect(lockoutVerified(points('VERIFIED', 'REMOVED'))).toBe(true);
  });
});

describe('lockoutCleared', () => {
  it('is false while a point is applied or verified', () => {
    expect(lockoutCleared([])).toBe(true);
    expect(lockoutCleared(points('PLANNED', 'REMOVED', 'CANCELLED'))).toBe(true);
    expect(lockoutCleared(points('REMOVED', 'APPLIED'))).toBe(false);
    expect(lockoutCleared(points('VERIFIED'))).toBe(false);
  });
});

describe('isolationAllowedOnPermit', () => {
  it('lists and cancels points while the permit is prepared', () => {
    for (const status of ['DRAFT', 'SUBMITTED', 'APPROVED', 'SUSPENDED'] as const) {
      expect(isolationAllowedOnPermit('edit', status)).toBe(true);
      expect(isolationAllowedOnPermit('cancel', status)).toBe(true);
    }
    for (const status of ['ACTIVE', 'COMPLETED', 'CLOSED', 'EXPIRED', 'REJECTED'] as const) {
      expect(isolationAllowedOnPermit('edit', status)).toBe(false);
    }
  });

  it('applies and verifies on an approved or suspended permit only', () => {
    expect(isolationAllowedOnPermit('apply', 'APPROVED')).toBe(true);
    expect(isolationAllowedOnPermit('verify', 'SUSPENDED')).toBe(true);
    expect(isolationAllowedOnPermit('apply', 'SUBMITTED')).toBe(false);
    expect(isolationAllowedOnPermit('verify', 'ACTIVE')).toBe(false);
    expect(isolationAllowedOnPermit('apply', 'EXPIRED')).toBe(false);
  });

  it('never removes while the permit is active before its end, nor once closed', () => {
    expect(isolationAllowedOnPermit('remove', 'ACTIVE')).toBe(false);
    expect(isolationAllowedOnPermit('remove', 'CLOSED')).toBe(false);
    expect(isolationAllowedOnPermit('remove', 'EXPIRED')).toBe(true);
    expect(isolationAllowedOnPermit('remove', 'COMPLETED')).toBe(true);
    expect(isolationAllowedOnPermit('remove', 'SUSPENDED')).toBe(true);
  });
});

describe('schemas', () => {
  it('validates a point and trims its text', () => {
    const parsed = createIsolationPointSchema.parse({
      equipment: '  DÉMO disjoncteur Q12 ',
      energy: 'ELECTRICAL',
      method: 'Cadenas sur la poignée',
    });
    expect(parsed.equipment).toBe('DÉMO disjoncteur Q12');
    expect(parsed.lockNumber).toBeUndefined();
    expect(
      createIsolationPointSchema.safeParse({ equipment: ' ', energy: 'ELECTRICAL', method: 'x' })
        .success,
    ).toBe(false);
    expect(
      createIsolationPointSchema.safeParse({ equipment: 'x', energy: 'NUCLEAR', method: 'x' })
        .success,
    ).toBe(false);
  });

  it('requires the version to change a point or move it', () => {
    expect(
      updateIsolationPointSchema.safeParse({
        equipment: 'x',
        energy: 'OTHER',
        method: 'x',
        lockNumber: null,
      }).success,
    ).toBe(false);
    expect(isolationPointTransitionSchema.safeParse({ action: 'apply', version: 1 }).success).toBe(
      true,
    );
    expect(isolationPointTransitionSchema.safeParse({ action: 'lock', version: 1 }).success).toBe(
      false,
    );
  });

  it('declares the lockout refusals among the permit errors', () => {
    expect(PERMIT_ERROR_REASONS).toEqual(
      expect.arrayContaining(['isolation_not_allowed', 'isolation_not_removed']),
    );
  });
});
