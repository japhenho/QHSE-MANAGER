import { MemorySyncStore, SyncEngine, type TransportOutcome } from '@qhse/sync';
import { openEncryptedDatabase } from './encrypted-database';
import { PackCache } from './pack-cache';
import { SqliteSyncStore } from './sqlite-sync-store';
import { fakeRandomBytes, memorySecrets, nodeSqlDriver } from '../test/node-sql';

const OWNER = {
  tenantId: '0190a1b2-0000-7000-8000-000000000001',
  userId: '0190a1b2-0000-7000-8000-0000000000aa',
};

async function database() {
  const driver = nodeSqlDriver({ cipher: true });
  const deps = { driver, secrets: memorySecrets(), randomBytes: fakeRandomBytes };
  return { open: () => openEncryptedDatabase(deps, OWNER) };
}

let ids = 0;
const newId = () => {
  ids += 1;
  return `0190a1b2-0000-7000-8000-${String(ids).padStart(12, '0')}`;
};

describe('queue and packs in the encrypted database', () => {
  it('the queue survives a restart of the application, in the order of entry', async () => {
    const db = await database();
    const offline = {
      send: async (): Promise<TransportOutcome> => ({ kind: 'unreachable', detail: 'offline' }),
    };
    const first = new SyncEngine({
      store: new SqliteSyncStore(await db.open()),
      transport: offline,
      newId,
    });
    const a = await first.add({
      kind: 'incident.create',
      request: { method: 'POST', path: '/incidents', body: { id: 'x' } },
    });
    const b = await first.add({
      kind: 'incident.submit',
      request: { method: 'POST', path: '/incidents/x/transitions', body: {} },
      dependsOn: [a.id],
    });
    expect((await first.run()).stopped).toBe('retry_later');

    // Same account, new process: the same events, with what the engine wrote about them.
    const again = new SyncEngine({
      store: new SqliteSyncStore(await db.open()),
      transport: offline,
      newId,
    });
    const events = await again.events();
    expect(events.map((event) => event.id)).toEqual([a.id, b.id]);
    expect(events[0]).toMatchObject({ status: 'PENDING', attempts: 1, dependsOn: [] });
    expect(events[1]).toMatchObject({ dependsOn: [a.id], attempts: 0 });
    // The SQLite store and the memory store of the engine's own tests agree.
    const memory = new MemorySyncStore();
    for (const event of events) await memory.save(event);
    expect(await memory.load()).toEqual(events);
  });

  it('a pack is kept with its tag, confirmed by a 304, and removed when the site is withdrawn', async () => {
    const cache = new PackCache(await (await database()).open());
    const pack = {
      format: 1 as const,
      site: {
        id: 's1',
        name: 'DÉMO Site',
        companyName: 'DÉMO',
        timeZone: 'Africa/Douala',
        today: '2026-12-26',
      },
      classification: null,
      equipment: null,
      inspections: [],
      permits: null,
    };
    await cache.put({ etag: '"a"', fetchedAt: '2026-12-26T08:00:00.000Z', pack });
    await cache.confirm('s1', '2026-12-26T09:00:00.000Z');
    expect(await cache.get('s1')).toEqual({
      etag: '"a"',
      fetchedAt: '2026-12-26T09:00:00.000Z',
      pack,
    });
    await cache.put({ etag: '"b"', fetchedAt: '2026-12-26T10:00:00.000Z', pack });
    expect((await cache.all()).map((entry) => entry.etag)).toEqual(['"b"']);
    await cache.remove('s1');
    expect(await cache.get('s1')).toBeNull();
  });
});
