import { describe, expect, it } from 'vitest';
import { IdempotencyKeys, newClientId } from './idempotency';

describe('newClientId', () => {
  it('produces distinct RFC 9562 version 4 UUIDs', () => {
    const ids = new Set(Array.from({ length: 500 }, newClientId));
    expect(ids.size).toBe(500);
    for (const id of ids)
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe('IdempotencyKeys', () => {
  it('reuses the key for the same request and changes it for another one', () => {
    const keys = new IdempotencyKeys();
    const first = keys.keyFor({ name: 'A' });
    expect(keys.keyFor({ name: 'A' })).toBe(first);
    const second = keys.keyFor({ name: 'B' });
    expect(second).not.toBe(first);
    keys.reset();
    expect(keys.keyFor({ name: 'B' })).not.toBe(second);
  });
});
