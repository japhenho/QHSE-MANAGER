import { describe, expect, it } from 'vitest';
import { classifyResponse, errorOf, retryDelayMs } from './classify';

describe('classifyResponse', () => {
  const envelope = (code: string, reason?: string) => ({
    code,
    message: 'x',
    ...(reason ? { details: { reason } } : {}),
  });

  it.each([
    [200, null, 'synced'],
    [201, null, 'synced'],
    [204, null, 'synced'],
    [409, envelope('CONFLICT', 'stale_version'), 'conflict'],
    [409, envelope('CONFLICT'), 'conflict'],
    [409, envelope('CONFLICT', 'id_taken'), 'rejected'],
    [409, envelope('CONFLICT', 'idempotency_key_reused'), 'rejected'],
    [400, envelope('VALIDATION_FAILED'), 'rejected'],
    [403, envelope('FORBIDDEN', 'separation_of_duties'), 'rejected'],
    [404, envelope('NOT_FOUND'), 'rejected'],
    [413, envelope('BAD_REQUEST', 'file_too_large'), 'rejected'],
    [422, envelope('BAD_REQUEST', 'content_hash_mismatch'), 'rejected'],
    [408, null, 'retry'],
    [429, envelope('RATE_LIMITED'), 'retry'],
    [500, 'not json', 'retry'],
    [502, null, 'retry'],
    [503, null, 'retry'],
  ])('%i → %s', (status, body, outcome) => {
    expect(classifyResponse(status, body).outcome).toBe(outcome);
  });

  it('401 pauses: an expired session, or a revoked device', () => {
    expect(classifyResponse(401, envelope('UNAUTHENTICATED'))).toEqual({
      outcome: 'pause',
      cause: 'unauthenticated',
    });
    expect(classifyResponse(401, envelope('UNAUTHENTICATED', 'device_revoked'))).toEqual({
      outcome: 'pause',
      cause: 'device_revoked',
    });
  });

  it('reads the stable code and reason of an envelope, nothing from another shape', () => {
    expect(errorOf(envelope('CONFLICT', 'stale_version'))).toEqual({
      code: 'CONFLICT',
      reason: 'stale_version',
    });
    expect(errorOf(null)).toEqual({ code: null, reason: null });
    expect(errorOf(['CONFLICT'])).toEqual({ code: null, reason: null });
    expect(errorOf({ code: 4, details: { reason: 5 } })).toEqual({ code: null, reason: null });
  });
});

describe('retryDelayMs', () => {
  const policy = { baseMs: 2_000, maxMs: 300_000 };
  it('doubles from the base up to the cap', () => {
    expect([1, 2, 3, 4, 8, 9, 50, 2000].map((n) => retryDelayMs(n, policy))).toEqual([
      2_000, 4_000, 8_000, 16_000, 256_000, 300_000, 300_000, 300_000,
    ]);
  });
  it('Retry-After lengthens the delay, never beyond the cap, never shortens it', () => {
    expect(retryDelayMs(1, policy, 30)).toBe(30_000);
    expect(retryDelayMs(4, policy, 1)).toBe(16_000);
    expect(retryDelayMs(1, policy, 3_600)).toBe(300_000);
  });
});
