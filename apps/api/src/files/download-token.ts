import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Download links: `<payload>.<signature>`, both base64url. The payload names the tenant,
 * the file, the user it was issued to and its expiry; the signature is an HMAC-SHA256
 * with a key derived from AUTH_JWT_SECRET for this sole purpose, so that a download
 * token can never be taken for an access token, nor the reverse.
 */
export interface DownloadClaims {
  tenantId: string;
  fileId: string;
  userId: string;
  /** Expiry, in seconds since the epoch. */
  expiresAt: number;
}

const PURPOSE = 'qhse-manager/file-download/v1';

function keyFrom(secret: string): Buffer {
  return createHmac('sha256', secret).update(PURPOSE).digest();
}

function sign(payload: string, secret: string): Buffer {
  return createHmac('sha256', keyFrom(secret)).update(payload).digest();
}

export function signDownloadToken(claims: DownloadClaims, secret: string): string {
  const payload = Buffer.from(
    JSON.stringify({ t: claims.tenantId, f: claims.fileId, u: claims.userId, e: claims.expiresAt }),
  ).toString('base64url');
  return `${payload}.${sign(payload, secret).toString('base64url')}`;
}

/**
 * Returns the claims of a well-signed, unexpired token; `null` otherwise, whatever the
 * reason (the caller answers the same way to all of them). `secrets` lists the current
 * key first, then the previous one during a key rotation.
 */
export function verifyDownloadToken(
  token: string,
  secrets: readonly string[],
  nowSeconds: number,
): DownloadClaims | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload = '', signature = ''] = parts;
  const given = Buffer.from(signature, 'base64url');
  const valid = secrets.some((secret) => {
    const expected = sign(payload, secret);
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  if (!valid) return null;

  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  const { t, f, u, e } = (decoded ?? {}) as Record<string, unknown>;
  if (typeof t !== 'string' || typeof f !== 'string' || typeof u !== 'string') return null;
  if (typeof e !== 'number' || !Number.isInteger(e) || e <= nowSeconds) return null;
  return { tenantId: t, fileId: f, userId: u, expiresAt: e };
}
