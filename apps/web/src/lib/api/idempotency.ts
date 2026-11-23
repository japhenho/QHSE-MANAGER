/**
 * Random identifiers for safe retries.
 *
 * `crypto.randomUUID` only exists in secure contexts (HTTPS or localhost); an on-premise
 * installation reached over plain HTTP on a site network would not have it. These
 * helpers rely on `crypto.getRandomValues`, available everywhere.
 */
export function newClientId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40; // version 4
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80; // RFC 9562 variant
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Hands out one Idempotency-Key per distinct request: asking again for the same request
 * (a retry after a lost answer) returns the same key, so the server does not execute it
 * twice; a different request gets a new key.
 */
export class IdempotencyKeys {
  private last: { fingerprint: string; key: string } | undefined;

  keyFor(request: unknown): string {
    const fingerprint = JSON.stringify(request);
    if (this.last?.fingerprint !== fingerprint) this.last = { fingerprint, key: newClientId() };
    return this.last.key;
  }

  /** After a confirmed success: the next request, even identical, is a new one. */
  reset(): void {
    this.last = undefined;
  }
}
