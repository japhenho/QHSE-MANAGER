import { describe, expect, it } from 'vitest';
import { type FetchLike, fetchTransport } from './fetch-transport';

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
});
