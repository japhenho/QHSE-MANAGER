/**
 * What an answer of the server means for a queued event (ADR 0012, § 5; ADR 0013, § 2).
 *
 *  - 2xx: accepted;
 *  - 409: a conflict for a person to settle, never sent again automatically; except the
 *    client `id` taken with another content and a key reused for another request, which
 *    no person can settle by re-applying the entry: rejected;
 *  - 401: the session must be reopened, or the device was revoked: the queue pauses and
 *    no status changes;
 *  - 408, 429, 5xx: the server could not answer now: the event waits and is tried again;
 *  - any other 4xx: refused for good (right withdrawn, out of scope, business rule).
 */
export type Classification =
  | { outcome: 'synced' }
  | { outcome: 'conflict' | 'rejected'; code: string | null; reason: string | null }
  | { outcome: 'pause'; cause: 'unauthenticated' | 'device_revoked' }
  | { outcome: 'retry' };

/** 409 reasons that re-applying the same entry can never settle. */
const REJECTING_CONFLICTS: ReadonlySet<string> = new Set(['id_taken', 'idempotency_key_reused']);

const RETRYABLE: ReadonlySet<number> = new Set([408, 425, 429]);

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** The stable code and `details.reason` of an `ApiError` envelope, when present. */
export function errorOf(body: unknown): { code: string | null; reason: string | null } {
  const envelope = record(body);
  const code = typeof envelope?.['code'] === 'string' ? envelope['code'] : null;
  const details = record(envelope?.['details']);
  const reason = typeof details?.['reason'] === 'string' ? details['reason'] : null;
  return { code, reason };
}

export function classifyResponse(status: number, body: unknown): Classification {
  if (status >= 200 && status < 300) return { outcome: 'synced' };
  const { code, reason } = errorOf(body);
  if (status === 401) {
    return {
      outcome: 'pause',
      cause: reason === 'device_revoked' ? 'device_revoked' : 'unauthenticated',
    };
  }
  if (status >= 500 || RETRYABLE.has(status)) return { outcome: 'retry' };
  if (status === 409 && !(reason !== null && REJECTING_CONFLICTS.has(reason))) {
    return { outcome: 'conflict', code, reason };
  }
  return { outcome: 'rejected', code, reason };
}

export interface RetryPolicy {
  /** Delay after the first failed attempt. */
  baseMs: number;
  /** The delay never grows beyond this. */
  maxMs: number;
}

export const DEFAULT_RETRY: RetryPolicy = { baseMs: 2_000, maxMs: 5 * 60_000 };

/**
 * Growing, capped delay before attempt `attempts + 1`: base, ×2 each time, at most the cap.
 * A `Retry-After` given by the server lengthens it, within the cap.
 */
export function retryDelayMs(
  attempts: number,
  policy: RetryPolicy = DEFAULT_RETRY,
  retryAfterSeconds: number | null = null,
): number {
  const exponent = Math.max(0, attempts - 1);
  const grown = Math.min(policy.maxMs, policy.baseMs * 2 ** Math.min(exponent, 30));
  const asked = retryAfterSeconds === null ? 0 : retryAfterSeconds * 1000;
  return Math.min(policy.maxMs, Math.max(grown, asked));
}
