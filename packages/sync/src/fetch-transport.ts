import { encodeMultipart } from './multipart';
import type { SyncHeaders, SyncRequest, SyncTransport, TransportOutcome } from './types';

/** The part of `fetch` the transport uses: the platform's own, or a double in tests. */
export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string | Uint8Array },
) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;

export interface FetchTransportOptions {
  /** API root including its prefix, e.g. `https://qhse.example.test/api/v1`. */
  baseUrl: string;
  /** The registered device (`X-Device-Id`, ADR 0011). */
  deviceId: string;
  /** The current access token of the device session. */
  accessToken: () => string | Promise<string>;
  fetch: FetchLike;
}

function parse(text: string): unknown {
  if (text.length === 0) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function seconds(value: string | null): number | null {
  if (value === null || !/^\d+$/.test(value.trim())) return null;
  return Number(value.trim());
}

/**
 * Sends a queued event over HTTP with the headers of ADR 0012, § 1; a file as a multipart
 * form with its `X-Content-SHA256` (§ 4). A failure to get an
 * answer (no network, connection cut, timeout) is `unreachable`: the server may or may
 * not have acted, and the same key makes the resend safe either way.
 */
export function fetchTransport(options: FetchTransportOptions): SyncTransport {
  const root = options.baseUrl.replace(/\/+$/, '');
  return {
    async send(
      request: SyncRequest,
      headers: SyncHeaders,
      content?: Uint8Array,
    ): Promise<TransportOutcome> {
      const token = await options.accessToken();
      const init: Parameters<FetchLike>[1] = {
        method: request.method,
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
          'X-Device-Id': options.deviceId,
          ...headers,
        },
      };
      if (request.upload) {
        if (!content) throw new Error('An upload is sent with the content of its file');
        // The file goes in the field "file", as every attachment route of the API reads it.
        const form = encodeMultipart(
          request.upload.fields,
          {
            name: 'file',
            fileName: request.upload.fileName,
            mediaType: request.upload.mediaType,
            content,
          },
          headers['Idempotency-Key'],
        );
        init.headers['Content-Type'] = form.contentType;
        init.body = form.body;
      } else if (request.body !== undefined) {
        init.headers['Content-Type'] = 'application/json';
        init.body = JSON.stringify(request.body);
      }
      try {
        const response = await options.fetch(`${root}${request.path}`, init);
        const body = parse(await response.text());
        return {
          kind: 'response',
          status: response.status,
          replayed: response.headers.get('Idempotent-Replayed') === 'true',
          body,
          retryAfterSeconds: seconds(response.headers.get('Retry-After')),
        };
      } catch (error) {
        return {
          kind: 'unreachable',
          detail: error instanceof Error ? error.message : 'request failed',
        };
      }
    },
  };
}
