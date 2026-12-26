import type { FetchLike } from '@qhse/sync';

export interface Recorded {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

type Reply = { status: number; body?: unknown; headers?: Record<string, string> } | 'offline';
type Handler = (request: Recorded) => Reply | Promise<Reply>;

/** A `fetch` that answers from handlers keyed by `METHOD /path`, and records each call. */
export function fakeFetch(handlers: Record<string, Handler>) {
  const calls: Recorded[] = [];
  const fetch: FetchLike = async (url, init) => {
    const body = typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : null;
    const recorded: Recorded = { url, method: init.method, headers: init.headers, body };
    calls.push(recorded);
    const path = new URL(url).pathname.replace(/^\/api\/v1/, '');
    const handler = handlers[`${init.method} ${path}`];
    if (!handler) throw new Error(`No handler for ${init.method} ${path}`);
    const reply = await handler(recorded);
    if (reply === 'offline') throw new TypeError('Network request failed');
    const headers = new Map(
      Object.entries(reply.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]),
    );
    return {
      status: reply.status,
      headers: { get: (name: string) => headers.get(name.toLowerCase()) ?? null },
      text: async () => (reply.body === undefined ? '' : JSON.stringify(reply.body)),
    };
  };
  return { fetch, calls };
}

export const TENANT = {
  id: '0190a1b2-0000-7000-8000-000000000001',
  slug: 'demo',
  name: 'DÉMO Industries',
};
export const USER = {
  id: '0190a1b2-0000-7000-8000-0000000000aa',
  email: 'demo.terrain@example.test',
  locale: 'fr' as const,
};

let issued = 0;
/** A device session answer as the server gives it, with fresh tokens each time. */
export function sessionAnswer(expiresIn = 900) {
  issued += 1;
  return {
    status: 201,
    body: {
      user: USER,
      tenant: TENANT,
      permissions: [],
      permissionsAnywhere: [],
      accessToken: `access-${String(issued)}`,
      expiresIn,
      refreshToken: `${TENANT.id}.${String(issued).padStart(43, 'r')}`,
      refreshExpiresIn: 2_592_000,
      deviceId: '0190a1b2-0000-7000-8000-0000000000dd',
    },
  };
}
