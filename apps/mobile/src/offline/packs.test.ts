import { openEncryptedDatabase } from '../storage/encrypted-database';
import { PackCache } from '../storage/pack-cache';
import { fakeFetch } from '../test/fake-fetch';
import { fakeRandomBytes, memorySecrets, nodeSqlDriver } from '../test/node-sql';
import { offeredSites, refreshPack, sitesForHome } from './packs';

const SITE = {
  id: '0190a1b2-0000-7000-8000-000000000051',
  name: 'DÉMO Site',
  companyName: 'DÉMO',
  timeZone: 'Africa/Douala',
};
const PACK = {
  format: 1,
  site: { ...SITE, today: '2026-12-26' },
  classification: null,
  equipment: null,
  inspections: [],
  permits: null,
};

async function cache() {
  const deps = {
    driver: nodeSqlDriver({ cipher: true }),
    secrets: memorySecrets(),
    randomBytes: fakeRandomBytes,
  };
  return new PackCache(
    await openEncryptedDatabase(deps, {
      tenantId: '0190a1b2-0000-7000-8000-000000000001',
      userId: '0190a1b2-0000-7000-8000-0000000000aa',
    }),
  );
}

describe('offline packs on the device', () => {
  it('takes a pack, sends its tag next time, and keeps it on a 304', async () => {
    let tag = '"v1"';
    const { fetch, calls } = fakeFetch({
      'GET /offline/sites': () => ({ status: 200, body: { items: [SITE] } }),
      [`GET /offline/sites/${SITE.id}/pack`]: (request) =>
        request.headers['If-None-Match'] === tag
          ? { status: 304 }
          : { status: 200, body: PACK, headers: { ETag: tag } },
    });
    const source = {
      fetch,
      apiBase: 'https://qhse.example.test/api/v1',
      accessToken: async () => 'token',
      cache: await cache(),
    };
    expect(await offeredSites(source)).toEqual([SITE]);
    expect(calls[0]?.headers.Authorization).toBe('Bearer token');

    expect(await refreshPack(source, SITE.id)).toMatchObject({
      kind: 'updated',
      entry: { etag: '"v1"', pack: PACK },
    });
    expect(calls.at(-1)?.headers['If-None-Match']).toBeUndefined();
    expect(await refreshPack(source, SITE.id)).toMatchObject({
      kind: 'unchanged',
      entry: { etag: '"v1"' },
    });
    expect(calls.at(-1)?.headers['If-None-Match']).toBe('"v1"');
    tag = '"v2"';
    expect(await refreshPack(source, SITE.id)).toMatchObject({
      kind: 'updated',
      entry: { etag: '"v2"' },
    });
  });

  it('a site that answers 404 is withdrawn: its pack leaves the device', async () => {
    let visible = true;
    const { fetch } = fakeFetch({
      [`GET /offline/sites/${SITE.id}/pack`]: () =>
        visible
          ? { status: 200, body: PACK, headers: { ETag: '"v1"' } }
          : { status: 404, body: { code: 'NOT_FOUND' } },
    });
    const packs = await cache();
    const source = {
      fetch,
      apiBase: 'https://qhse.example.test/api/v1',
      accessToken: async () => 'token',
      cache: packs,
    };
    await refreshPack(source, SITE.id);
    visible = false;
    expect(await refreshPack(source, SITE.id)).toEqual({ kind: 'withdrawn' });
    expect(await packs.get(SITE.id)).toBeNull();
  });

  it('the home list follows the server online, and the packs on the device offline', async () => {
    const OTHER = { ...SITE, id: '0190a1b2-0000-7000-8000-000000000052', name: 'DÉMO Autre' };
    let offered = [SITE, OTHER];
    let online = true;
    const { fetch } = fakeFetch({
      'GET /offline/sites': () => (online ? { status: 200, body: { items: offered } } : 'offline'),
      [`GET /offline/sites/${SITE.id}/pack`]: () => ({
        status: 200,
        body: PACK,
        headers: { ETag: '"v1"' },
      }),
      [`GET /offline/sites/${OTHER.id}/pack`]: () => ({
        status: 200,
        body: { ...PACK, site: { ...OTHER, today: '2026-12-26' } },
        headers: { ETag: '"o1"' },
      }),
    });
    const packs = await cache();
    const source = {
      fetch,
      apiBase: 'https://qhse.example.test/api/v1',
      accessToken: async () => 'token',
      cache: packs,
      now: () => new Date('2026-12-26T08:00:00.000Z'),
    };
    expect(await sitesForHome(source)).toEqual({
      online: true,
      sites: [
        { ...SITE, fetchedAt: null },
        { ...OTHER, fetchedAt: null },
      ],
    });
    await refreshPack(source, SITE.id);
    await refreshPack(source, OTHER.id);

    online = false;
    const offline = await sitesForHome(source);
    expect(offline.online).toBe(false);
    expect(offline.sites.map((site) => [site.id, site.fetchedAt])).toEqual([
      [OTHER.id, '2026-12-26T08:00:00.000Z'],
      [SITE.id, '2026-12-26T08:00:00.000Z'],
    ]);

    // Back online, OTHER is no longer offered: its pack leaves the device.
    online = true;
    offered = [SITE];
    expect((await sitesForHome(source)).sites.map((site) => site.id)).toEqual([SITE.id]);
    expect(await packs.get(OTHER.id)).toBeNull();
  });
});
