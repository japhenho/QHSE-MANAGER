import { createHash } from 'node:crypto';

/** JSON with object keys sorted at every level: two equal bodies give the same text. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/** Fingerprint of a request: same key with another fingerprint is a conflict. */
export function requestHash(input: {
  method: string;
  path: string;
  userId: string;
  body: unknown;
}): string {
  return createHash('sha256')
    .update(
      canonicalJson({
        method: input.method.toUpperCase(),
        path: input.path,
        userId: input.userId,
        body: input.body ?? null,
      }),
    )
    .digest('hex');
}
