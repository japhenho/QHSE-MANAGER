import {
  formatRefreshCookie,
  generateRefreshToken,
  hashRefreshToken,
  parseRefreshCookie,
} from '../auth/refresh-token.js';

/**
 * Token of an activation or reset link: `<tenant id>.<256 random bits>`, the same shape
 * as a refresh token. The tenant id only says where to look the token up; only the
 * SHA-256 of the random part is stored.
 */
export function newAccountToken(tenantId: string): { token: string; hash: string } {
  const secret = generateRefreshToken();
  return { token: formatRefreshCookie(tenantId, secret), hash: hashRefreshToken(secret) };
}

export function readAccountToken(token: string): { tenantId: string; hash: string } | null {
  const parsed = parseRefreshCookie(token);
  return parsed ? { tenantId: parsed.tenantId, hash: hashRefreshToken(parsed.token) } : null;
}
