import { describe, expect, it } from 'vitest';
import { type FetchLike, fetchTransport } from './fetch-transport';
import { utf8 } from './multipart';

/** One character per byte: enough to look for ASCII markers around binary content. */
const latin1 = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');

const headers = {
  'Idempotency-Key': 'event-1',
  'X-Client-Recorded-At': '2026-12-20T09:00:00+01:00',
};

function fakeFetch(
  status: number,
  text: string,
  responseHeaders: Record<string, string> = {},
): { fetch: FetchLike; calls: Parameters<FetchLike>[] } {
  const calls: Parameters<FetchLike>[] = [];
  return {
    calls,
    fetch: (url, init) => {
      calls.push([url, init]);
      return Promise.resolve({
        status,
        headers: { get: (name: string) => responseHeaders[name] ?? null },
        text: () => Promise.resolve(text),
      });
    },
  };
}

describe('fetchTransport', () => {
  it('sends the route with the device, the token, the key and the local time', async () => {
    const fake = fakeFetch(201, '{"id":"r1"}', { 'Idempotent-Replayed': 'true' });
    const transport = fetchTransport({
      baseUrl: 'https://qhse.example.test/api/v1/',
      deviceId: 'device-1',
      accessToken: () => Promise.resolve('token-1'),
      fetch: fake.fetch,
    });
    const outcome = await transport.send(
      { method: 'POST', path: '/incidents', body: { id: 'r1' } },
      headers,
    );
    expect(outcome).toEqual({
      kind: 'response',
      status: 201,
      replayed: true,
      body: { id: 'r1' },
      retryAfterSeconds: null,
    });
    expect(fake.calls[0]).toEqual([
      'https://qhse.example.test/api/v1/incidents',
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          Authorization: 'Bearer token-1',
          'X-Device-Id': 'device-1',
          'Idempotency-Key': 'event-1',
          'X-Client-Recorded-At': '2026-12-20T09:00:00+01:00',
          'Content-Type': 'application/json',
        },
        body: '{"id":"r1"}',
      },
    ]);
  });

  it('reads Retry-After in seconds and survives an empty or non-JSON body', async () => {
    const transport = fetchTransport({
      baseUrl: 'https://x.test',
      deviceId: 'd',
      accessToken: () => 't',
      fetch: fakeFetch(503, '<html>busy</html>', { 'Retry-After': '12' }).fetch,
    });
    expect(await transport.send({ method: 'DELETE', path: '/a' }, headers)).toMatchObject({
      status: 503,
      body: null,
      retryAfterSeconds: 12,
    });
  });

  it('no answer is unreachable', async () => {
    const transport = fetchTransport({
      baseUrl: 'https://x.test',
      deviceId: 'd',
      accessToken: () => 't',
      fetch: () => Promise.reject(new Error('Network request failed')),
    });
    expect(await transport.send({ method: 'POST', path: '/a', body: {} }, headers)).toEqual({
      kind: 'unreachable',
      detail: 'Network request failed',
    });
  });

  it('sends a file as a multipart form with its fingerprint', async () => {
    const fake = fakeFetch(201, '{"id":"a1"}');
    const transport = fetchTransport({
      baseUrl: 'https://qhse.example.test/api/v1',
      deviceId: 'device-1',
      accessToken: () => 'token-1',
      fetch: fake.fetch,
    });
    const sha = 'b'.repeat(64);
    await transport.send(
      {
        method: 'POST',
        path: '/incidents/r1/attachments',
        upload: {
          fileRef: 'ref',
          fileName: 'Vue "nord".jpg',
          mediaType: 'image/jpeg',
          sha256: sha,
          fields: { id: 'a1', caption: 'Égouttures' },
        },
      },
      { ...headers, 'X-Content-SHA256': sha },
      Uint8Array.from([0xff, 0xd8, 0x00]),
    );
    const [, init] = fake.calls[0] ?? [];
    expect(init?.headers).toMatchObject({
      'X-Content-SHA256': sha,
      'Content-Type': 'multipart/form-data; boundary=qhse-sync-event-1',
    });
    const body = init?.body;
    if (!(body instanceof Uint8Array)) throw new Error('bytes expected');
    const text = latin1(body);
    expect(text).toContain('name="caption"\r\n\r\n' + latin1(utf8('Égouttures')));
    expect(text).toContain(
      'name="file"; filename="Vue %22nord%22.jpg"\r\nContent-Type: image/jpeg',
    );
    expect(text.endsWith('\r\n--qhse-sync-event-1--\r\n')).toBe(true);
    const at = text.indexOf('image/jpeg\r\n\r\n') + 'image/jpeg\r\n\r\n'.length;
    expect(Array.from(body.slice(at, at + 3))).toEqual([0xff, 0xd8, 0x00]);
  });

  it('refuses to send an upload without its content', async () => {
    const transport = fetchTransport({
      baseUrl: 'https://qhse.example.test/api/v1',
      deviceId: 'device-1',
      accessToken: () => 'token-1',
      fetch: fakeFetch(201, '').fetch,
    });
    await expect(
      transport.send(
        {
          method: 'POST',
          path: '/x',
          upload: {
            fileRef: 'r',
            fileName: 'a',
            mediaType: 'image/png',
            sha256: 'c'.repeat(64),
            fields: {},
          },
        },
        headers,
      ),
    ).rejects.toThrow();
  });
});
