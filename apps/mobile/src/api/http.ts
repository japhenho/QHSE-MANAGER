import type { FetchLike } from '@qhse/sync';

/** Routes of the API live under this prefix (`/api/v1`). */
export const API_PREFIX = '/api/v1';
const TIMEOUT_MS = 30_000;

/**
 * Why a call failed, as the screens translate it: never the server's `message`, which is
 * for developers (ADR on errors); a stable code and reason only.
 */
export type Failure =
  | { kind: 'address' }
  | { kind: 'network' }
  | { kind: 'timeout' }
  | { kind: 'http'; status: number; code: string | null; reason: string | null };

export class ApiFailure extends Error {
  constructor(readonly failure: Failure) {
    super(failure.kind === 'http' ? `HTTP ${String(failure.status)}` : failure.kind);
    this.name = 'ApiFailure';
  }
}

/**
 * The API root from the address a person types: `https` only, except in a development
 * build. Any path is kept, for a server behind a prefix.
 */
export function apiBaseOf(address: string, allowInsecure: boolean): string {
  let url: URL;
  try {
    url = new URL(address.trim());
  } catch {
    throw new ApiFailure({ kind: 'address' });
  }
  const secure = url.protocol === 'https:';
  if (!secure && !(allowInsecure && url.protocol === 'http:')) {
    throw new ApiFailure({ kind: 'address' });
  }
  if (url.username || url.password || url.search || url.hash)
    throw new ApiFailure({ kind: 'address' });
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}${API_PREFIX}`;
}

export interface ApiResponse<T> {
  status: number;
  body: T | null;
  etag: string | null;
}

export interface CallOptions {
  token?: string;
  body?: unknown;
  ifNoneMatch?: string;
}

function parse(text: string): unknown {
  if (text.length === 0) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function envelope(body: unknown): { code: string | null; reason: string | null } {
  if (typeof body !== 'object' || body === null) return { code: null, reason: null };
  const record = body as { code?: unknown; details?: { reason?: unknown } | null };
  return {
    code: typeof record.code === 'string' ? record.code : null,
    reason: typeof record.details?.reason === 'string' ? record.details.reason : null,
  };
}

/** One JSON call; any status of 400 and above is an `ApiFailure`, `304` is an answer. */
export async function call<T>(
  fetch: FetchLike,
  base: string,
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  options: CallOptions = {},
): Promise<ApiResponse<T>> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.ifNoneMatch) headers['If-None-Match'] = options.ifNoneMatch;
  const init: Parameters<FetchLike>[1] = { method, headers };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ApiFailure({ kind: 'timeout' })), TIMEOUT_MS);
  });
  try {
    const response = await Promise.race([
      fetch(`${base}${path}`, init).catch(() => {
        throw new ApiFailure({ kind: 'network' });
      }),
      timeout,
    ]);
    const body = parse(await response.text());
    if (response.status >= 400) {
      throw new ApiFailure({ kind: 'http', status: response.status, ...envelope(body) });
    }
    return { status: response.status, body: body as T | null, etag: response.headers.get('ETag') };
  } finally {
    clearTimeout(timer);
  }
}

/** The platform's `fetch`, seen through the shape the sync transport also uses. */
export const platformFetch: FetchLike = (url, { body, ...init }) =>
  fetch(url, {
    ...init,
    // A file travels as bytes; a copy gives the platform an `ArrayBuffer`-backed view.
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : new Uint8Array(body) }),
  });
