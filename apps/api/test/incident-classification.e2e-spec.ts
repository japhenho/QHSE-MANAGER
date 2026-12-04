import { PERMISSIONS, type PermissionKey } from '@qhse/shared';
import type pg from 'pg';
import request from 'supertest';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { uuidv7 } from '../src/tenancy/index.js';
import { createTestApp, type TestApp } from './create-test-app.js';
import { type Account, addUser, openSession, seedAccount } from './support/auth.js';
import { createOwnerClient, resetDatabase } from './support/db.js';
import {
  type EndpointCase,
  expectInvisibleAcrossTenants,
  expectInvisibleOutsideScope,
  expectListExcludes,
  expectListLimitedToScope,
  expectPermissionRequired,
} from './support/endpoint-contract.js';
import { asTenant, sqlState } from './support/tenants.js';

const SITE = { countryCode: 'CG', timeZone: 'Africa/Brazzaville', currencyCode: 'XAF' };
const READ = PERMISSIONS.INCIDENT_CLASSIFICATION_READ;
const MANAGE = PERMISSIONS.INCIDENT_CLASSIFICATION_MANAGE;
const BASE = '/api/v1/incident-classification';

/**
 * Organisation of tenant A:   C1 ── S1, S2      C2 ── S3
 * Tenant B has its own company CB and site SB.
 */
describe('incident classification referential (lot P2-01)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let adminA: Account;
  let adminB: Account;
  let tokenA: string;
  let tokenB: string;
  type Place = 'C1' | 'C2' | 'S1' | 'S2' | 'S3' | 'CB' | 'SB';
  const id = {} as Record<Place, string>;

  const server = () => request(app.getHttpServer());
  const api = (token: string) => {
    const auth = { Authorization: `Bearer ${token}` };
    return {
      get: (url: string) => server().get(`${BASE}${url}`).set(auth),
      post: (url: string, body: object = {}) => server().post(`${BASE}${url}`).set(auth).send(body),
      patch: (url: string, body: object) => server().patch(`${BASE}${url}`).set(auth).send(body),
    };
  };

  async function tokenOf(account: Account): Promise<string> {
    app.get(RateLimiter).reset();
    return (await openSession(app, account)).accessToken;
  }

  let userCounter = 0;
  async function userWith(
    permissions: readonly PermissionKey[],
    scope?: { type: 'company' | 'site' | 'department'; id: string },
  ): Promise<string> {
    userCounter += 1;
    const account = await addUser(owner, adminA, `class-user${String(userCounter)}`, {
      permissions,
      scope,
    });
    return tokenOf(account);
  }

  const labels = (fr: string, en = `${fr} (en)`) => ({ fr, en });
  function createValue(
    token: string,
    body: {
      kind?: string;
      code: string;
      rank?: number;
      siteId?: string;
      id?: string;
      labels?: object;
    },
  ) {
    return api(token).post('/values', {
      kind: 'EVENT_TYPE',
      rank: 1,
      labels: labels(body.code),
      ...body,
    });
  }

  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, adminA.tenantId, async () => (await owner.query<T>(sql, values)).rows);

  const auditOf = (valueId: string) =>
    sqlA<{
      action: string;
      metadata: Record<string, unknown>;
      from_status: string | null;
      to_status: string | null;
    }>(
      'SELECT action, metadata, from_status, to_status FROM audit_events WHERE resource_id = $1 ORDER BY occurred_at, id',
      [valueId],
    );

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'class-alpha', { administrator: true });
    adminB = await seedAccount(owner, 'class-bravo', { administrator: true });
    app = await createTestApp();
    tokenA = await tokenOf(adminA);
    tokenB = await tokenOf(adminB);

    const http = (token: string) => ({
      post: (url: string, body: object) =>
        server().post(`/api/v1${url}`).set('Authorization', `Bearer ${token}`).send(body),
    });
    const company = async (token: string, code: string) =>
      (
        await http(token)
          .post('/companies', { code, name: `Company ${code}` })
          .expect(201)
      ).body.id as string;
    const site = async (token: string, companyId: string, code: string) =>
      (
        await http(token)
          .post('/sites', { companyId, code, name: `Site ${code}`, ...SITE })
          .expect(201)
      ).body.id as string;
    id.C1 = await company(tokenA, 'C1');
    id.C2 = await company(tokenA, 'C2');
    id.S1 = await site(tokenA, id.C1, 'S1');
    id.S2 = await site(tokenA, id.C1, 'S2');
    id.S3 = await site(tokenA, id.C2, 'S3');
    id.CB = await company(tokenB, 'CB');
    id.SB = await site(tokenB, id.CB, 'SB');
  });

  afterAll(async () => {
    await owner?.end();
    await app?.close();
  });

  // --------------------------------------------------------------- the data

  describe('values are data, configured by each tenant', () => {
    it('a new tenant has no value at all: nothing is built in', async () => {
      const response = await api(tokenA).get('/values?status=all').expect(200);
      expect(response.body).toMatchObject({ items: [], total: 0 });
      expect((await api(tokenA).get('/resolved').expect(200)).body).toEqual([]);
    });

    it('creates a value for the whole tenant, and a value for one site', async () => {
      const tenantValue = await createValue(tokenA, {
        code: 'near_miss',
        rank: 2,
        labels: labels('Presque-accident', 'Near miss'),
      }).expect(201);
      expect(tenantValue.body).toMatchObject({
        kind: 'EVENT_TYPE',
        code: 'NEAR_MISS',
        labels: { fr: 'Presque-accident', en: 'Near miss' },
        rank: 2,
        siteId: null,
        siteName: null,
        active: true,
        version: 1,
        deactivatedAt: null,
      });
      const siteValue = await createValue(tokenA, {
        code: 'NEAR_MISS',
        siteId: id.S1,
        rank: 2,
      }).expect(201);
      expect(siteValue.body).toMatchObject({ siteId: id.S1, siteName: 'Site S1' });
      expect(await auditOf(tenantValue.body.id as string)).toEqual([
        {
          action: 'incident_classification.value_created',
          metadata: {
            kind: 'EVENT_TYPE',
            code: 'NEAR_MISS',
            labels: { fr: 'Presque-accident', en: 'Near miss' },
            rank: 2,
            siteId: null,
          },
          from_status: null,
          to_status: null,
        },
      ]);
    });

    it('refuses a value whose English label is missing, naming the field', async () => {
      const response = await createValue(tokenA, {
        code: 'OBSERVATION',
        labels: { fr: 'Observation' },
      }).expect(400);
      expect(JSON.stringify(response.body)).toContain('labels.en');
      const blank = await createValue(tokenA, {
        code: 'OBSERVATION',
        labels: { fr: 'Observation', en: '   ' },
      }).expect(400);
      expect(JSON.stringify(blank.body)).toContain('labels.en');
    });

    it('one code per kind at each level; the same code is free in another kind and another tenant', async () => {
      const again = await createValue(tokenA, { code: 'NEAR_MISS' }).expect(409);
      expect(again.body).toMatchObject({ code: 'CONFLICT', details: { reason: 'code_taken' } });
      await createValue(tokenA, { code: 'NEAR_MISS', siteId: id.S1 }).expect(409);
      await createValue(tokenA, { code: 'NEAR_MISS', kind: 'SEVERITY' }).expect(201);
      await createValue(tokenB, { code: 'NEAR_MISS' }).expect(201);
    });

    it('replays a creation with the same client identifier; another content is a conflict', async () => {
      const clientId = uuidv7();
      const body = { id: clientId, code: 'FIRST_AID', rank: 3 };
      const first = await createValue(tokenA, body).expect(201);
      const replay = await createValue(tokenA, body).expect(201);
      expect(replay.body).toEqual(first.body);
      const other = await createValue(tokenA, { ...body, rank: 4 }).expect(409);
      expect(other.body).toMatchObject({ details: { reason: 'id_taken' } });
      // Used in tenant A: tenant B gets the same conflict, nothing about A.
      const foreign = await createValue(tokenB, { ...body, code: 'OTHER_CODE' }).expect(409);
      expect(foreign.body).toMatchObject({ details: { reason: 'id_taken' } });
      expect(await auditOf(clientId)).toHaveLength(1);
    });

    it('refuses a value for an archived site', async () => {
      const archived = (
        await server()
          .post('/api/v1/sites')
          .set('Authorization', `Bearer ${tokenA}`)
          .send({ companyId: id.C2, code: 'SX', name: 'Site SX', ...SITE })
          .expect(201)
      ).body.id as string;
      await server()
        .post(`/api/v1/sites/${archived}/archive`)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200);
      const response = await createValue(tokenA, { code: 'SPILL', siteId: archived }).expect(409);
      expect(response.body).toMatchObject({ details: { reason: 'site_archived' } });
    });
  });

  // ------------------------------------------------- immutability and history

  describe('a value keeps its meaning', () => {
    let valueId: string;

    beforeAll(async () => {
      valueId = (
        await createValue(tokenA, {
          code: 'MAJOR',
          kind: 'SEVERITY',
          rank: 4,
          labels: labels('Majeure', 'Major'),
        }).expect(201)
      ).body.id as string;
    });

    it('changes labels and rank against the version read, and traces before and after', async () => {
      const updated = await api(tokenA)
        .patch(`/values/${valueId}`, { version: 1, labels: labels('Grave', 'Serious'), rank: 5 })
        .expect(200);
      expect(updated.body).toMatchObject({
        code: 'MAJOR',
        labels: { fr: 'Grave', en: 'Serious' },
        rank: 5,
        version: 2,
      });
      const stale = await api(tokenA)
        .patch(`/values/${valueId}`, { version: 1, rank: 3 })
        .expect(409);
      expect(stale.body).toMatchObject({ details: { reason: 'stale_version' } });

      const audit = await auditOf(valueId);
      expect(audit[1]).toMatchObject({
        action: 'incident_classification.value_updated',
        metadata: {
          code: 'MAJOR',
          before: { labels: { fr: 'Majeure', en: 'Major' }, rank: 4 },
          after: { labels: { fr: 'Grave', en: 'Serious' }, rank: 5 },
        },
      });
    });

    it('never changes its kind, its code or its level through the API', async () => {
      for (const change of [{ code: 'OTHER' }, { kind: 'EVENT_TYPE' }, { siteId: id.S1 }]) {
        await api(tokenA)
          .patch(`/values/${valueId}`, { version: 2, ...change })
          .expect(400);
      }
    });

    it('the database refuses to change its code or to delete it, even for the owner role', async () => {
      expect(
        await sqlState(() =>
          sqlA(`UPDATE incident_classification_values SET code = 'OTHER' WHERE id = $1`, [valueId]),
        ),
      ).toBe('42501');
      expect(
        await sqlState(() =>
          sqlA('DELETE FROM incident_classification_values WHERE id = $1', [valueId]),
        ),
      ).toBe('42501');
      expect(await sqlState(() => sqlA('DELETE FROM incident_classification_values'))).toBe(
        '42501',
      );
    });

    it('has no delete route: a value is deactivated and reactivated, each change traced', async () => {
      await server()
        .delete(`${BASE}/values/${valueId}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(404);

      const off = await api(tokenA).post(`/values/${valueId}/deactivate`).expect(200);
      expect(off.body).toMatchObject({ active: false, version: 3 });
      expect(off.body.deactivatedAt).toEqual(expect.any(String));
      // Idempotent: nothing more is traced.
      await api(tokenA).post(`/values/${valueId}/deactivate`).expect(200);
      const hidden = await api(tokenA).get('/values?kind=SEVERITY').expect(200);
      expect(hidden.body.items.map((item: { id: string }) => item.id)).not.toContain(valueId);
      const inactive = await api(tokenA).get('/values?status=inactive').expect(200);
      expect(inactive.body.items.map((item: { id: string }) => item.id)).toContain(valueId);

      const on = await api(tokenA).post(`/values/${valueId}/activate`).expect(200);
      expect(on.body).toMatchObject({ active: true, version: 4, deactivatedAt: null });

      const transitions = (await auditOf(valueId)).slice(2);
      expect(transitions).toEqual([
        expect.objectContaining({
          action: 'incident_classification.value_deactivated',
          from_status: 'ACTIVE',
          to_status: 'INACTIVE',
        }),
        expect.objectContaining({
          action: 'incident_classification.value_activated',
          from_status: 'INACTIVE',
          to_status: 'ACTIVE',
        }),
      ]);
    });
  });

  // -------------------------------------------------------------- resolution

  describe('resolution on a site: the site value wins when it exists', () => {
    let ids: Record<string, string>;

    beforeAll(async () => {
      const make = async (key: string, body: Parameters<typeof createValue>[1]) =>
        [
          key,
          (await createValue(tokenA, { kind: 'SEVERITY', ...body }).expect(201)).body.id,
        ] as const;
      ids = Object.fromEntries([
        await make('LOW', { code: 'LOW', rank: 1 }),
        await make('MEDIUM', { code: 'MEDIUM', rank: 2 }),
        await make('HIGH', { code: 'HIGH', rank: 3 }),
        // S2 relabels MEDIUM, withdraws HIGH and adds its own level.
        await make('MEDIUM@S2', {
          code: 'MEDIUM',
          rank: 2,
          siteId: id.S2,
          labels: labels('Moyenne (S2)'),
        }),
        await make('HIGH@S2', { code: 'HIGH', rank: 3, siteId: id.S2 }),
        await make('CRITICAL@S2', { code: 'CRITICAL', rank: 6, siteId: id.S2 }),
      ]);
      await api(tokenA).post(`/values/${ids['HIGH@S2']}/deactivate`).expect(200);
    });

    const resolved = async (query: string) =>
      (
        (await api(tokenA).get(`/resolved?kind=SEVERITY${query}`).expect(200)).body as {
          id: string;
          origin: string;
          code: string;
        }[]
      ).filter((item) => ids[`${item.code}`] !== undefined || item.origin === 'site');

    it('on a site with its own values: they replace the tenant values of the same code', async () => {
      expect((await resolved(`&siteId=${id.S2}`)).map((item) => [item.code, item.origin])).toEqual([
        ['LOW', 'tenant'],
        ['MEDIUM', 'site'],
        ['CRITICAL', 'site'],
      ]);
    });

    it('on a site without values of its own: the tenant values apply', async () => {
      expect((await resolved(`&siteId=${id.S3}`)).map((item) => [item.code, item.origin])).toEqual([
        ['LOW', 'tenant'],
        ['MEDIUM', 'tenant'],
        ['HIGH', 'tenant'],
      ]);
    });

    it('a deactivated tenant value disappears where no site value replaces it', async () => {
      await api(tokenA).post(`/values/${ids.LOW}/deactivate`).expect(200);
      expect((await resolved(`&siteId=${id.S3}`)).map((item) => item.code)).toEqual([
        'MEDIUM',
        'HIGH',
      ]);
      await api(tokenA).post(`/values/${ids.LOW}/activate`).expect(200);
    });
  });

  // ------------------------------------------------------------- CC-1 / CC-2

  describe('isolation and permissions', () => {
    let inS1: string;
    let inS2: string;
    let ofTenant: string;

    beforeAll(async () => {
      inS1 = (await createValue(tokenA, { code: 'OBS_S1', siteId: id.S1 }).expect(201)).body.id;
      inS2 = (await createValue(tokenA, { code: 'OBS_S2', siteId: id.S2 }).expect(201)).body.id;
      ofTenant = (await createValue(tokenA, { code: 'OBS_TENANT' }).expect(201)).body.id;
    });

    const routes = (valueId: string): EndpointCase[] => [
      { method: 'get', url: `${BASE}/values/${valueId}` },
      { method: 'patch', url: `${BASE}/values/${valueId}`, body: { version: 1, rank: 7 } },
      { method: 'post', url: `${BASE}/values/${valueId}/deactivate` },
      { method: 'post', url: `${BASE}/values/${valueId}/activate` },
    ];

    it('CC-2: every route needs its permission', async () => {
      const nobody = await userWith([]);
      const readerOnly = await userWith([READ]);
      await expectPermissionRequired(app, { method: 'get', url: `${BASE}/values` }, nobody);
      await expectPermissionRequired(app, { method: 'get', url: `${BASE}/resolved` }, nobody);
      await expectPermissionRequired(
        app,
        {
          method: 'post',
          url: `${BASE}/values`,
          body: { kind: 'EVENT_TYPE', code: 'X1', rank: 1, labels: labels('X') },
        },
        readerOnly,
      );
      for (const route of routes(inS2)) {
        await expectPermissionRequired(app, route, route.method === 'get' ? nobody : readerOnly);
      }
    });

    it('CC-1: a user of another tenant gets the answer of an unknown value', async () => {
      for (const valueId of [inS2, ofTenant]) {
        for (const route of routes(valueId)) {
          await expectInvisibleAcrossTenants(
            app,
            route,
            route.url.replace(valueId, uuidv7()),
            tokenB,
          );
        }
      }
      await expectListExcludes(app, `${BASE}/values?status=all&pageSize=100`, tokenB, [
        inS1,
        inS2,
        ofTenant,
      ]);
      // Neither a site of A in a resolution nor as the level of a new value.
      const resolvedForeign = await api(tokenB).get(`/resolved?siteId=${id.S1}`).expect(404);
      const resolvedUnknown = await api(tokenB).get(`/resolved?siteId=${uuidv7()}`).expect(404);
      expect({ ...resolvedForeign.body, requestId: undefined }).toEqual({
        ...resolvedUnknown.body,
        requestId: undefined,
      });
      await createValue(tokenB, { code: 'INTRUDER', siteId: id.S1 }).expect(404);
      const resolvedB = (await api(tokenB).get('/resolved').expect(200)).body as { id: string }[];
      expect(resolvedB.map((item) => item.id)).not.toEqual(expect.arrayContaining([ofTenant]));
    });

    it('scope: a reader of S1 sees the tenant values and S1, nothing of S2', async () => {
      const readerS1 = await userWith([READ], { type: 'site', id: id.S1 });
      const all = (await api(tokenA).get('/values?status=all&pageSize=100').expect(200)).body
        .items as { id: string; siteId: string | null }[];
      await expectListLimitedToScope(app, `${BASE}/values?status=all&pageSize=100`, readerS1, {
        visibleIds: all
          .filter((item) => item.siteId === null || item.siteId === id.S1)
          .map((item) => item.id),
        hiddenIds: [inS2],
      });
      await expectInvisibleOutsideScope(
        app,
        { method: 'get', url: `${BASE}/values/${inS2}` },
        `${BASE}/values/${uuidv7()}`,
        readerS1,
      );
      await api(readerS1).get(`/values/${ofTenant}`).expect(200);
      await api(readerS1).get(`/resolved?siteId=${id.S1}`).expect(200);
      await api(readerS1).get(`/resolved?siteId=${id.S2}`).expect(404);
    });

    it('scope: a manager of S1 manages S1 only — not S2, not the tenant values', async () => {
      const managerS1 = await userWith([READ, MANAGE], { type: 'site', id: id.S1 });
      await createValue(managerS1, { code: 'S1_ONLY', siteId: id.S1 }).expect(201);
      await api(managerS1).patch(`/values/${inS1}`, { version: 1, rank: 2 }).expect(200);

      // Another site of the same tenant: the answer of an unknown site or value.
      await createValue(managerS1, { code: 'S2_TRY', siteId: id.S2 }).expect(404);
      for (const route of routes(inS2).slice(1)) {
        await expectInvisibleOutsideScope(app, route, route.url.replace(inS2, uuidv7()), managerS1);
      }
      // The tenant values: readable, but neither created nor changed from a site scope.
      const tenantWide = await createValue(managerS1, { code: 'TENANT_TRY' }).expect(403);
      expect(tenantWide.body).toMatchObject({
        code: 'FORBIDDEN',
        details: { reason: 'outside_scope' },
      });
      await api(managerS1).patch(`/values/${ofTenant}`, { version: 1, rank: 2 }).expect(404);
      await api(managerS1).post(`/values/${ofTenant}/deactivate`).expect(404);
    });

    it('scope: a manager of company C1 manages the values of its sites, not of C2', async () => {
      const managerC1 = await userWith([READ, MANAGE], { type: 'company', id: id.C1 });
      await createValue(managerC1, { code: 'C1_S2', siteId: id.S2 }).expect(201);
      await createValue(managerC1, { code: 'C1_S3', siteId: id.S3 }).expect(404);
    });
  });
});
