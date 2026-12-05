import { getCurrentLocale } from '../../i18n';
import { getApiBaseUrl } from './config';
import { ApiRequestError, parseApiErrorEnvelope } from './errors';

/** Generous default for satellite / congested mobile links. */
export const DEFAULT_TIMEOUT_MS = 15_000;

export interface ApiFetchOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** JSON-serialisable request body. */
  body?: unknown;
  headers?: Record<string, string>;
  /** Caller cancellation (TanStack Query passes one to every query function). */
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Sends and accepts cookies. Only the session endpoints need it (refresh cookie). */
  withCredentials?: boolean;
  /**
   * Sent as `Idempotency-Key`: replaying the same write with the same key is not
   * executed twice by the server (see `IdempotencyKeys`).
   */
  idempotencyKey?: string;
  /**
   * False for calls that must not carry the access token nor trigger a session renewal
   * (the session endpoints themselves, public probes). Default: true.
   */
  authenticated?: boolean;
}

/**
 * How the client obtains the access token and renews an expired session. Registered by
 * the auth module (`lib/auth/session`); the API layer itself stores nothing.
 */
export interface AuthBridge {
  getAccessToken(): string | undefined;
  /** Tries to renew the session; resolves to the new access token, or undefined. */
  renewSession(): Promise<string | undefined>;
}

let authBridge: AuthBridge | undefined;

export function registerAuthBridge(bridge: AuthBridge | undefined): void {
  authBridge = bridge;
}

export interface ApiFetchParsedOptions<T> extends ApiFetchOptions {
  /** Validates/narrows the response body. Throw to reject an unexpected payload. */
  parse: (data: unknown) => T;
}

function buildUrl(path: string): string {
  if (!path.startsWith('/')) {
    throw new TypeError(`API path must start with "/": received "${path}"`);
  }
  return `${getApiBaseUrl()}${path}`;
}

function isJsonResponse(response: Response): boolean {
  return /\bjson\b/i.test(response.headers.get('content-type') ?? '');
}

async function readJsonBody(response: Response): Promise<unknown> {
  if (response.status === 204 || response.status === 205) return undefined;
  const text = await response.text();
  if (text === '') return undefined;
  if (!isJsonResponse(response)) {
    throw new SyntaxError('Response is not JSON');
  }
  return JSON.parse(text) as unknown;
}

/**
 * Typed wrapper around `fetch` for the QHSE Manager API.
 *
 * - Resolves `path` against `VITE_API_BASE_URL`.
 * - Sends/receives JSON and advertises the UI language (`Accept-Language`).
 * - Aborts after `timeoutMs`.
 * - Always rejects with an `ApiRequestError` whose `kind` tells offline, network,
 *   timeout, HTTP error and malformed response apart. The only other rejection is the
 *   native `AbortError` when the caller's own `signal` is aborted.
 *
 * Without `parse` the body is returned as `unknown`: callers must validate before use.
 */
export function apiFetch<T>(path: string, options: ApiFetchParsedOptions<T>): Promise<T>;
export function apiFetch(path: string, options?: ApiFetchOptions): Promise<unknown>;
export async function apiFetch<T>(
  path: string,
  options: ApiFetchOptions & { parse?: (data: unknown) => T } = {},
): Promise<unknown> {
  const useSession = options.authenticated !== false && authBridge !== undefined;
  if (!useSession) return request(path, options, undefined);

  const token = authBridge?.getAccessToken();
  try {
    return await request(path, options, token);
  } catch (error) {
    // The access token is short-lived: on a 401, renew the session once and replay.
    if (!(error instanceof ApiRequestError) || error.status !== 401) throw error;
    const renewed = await authBridge?.renewSession();
    if (renewed === undefined) throw error;
    return request(path, options, renewed);
  }
}

/** A file the API sent: its content and the name the server gave it. */
export interface DownloadedFile {
  blob: Blob;
  /** From `Content-Disposition`; undefined when the server named none. */
  fileName: string | undefined;
}

/** The `filename="…"` of a `Content-Disposition` header. */
export function fileNameOf(disposition: string | null): string | undefined {
  return /filename="([^"]+)"/.exec(disposition ?? '')?.[1];
}

/**
 * Downloads a file from the API (an export): same contract as `apiFetch` (access token,
 * one session renewal on a 401, `ApiRequestError` for every failure, the error envelope
 * read from a JSON body), but a successful body is kept as a `Blob`.
 */
export async function apiDownload(
  path: string,
  options: Pick<ApiFetchOptions, 'signal' | 'timeoutMs'> = {},
): Promise<DownloadedFile> {
  const run = (token: string | undefined) =>
    request(path, { ...options, accept: '*/*' }, token, true) as Promise<DownloadedFile>;
  const token = authBridge?.getAccessToken();
  try {
    return await run(token);
  } catch (error) {
    if (!(error instanceof ApiRequestError) || error.status !== 401 || !authBridge) throw error;
    const renewed = await authBridge.renewSession();
    if (renewed === undefined) throw error;
    return run(renewed);
  }
}

async function request<T>(
  path: string,
  options: ApiFetchOptions & { parse?: (data: unknown) => T; accept?: string },
  accessToken: string | undefined,
  download = false,
): Promise<unknown> {
  const { method = 'GET', body, headers, signal, timeoutMs = DEFAULT_TIMEOUT_MS, parse } = options;
  const url = buildUrl(path);

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const forwardAbort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  signal?.addEventListener('abort', forwardAbort, { once: true });

  try {
    let response: Response;
    let data: unknown;
    try {
      response = await fetch(url, {
        method,
        headers: {
          Accept: options.accept ?? 'application/json',
          'Accept-Language': getCurrentLocale(),
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(accessToken !== undefined ? { Authorization: `Bearer ${accessToken}` } : {}),
          ...(options.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
          ...headers,
        },
        ...(options.withCredentials ? { credentials: 'include' as const } : {}),
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
    } catch (cause) {
      throw toTransportError(cause, { timedOut, callerAborted: signal?.aborted === true });
    }

    if (download && response.ok) {
      try {
        const blob = await response.blob();
        return { blob, fileName: fileNameOf(response.headers.get('content-disposition')) };
      } catch (cause) {
        throw toTransportError(cause, { timedOut, callerAborted: signal?.aborted === true });
      }
    }

    try {
      data = await readJsonBody(response);
    } catch (cause) {
      if (timedOut || signal?.aborted) {
        throw toTransportError(cause, { timedOut, callerAborted: signal?.aborted === true });
      }
      if (response.ok) {
        throw new ApiRequestError({
          kind: 'invalid_response',
          message: 'The server returned a body that is not valid JSON',
          status: response.status,
          cause,
        });
      }
      data = undefined; // Error status with a non-JSON body (e.g. a proxy page): still an HTTP error.
    }

    if (!response.ok) {
      const apiError = parseApiErrorEnvelope(data);
      throw new ApiRequestError({
        kind: 'http',
        message: apiError?.message ?? `Request failed with status ${response.status}`,
        status: response.status,
        apiError,
      });
    }

    if (!parse) return data;
    try {
      return parse(data);
    } catch (cause) {
      throw new ApiRequestError({
        kind: 'invalid_response',
        message: 'The server returned an unexpected payload',
        status: response.status,
        cause,
      });
    }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', forwardAbort);
  }
}

function toTransportError(
  cause: unknown,
  context: { timedOut: boolean; callerAborted: boolean },
): unknown {
  if (context.timedOut) {
    return new ApiRequestError({ kind: 'timeout', message: 'The request timed out', cause });
  }
  if (context.callerAborted) {
    return cause; // Deliberate cancellation by the caller: let the native AbortError through.
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return new ApiRequestError({ kind: 'offline', message: 'The device is offline', cause });
  }
  return new ApiRequestError({
    kind: 'network',
    message: 'The server could not be reached',
    cause,
  });
}

export interface ApiUploadOptions<T> {
  /** Multipart body: the file and its text fields. */
  form: FormData;
  parse: (data: unknown) => T;
  /** Fraction sent, from 0 to 1. */
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
  /** Without progress for this long, the upload is abandoned (default 60 s). */
  stallTimeoutMs?: number;
}

/**
 * Sends a multipart upload with progress (XMLHttpRequest: `fetch` reports none). Same
 * contract as `apiFetch`: session renewal on a 401, `ApiRequestError` for every failure,
 * native `AbortError` when the caller aborts.
 */
export async function apiUpload<T>(path: string, options: ApiUploadOptions<T>): Promise<T> {
  const token = authBridge?.getAccessToken();
  try {
    return await upload(path, options, token);
  } catch (error) {
    if (!(error instanceof ApiRequestError) || error.status !== 401 || !authBridge) throw error;
    const renewed = await authBridge.renewSession();
    if (renewed === undefined) throw error;
    return upload(path, options, renewed);
  }
}

function upload<T>(
  path: string,
  options: ApiUploadOptions<T>,
  accessToken: string | undefined,
): Promise<T> {
  const { form, parse, onProgress, signal, stallTimeoutMs = 60_000 } = options;
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let stalled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const armStallTimer = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        stalled = true;
        xhr.abort();
      }, stallTimeoutMs);
    };
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = () => xhr.abort();

    xhr.open('POST', buildUrl(path));
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.setRequestHeader('Accept-Language', getCurrentLocale());
    if (accessToken !== undefined) xhr.setRequestHeader('Authorization', `Bearer ${accessToken}`);

    xhr.upload.onprogress = (event) => {
      armStallTimer();
      if (event.lengthComputable && event.total > 0) onProgress?.(event.loaded / event.total);
    };
    xhr.onload = () => {
      cleanup();
      let data: unknown;
      try {
        data = xhr.responseText === '' ? undefined : (JSON.parse(xhr.responseText) as unknown);
      } catch (cause) {
        data = undefined;
        if (xhr.status >= 200 && xhr.status < 300) {
          reject(
            new ApiRequestError({
              kind: 'invalid_response',
              message: 'The server returned a body that is not valid JSON',
              status: xhr.status,
              cause,
            }),
          );
          return;
        }
      }
      if (xhr.status < 200 || xhr.status >= 300) {
        const apiError = parseApiErrorEnvelope(data);
        reject(
          new ApiRequestError({
            kind: 'http',
            message: apiError?.message ?? `Request failed with status ${xhr.status}`,
            status: xhr.status,
            apiError,
          }),
        );
        return;
      }
      try {
        onProgress?.(1);
        resolve(parse(data));
      } catch (cause) {
        reject(
          new ApiRequestError({
            kind: 'invalid_response',
            message: 'The server returned an unexpected payload',
            status: xhr.status,
            cause,
          }),
        );
      }
    };
    xhr.onerror = () => {
      cleanup();
      reject(
        toTransportError(new Error('Upload failed'), { timedOut: false, callerAborted: false }),
      );
    };
    xhr.onabort = () => {
      cleanup();
      if (stalled) {
        reject(
          toTransportError(new Error('Upload stalled'), { timedOut: true, callerAborted: false }),
        );
      } else {
        reject(new DOMException('The upload was cancelled', 'AbortError'));
      }
    };

    if (signal?.aborted) {
      reject(new DOMException('The upload was cancelled', 'AbortError'));
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    armStallTimer();
    xhr.send(form);
  });
}
