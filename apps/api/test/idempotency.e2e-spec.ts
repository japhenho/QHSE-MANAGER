import { randomUUID } from 'node:crypto';
import { PERMISSIONS } from '@qhse/shared';
import type pg from 'pg';
import request from 'supertest';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { uuidv7 } from '../src/tenancy/index.js';
import { createTestApp, type TestApp } from './create-test-app.js';
import { type Account, addUser, openSession, seedAccount } from './support/auth.js';
import { createOwnerClient, resetDatabase } from './support/db.js';
import { asTenant } from './support/tenants.js';

const SITE = { countryCode: 'CG', timeZone: 'Africa/Brazzaville', currencyCode: 'XAF' };

describe('idempotent writes and client identifiers (lot P1-12)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let adminA: Account;
  let adminB: Account;
  let tokenA: string;
  let tokenB: string;
  let keyCounter = 0;

  const newKey = () => `test-key-${String((keyCounter += 1))}-${randomUUID()}`;

  const write = (
    token: string,
    method: 'post' | 'patch',
    url: string,
    body: object,
    key?: string,
  ) => {
    const http = request(app.getHttpServer());
    let call = http[method](`/api/v1${url}`).set('Authorization', `Bearer ${token}`);
    if (key !== undefined) call = call.set('Idempotency-Key', key);
    return call.send(body);
  };
  const get = (token: string, url: string) =>
    request(app.getHttpServer()).get(`/api/v1${url}`).set('Authorization', `Bearer ${token}`);

  async function tokenOf(account: Account): Promise<string> {
    app.get(RateLimiter).reset();
    return (await openSession(app, account)).accessToken;
  }

  async function count(account: Account, sql: string, params: unknown[] = []): Promise<number> {
    return asTenant(owner, account.tenantId, async () => {
      const result = await owner.query<{ n: string }>(`SELECT count(*) AS n FROM ${sql}`, params);
      return Number(result.rows[0]?.n);
    });
  }

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'idem-alpha', { administrator: true });
    adminB = await seedAccount(owner, 'idem-bravo', { administrator: true });
    app = await createTestApp({ DATABASE_POOL_MAX: 4 });
    tokenA = await tokenOf(adminA);
    tokenB = await tokenOf(adminB);
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  // ------------------------------------------------------------ Idempotency-Key

  describe('Idempotency-Key', () => {
    it('same key, same content twice: one row, two identical answers', async () => {
      const key = newKey();
      const body = { code: 'REPLAY', name: 'Replayed company' };
      const first = await write(tokenA, 'post', '/companies', body, key).expect(201);
      const second = await write(tokenA, 'post', '/companies', body, key).expect(201);

      expect(second.body).toEqual(first.body);
      expect(second.headers['idempotent-replayed']).toBe('true');
      expect(first.headers['idempotent-replayed']).toBeUndefined();
      expect(await count(adminA, `companies WHERE code = 'REPLAY'`)).toBe(1);
      expect(
        await count(adminA, `audit_events WHERE action = 'company.created' AND resource_id = $1`, [
          first.body.id,
        ]),
      ).toBe(1);
    });

    it('the order of the fields does not matter', async () => {
      const key = newKey();
      await write(tokenA, 'post', '/companies', { code: 'ORDER', name: 'Order' }, key).expect(201);
      await write(tokenA, 'post', '/companies', { name: 'Order', code: 'ORDER' }, key).expect(201);
      expect(await count(adminA, `companies WHERE code = 'ORDER'`)).toBe(1);
    });

    it('same key, different content: 409 CONFLICT and nothing is written', async () => {
      const key = newKey();
      await write(tokenA, 'post', '/companies', { code: 'FIRST', name: 'First' }, key).expect(201);
      const reused = await write(
        tokenA,
        'post',
        '/companies',
        { code: 'OTHER', name: 'Other' },
        key,
      ).expect(409);
      expect(reused.body).toMatchObject({
        code: 'CONFLICT',
        details: { reason: 'idempotency_key_reused' },
      });
      // Another route with the same key is another request too.
      await write(
        tokenA,
        'post',
        '/sites',
        { companyId: uuidv7(), code: 'X1', name: 'X', ...SITE },
        key,
      ).expect(409);
      expect(await count(adminA, `companies WHERE code = 'OTHER'`)).toBe(0);
    });

    it('a key used by another user of the same tenant does not replay their answer', async () => {
      const colleague = await addUser(owner, adminA, 'colleague', {
        permissions: [PERMISSIONS.ORGANIZATION_READ, PERMISSIONS.ORGANIZATION_MANAGE],
      });
      const key = newKey();
      const body = { code: 'MINE', name: 'Mine' };
      await write(tokenA, 'post', '/companies', body, key).expect(201);
      await write(await tokenOf(colleague), 'post', '/companies', body, key).expect(409);
    });

    it('two simultaneous requests with the same key create only one row', async () => {
      const key = newKey();
      const body = { code: 'RACE', name: 'Race' };
      const answers = await Promise.all(
        Array.from({ length: 5 }, () => write(tokenA, 'post', '/companies', body, key)),
      );

      expect(answers.map((answer) => answer.status)).toEqual([201, 201, 201, 201, 201]);
      expect(new Set(answers.map((answer) => answer.body.id)).size).toBe(1);
      expect(
        answers.filter((answer) => answer.headers['idempotent-replayed'] === 'true'),
      ).toHaveLength(4);
      expect(await count(adminA, `companies WHERE code = 'RACE'`)).toBe(1);
    });

    it('a failed request keeps nothing: the same key can be retried after fixing the cause', async () => {
      const company = (
        await write(tokenA, 'post', '/companies', { code: 'PARENT', name: 'Parent' }).expect(201)
      ).body;
      const key = newKey();
      const body = { companyId: company.id, code: 'LATE', name: 'Late site', ...SITE };

      await write(tokenA, 'post', `/companies/${company.id}/archive`, {}).expect(200);
      await write(tokenA, 'post', '/sites', body, key).expect(409); // parent archived
      expect(await count(adminA, 'idempotency_keys WHERE key = $1', [key])).toBe(0);

      await write(tokenA, 'post', `/companies/${company.id}/restore`, {}).expect(200);
      await write(tokenA, 'post', '/sites', body, key).expect(201);
      await write(tokenA, 'post', '/sites', body, key).expect(201);
      expect(await count(adminA, `sites WHERE code = 'LATE'`)).toBe(1);
    });

    it('protects state transitions and updates too, replaying their status code', async () => {
      const company = (
        await write(tokenA, 'post', '/companies', { code: 'TRANS', name: 'Transitions' }).expect(
          201,
        )
      ).body;
      const archiveKey = newKey();
      const archived = await write(
        tokenA,
        'post',
        `/companies/${company.id}/archive`,
        {},
        archiveKey,
      ).expect(200);
      const again = await write(
        tokenA,
        'post',
        `/companies/${company.id}/archive`,
        {},
        archiveKey,
      ).expect(200);
      expect(again.body).toEqual(archived.body);
      expect(
        await count(adminA, `audit_events WHERE action = 'company.archived' AND resource_id = $1`, [
          company.id,
        ]),
      ).toBe(1);

      await write(tokenA, 'post', `/companies/${company.id}/restore`, {}).expect(200);
      const patchKey = newKey();
      const patchBody = { name: 'Renamed once', version: 3 };
      const renamed = await write(
        tokenA,
        'patch',
        `/companies/${company.id}`,
        patchBody,
        patchKey,
      ).expect(200);
      // Without the key the replay would fail on the version; with it, the first answer comes back.
      const replayed = await write(
        tokenA,
        'patch',
        `/companies/${company.id}`,
        patchBody,
        patchKey,
      ).expect(200);
      expect(replayed.body).toEqual(renamed.body);
      expect(renamed.body.version).toBe(4);
    });

    it('a key of tenant A has no effect in tenant B', async () => {
      const key = newKey();
      const body = { code: 'SHARED-KEY', name: 'Shared key' };
      const inA = await write(tokenA, 'post', '/companies', body, key).expect(201);
      const inB = await write(tokenB, 'post', '/companies', body, key).expect(201);

      expect(inB.body.id).not.toBe(inA.body.id);
      expect(inB.headers['idempotent-replayed']).toBeUndefined();
      expect(await count(adminB, `companies WHERE code = 'SHARED-KEY'`)).toBe(1);
      expect(await count(adminB, 'idempotency_keys WHERE key = $1', [key])).toBe(1);
    });

    it.each(['short', 'has space inside', 'é'.repeat(10), 'x'.repeat(101)])(
      'rejects the malformed key %p with 400',
      async (key) => {
        const response = await write(
          tokenA,
          'post',
          '/companies',
          { code: 'BADKEY', name: 'Bad key' },
          key,
        ).expect(400);
        expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
      },
    );

    it('is ignored on reads and on public routes', async () => {
      const key = newKey();
      await get(tokenA, '/companies').set('Idempotency-Key', key).expect(200);
      const login = {
        organization: adminA.organization,
        email: adminA.email,
        password: adminA.password,
      };
      const first = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('Idempotency-Key', key)
        .send(login)
        .expect(200);
      const second = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('Idempotency-Key', key)
        .send(login)
        .expect(200);
      // Each login opens its own session: tokens are never replayed.
      expect(second.body.accessToken).not.toBe(first.body.accessToken);
      expect(await count(adminA, 'idempotency_keys WHERE key = $1', [key])).toBe(0);
    });

    it('CC-2 unchanged: no key bypasses authentication or permissions', async () => {
      const key = newKey();
      await request(app.getHttpServer())
        .post('/api/v1/companies')
        .set('Idempotency-Key', key)
        .send({ code: 'ANON', name: 'Anonymous' })
        .expect(401);
      const nobody = await addUser(owner, adminA, 'nobody');
      await write(
        await tokenOf(nobody),
        'post',
        '/companies',
        { code: 'ANON', name: 'Anonymous' },
        key,
      ).expect(403);
      expect(await count(adminA, `companies WHERE code = 'ANON'`)).toBe(0);
    });

    it('old keys are forgotten after the retention period (45 days, lot P5-02)', async () => {
      const key = newKey();
      await write(tokenA, 'post', '/companies', { code: 'OLD-KEY', name: 'Old key' }, key).expect(
        201,
      );
      const age = async (days: number) => {
        await owner.query('BEGIN');
        await owner.query(`SELECT set_config('app.tenant_id', $1, true)`, [adminA.tenantId]);
        await owner.query(
          `UPDATE idempotency_keys SET created_at = now() - make_interval(days => $2) WHERE key = $1`,
          [key, days],
        );
        await owner.query('COMMIT');
      };

      // A device may replay after 44 days offline: the key is still remembered.
      await age(44);
      await write(
        tokenA,
        'post',
        '/companies',
        { code: 'MID-KEY', name: 'Mid key' },
        newKey(),
      ).expect(201);
      expect(await count(adminA, 'idempotency_keys WHERE key = $1', [key])).toBe(1);

      // Any new key triggers the clean-up of the expired ones of the tenant.
      await age(46);
      await write(
        tokenA,
        'post',
        '/companies',
        { code: 'NEW-KEY', name: 'New key' },
        newKey(),
      ).expect(201);
      expect(await count(adminA, 'idempotency_keys WHERE key = $1', [key])).toBe(0);
    });
  });

  // ------------------------------------------------------------ client ids

  describe('identifier chosen by the client', () => {
    it('is accepted when well formed — v7 or v4 — and kept', async () => {
      const v7 = uuidv7();
      const v4 = randomUUID();
      expect(
        (
          await write(tokenA, 'post', '/companies', { id: v7, code: 'ID-V7', name: 'V7' }).expect(
            201,
          )
        ).body.id,
      ).toBe(v7);
      expect(
        (
          await write(tokenA, 'post', '/companies', { id: v4, code: 'ID-V4', name: 'V4' }).expect(
            201,
          )
        ).body.id,
      ).toBe(v4);
      await get(tokenA, `/companies/${v4}`).expect(200);
    });

    it.each(['not-a-uuid', '00000000-0000-0000-0000-000000000000', 42])(
      'is rejected when malformed (%p)',
      async (id) => {
        const response = await write(tokenA, 'post', '/companies', {
          id,
          code: 'ID-BAD',
          name: 'Bad id',
        }).expect(400);
        expect(response.body.details.map((detail: { path: string }) => detail.path)).toEqual([
          'id',
        ]);
      },
    );

    it('the same identifier replayed with the same content creates no duplicate', async () => {
      const id = uuidv7();
      const company = (
        await write(tokenA, 'post', '/companies', { code: 'ID-PARENT', name: 'Parent' }).expect(201)
      ).body;
      const body = { id, companyId: company.id, code: 'ID-SITE', name: 'Same site', ...SITE };
      const first = await write(tokenA, 'post', '/sites', body).expect(201);
      const second = await write(tokenA, 'post', '/sites', body).expect(201);
      expect(second.body).toEqual(first.body);
      expect(await count(adminA, 'sites WHERE id = $1', [id])).toBe(1);
      expect(
        await count(adminA, `audit_events WHERE action = 'site.created' AND resource_id = $1`, [
          id,
        ]),
      ).toBe(1);

      const deptId = uuidv7();
      await write(tokenA, 'post', '/departments', {
        id: deptId,
        siteId: id,
        name: 'Same dept',
      }).expect(201);
      await write(tokenA, 'post', '/departments', {
        id: deptId,
        siteId: id,
        name: 'Same dept',
      }).expect(201);
      expect(await count(adminA, 'departments WHERE id = $1', [deptId])).toBe(1);
    });

    it('the same identifier with a different content is a conflict', async () => {
      const id = uuidv7();
      await write(tokenA, 'post', '/companies', { id, code: 'ID-ONE', name: 'One' }).expect(201);
      const response = await write(tokenA, 'post', '/companies', {
        id,
        code: 'ID-TWO',
        name: 'Two',
      }).expect(409);
      expect(response.body).toMatchObject({ code: 'CONFLICT', details: { reason: 'id_taken' } });
      expect((await get(tokenA, `/companies/${id}`).expect(200)).body.name).toBe('One');
    });

    it('CC-1: an identifier used by another tenant gives exactly the answer of an ordinary conflict', async () => {
      const id = uuidv7();
      await write(tokenB, 'post', '/companies', {
        id,
        code: 'SECRET-OF-B',
        name: 'Secret of B',
      }).expect(201);

      // In A: same id, a content A has never seen.
      const crossTenant = await write(tokenA, 'post', '/companies', {
        id,
        code: 'MINE-A',
        name: 'Mine',
      }).expect(409);
      // In A: an ordinary conflict on an id of A.
      const ownId = uuidv7();
      await write(tokenA, 'post', '/companies', { id: ownId, code: 'OWN-A', name: 'Own' }).expect(
        201,
      );
      const ordinary = await write(tokenA, 'post', '/companies', {
        id: ownId,
        code: 'MINE-A',
        name: 'Mine',
      }).expect(409);

      const strip = (body: Record<string, unknown>) => ({ ...body, requestId: undefined });
      expect(strip(crossTenant.body)).toEqual(strip(ordinary.body));
      expect(JSON.stringify(crossTenant.body)).not.toMatch(/SECRET|B\b|idem-bravo/);
      // Even the exact content of B is a conflict, never a "replay" handing out B's record.
      const sameAsB = await write(tokenA, 'post', '/companies', {
        id,
        code: 'SECRET-OF-B',
        name: 'Secret of B',
      }).expect(409);
      expect(strip(sameAsB.body)).toEqual(strip(ordinary.body));
      await get(tokenA, `/companies/${id}`).expect(404);
    });

    it('a code already used keeps its own explanation', async () => {
      await write(tokenA, 'post', '/companies', { code: 'TAKEN', name: 'Taken' }).expect(201);
      const response = await write(tokenA, 'post', '/companies', {
        id: uuidv7(),
        code: 'TAKEN',
        name: 'Again',
      }).expect(409);
      expect(response.body.details).toEqual({ reason: 'code_taken' });
    });
  });

  // ---------------------------------------------------------------- version

  describe('version', () => {
    it('an update with an outdated version is refused and overwrites nothing', async () => {
      const company = (
        await write(tokenA, 'post', '/companies', { code: 'VERSION', name: 'Version 1' }).expect(
          201,
        )
      ).body;
      await write(tokenA, 'patch', `/companies/${company.id}`, {
        name: 'Version 2',
        version: 1,
      }).expect(200);
      const stale = await write(tokenA, 'patch', `/companies/${company.id}`, {
        name: 'Lost update',
        version: 1,
      }).expect(409);
      expect(stale.body).toMatchObject({ code: 'CONFLICT', details: { reason: 'stale_version' } });
      expect((await get(tokenA, `/companies/${company.id}`).expect(200)).body).toMatchObject({
        name: 'Version 2',
        version: 2,
      });
    });

    it('two simultaneous updates from the same version: one wins, the other gets 409', async () => {
      const company = (
        await write(tokenA, 'post', '/companies', { code: 'RACE-V', name: 'Start' }).expect(201)
      ).body;
      const answers = await Promise.all(
        ['Edit A', 'Edit B', 'Edit C'].map((name) =>
          write(tokenA, 'patch', `/companies/${company.id}`, { name, version: 1 }),
        ),
      );
      expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409, 409]);
      const winner = answers.find((answer) => answer.status === 200)?.body.name;
      expect((await get(tokenA, `/companies/${company.id}`).expect(200)).body).toMatchObject({
        name: winner,
        version: 2,
      });
    });
  });
});
