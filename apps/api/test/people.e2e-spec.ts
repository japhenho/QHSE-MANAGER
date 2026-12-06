import { PERMISSIONS, type PermissionKey } from '@qhse/shared';
import type pg from 'pg';
import request from 'supertest';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { uuidv7 } from '../src/tenancy/index.js';
import { createTestApp, type TestApp } from './create-test-app.js';
import {
  type Account,
  addUser,
  grantPermissions,
  openSession,
  seedAccount,
} from './support/auth.js';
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
const { PEOPLE_READ: READ, PEOPLE_MANAGE: MANAGE, USER_READ } = PERMISSIONS;
const BASE = '/api/v1/people';

interface PersonBody {
  id: string;
  number: string;
  lastName: string;
  firstName: string;
  employeeNumber: string | null;
  site: { id: string; name: string };
  employer: { id: string; name: string };
  hasAccount: boolean;
  account: { id: string; email: string } | null;
  version: number;
  archivedAt: string | null;
  canManage: boolean;
}

/**
 * Register of people (lot P3-01). Tenant A: C1 ── S1, S2 ; C2 ── S3 ; tenant B: CB ── SB.
 */
describe('Register of people (lot P3-01)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let adminA: Account;
  let tokenA: string;
  let tokenB: string;
  let accountB: Account;
  const id = {} as Record<'C1' | 'C2' | 'S1' | 'S2' | 'S3' | 'CB' | 'SB', string>;
  /** Manages the people of the whole tenant and reads its users. */
  let manager: string;
  /** Manages the people of S1. */
  let managerS1: string;
  /** Manages the people of S2. */
  let managerS2: string;
  /** Reads the people of the whole tenant, manages those of S2 only. */
  let readerManagerS2: string;
  /** Reads the people of S1. */
  let readerS1: string;
  /** Holds nothing. */
  let nobody: string;
  /** Accounts to link: they hold nothing. */
  let alice: Account;
  let bruno: Account;

  const server = () => request(app.getHttpServer());
  const http = (token: string) => {
    const auth = { Authorization: `Bearer ${token}` };
    return {
      get: (url: string) => server().get(`/api/v1${url}`).set(auth),
      post: (url: string, body: object = {}) => server().post(`/api/v1${url}`).set(auth).send(body),
      patch: (url: string, body: object) => server().patch(`/api/v1${url}`).set(auth).send(body),
    };
  };
  const reasonOf = (body: unknown) => (body as { details?: { reason?: string } }).details?.reason;

  async function tokenOf(account: Account): Promise<string> {
    app.get(RateLimiter).reset();
    return (await openSession(app, account)).accessToken;
  }
  let counter = 0;
  async function accountWith(
    permissions: readonly PermissionKey[],
    scope?: { type: 'company' | 'site'; id: string },
  ): Promise<string> {
    counter += 1;
    return tokenOf(
      await addUser(owner, adminA, `people-user${String(counter)}`, { permissions, scope }),
    );
  }
  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, adminA.tenantId, async () => (await owner.query<T>(sql, values)).rows);

  let serial = 0;
  async function register(token: string, siteId: string, fields: object = {}) {
    serial += 1;
    return (
      await http(token)
        .post('/people', {
          siteId,
          employerId: id.C1,
          lastName: `DÉMO Nom ${String(serial)}`,
          firstName: 'DÉMO Prénom',
          ...fields,
        })
        .expect(201)
    ).body as PersonBody;
  }
  const auditOf = (personId: string) =>
    sqlA<{ action: string; from_status: string | null; to_status: string | null }>(
      `SELECT action, from_status, to_status FROM audit_events
        WHERE resource_id = $1 ORDER BY occurred_at, id`,
      [personId],
    );

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'people-alpha', { administrator: true });
    const adminB = await seedAccount(owner, 'people-bravo', { administrator: true });
    app = await createTestApp();
    tokenA = await tokenOf(adminA);
    tokenB = await tokenOf(adminB);
    const company = async (token: string, code: string) =>
      (
        await http(token)
          .post('/companies', { code, name: `DÉMO Entreprise ${code}` })
          .expect(201)
      ).body.id as string;
    const site = async (token: string, companyId: string, code: string) =>
      (
        await http(token)
          .post('/sites', { companyId, code, name: `DÉMO Site ${code}`, ...SITE })
          .expect(201)
      ).body.id as string;
    id.C1 = await company(tokenA, 'C1');
    id.C2 = await company(tokenA, 'C2');
    id.S1 = await site(tokenA, id.C1, 'S1');
    id.S2 = await site(tokenA, id.C1, 'S2');
    id.S3 = await site(tokenA, id.C2, 'S3');
    id.CB = await company(tokenB, 'CB');
    id.SB = await site(tokenB, id.CB, 'SB');

    const s1 = { type: 'site', id: id.S1 } as const;
    const s2 = { type: 'site', id: id.S2 } as const;
    manager = await accountWith([READ, MANAGE, USER_READ]);
    managerS1 = await accountWith([READ, MANAGE], s1);
    managerS2 = await accountWith([READ, MANAGE], s2);
    counter += 1;
    const mixed = await addUser(owner, adminA, `people-user${String(counter)}`, {
      permissions: [READ],
    });
    // A second role, on S2 only: managing there, reading everywhere.
    await grantPermissions(owner, mixed, [MANAGE], { type: 'site', id: id.S2 });
    readerManagerS2 = await tokenOf(mixed);
    readerS1 = await accountWith([READ], s1);
    nobody = await accountWith([]);
    alice = await addUser(owner, adminA, 'people-alice');
    bruno = await addUser(owner, adminA, 'people-bruno');
    accountB = adminB;
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  // ------------------------------------------------------------- register

  describe('register', () => {
    it('a manager of S1 registers a person on S1, numbered by the server, and nowhere else', async () => {
      const person = await register(managerS1, id.S1, { employeeNumber: ' mat-0001 ' });
      expect(person).toMatchObject({
        site: { id: id.S1 },
        employer: { id: id.C1 },
        employeeNumber: 'MAT-0001',
        hasAccount: false,
        account: null,
        archivedAt: null,
        canManage: true,
        version: 1,
      });
      expect(person.number).toMatch(/^PER-\d{4}$/);
      // Another site, or an employer owning no site of the caller's scope: unknown.
      await http(managerS1)
        .post('/people', {
          siteId: id.S2,
          employerId: id.C1,
          lastName: 'DÉMO x',
          firstName: 'DÉMO y',
        })
        .expect(404);
      await http(managerS1)
        .post('/people', {
          siteId: id.S1,
          employerId: id.C2,
          lastName: 'DÉMO x',
          firstName: 'DÉMO y',
        })
        .expect(404);
      // A number sent by the client is refused (strict schema).
      await http(managerS1)
        .post('/people', {
          siteId: id.S1,
          employerId: id.C1,
          lastName: 'DÉMO x',
          firstName: 'DÉMO y',
          number: 'PER-9999',
        })
        .expect(400);
      expect((await auditOf(person.id)).map((row) => row.action)).toEqual(['person.created']);
    });

    it('the form options follow the scope of people:manage', async () => {
      const own = (await http(managerS1).get('/people/options').expect(200)).body as {
        sites: { id: string }[];
        employers: { id: string }[];
        canLinkAccount: boolean;
      };
      expect(own.sites.map((site) => site.id)).toEqual([id.S1]);
      expect(own.employers.map((company) => company.id)).toEqual([id.C1]);
      expect(own.canLinkAccount).toBe(false);
      const all = (await http(manager).get('/people/options').expect(200)).body as typeof own;
      expect(all.sites.map((site) => site.id).sort()).toEqual([id.S1, id.S2, id.S3].sort());
      expect(all.employers.map((company) => company.id).sort()).toEqual([id.C1, id.C2].sort());
      expect(all.canLinkAccount).toBe(true);
    });

    it('a staff number is unique in the tenant, whatever its case', async () => {
      await register(managerS1, id.S1, { employeeNumber: 'MAT-0100' });
      const again = await http(managerS2)
        .post('/people', {
          siteId: id.S2,
          employerId: id.C1,
          lastName: 'DÉMO x',
          firstName: 'DÉMO y',
          employeeNumber: 'mat-0100',
        })
        .expect(409);
      expect(reasonOf(again.body)).toBe('employee_number_taken');
      const other = await register(managerS2, id.S2, { employeeNumber: 'MAT-0101' });
      const changed = await http(managerS2)
        .patch(`/people/${other.id}`, { version: other.version, employeeNumber: 'MAT-0100' })
        .expect(409);
      expect(reasonOf(changed.body)).toBe('employee_number_taken');
      // Another tenant may use the same number.
      await http(tokenB)
        .post('/people', {
          siteId: id.SB,
          employerId: id.CB,
          lastName: 'DÉMO x',
          firstName: 'DÉMO y',
          employeeNumber: 'MAT-0100',
        })
        .expect(201);
      // And the database refuses a duplicate too.
      const state = await sqlState(() =>
        sqlA(`UPDATE people SET employee_number = 'MAT-0100' WHERE id = $1`, [other.id]),
      );
      expect(state).toBe('23505');
    });

    it('a change needs the version read; a person moves only between sites the caller manages', async () => {
      const person = await register(managerS1, id.S1);
      const stale = await http(managerS1)
        .patch(`/people/${person.id}`, { version: person.version + 1, firstName: 'DÉMO Autre' })
        .expect(409);
      expect(reasonOf(stale.body)).toBe('stale_version');
      const renamed = (
        await http(managerS1)
          .patch(`/people/${person.id}`, { version: person.version, firstName: 'DÉMO Autre' })
          .expect(200)
      ).body as PersonBody;
      expect(renamed).toMatchObject({ firstName: 'DÉMO Autre', version: person.version + 1 });
      await http(managerS1)
        .patch(`/people/${person.id}`, { version: renamed.version, siteId: id.S2 })
        .expect(404);
      const moved = (
        await http(manager)
          .patch(`/people/${person.id}`, { version: renamed.version, siteId: id.S2 })
          .expect(200)
      ).body as PersonBody;
      expect(moved.site.id).toBe(id.S2);
      await http(managerS1).get(`/people/${person.id}`).expect(404);
      await http(managerS2).get(`/people/${person.id}`).expect(200);
      expect((await auditOf(person.id)).map((row) => row.action)).toEqual([
        'person.created',
        'person.updated',
        'person.updated',
      ]);
    });

    it('a person seen but outside the scope of people:manage cannot be changed', async () => {
      const person = await register(managerS1, id.S1);
      const seen = (await http(readerManagerS2).get(`/people/${person.id}`).expect(200))
        .body as PersonBody;
      expect(seen.canManage).toBe(false);
      for (const call of [
        http(readerManagerS2).patch(`/people/${person.id}`, {
          version: person.version,
          firstName: 'DÉMO x',
        }),
        http(readerManagerS2).post(`/people/${person.id}/archive`),
        http(readerManagerS2).post(`/people/${person.id}/restore`),
      ]) {
        const refused = await call.expect(403);
        expect(reasonOf(refused.body)).toBe('outside_scope');
      }
    });

    it('a retried creation gives the same person back; its identifier is not anyone else’s', async () => {
      const clientId = uuidv7();
      const body = {
        id: clientId,
        siteId: id.S1,
        employerId: id.C1,
        lastName: 'DÉMO Reprise',
        firstName: 'DÉMO Prénom',
      };
      const first = (await http(managerS1).post('/people', body).expect(201)).body as PersonBody;
      const again = (await http(managerS1).post('/people', body).expect(201)).body as PersonBody;
      expect(again).toEqual(first);
      const taken = await http(manager).post('/people', body).expect(409);
      expect(reasonOf(taken.body)).toBe('id_taken');
      // An identifier used in another tenant looks the same.
      const elsewhere = await http(tokenB)
        .post('/people', { ...body, siteId: id.SB, employerId: id.CB })
        .expect(409);
      expect(reasonOf(elsewhere.body)).toBe('id_taken');
    });
  });

  // ------------------------------------------------------------- accounts

  describe('linked account', () => {
    it('linking needs user:read on the whole tenant; the account shows only to its holder', async () => {
      const refused = await http(managerS1)
        .post('/people', {
          siteId: id.S1,
          employerId: id.C1,
          lastName: 'DÉMO x',
          firstName: 'DÉMO y',
          userId: alice.userId,
        })
        .expect(403);
      expect(reasonOf(refused.body)).toBe('outside_scope');

      const person = await register(manager, id.S1, { userId: alice.userId });
      expect(person).toMatchObject({
        hasAccount: true,
        account: { id: alice.userId, email: alice.email },
      });
      const read = (await http(readerS1).get(`/people/${person.id}`).expect(200))
        .body as PersonBody;
      expect(read).toMatchObject({ hasAccount: true, account: null });
      // Unlinking is the same right as linking.
      const unlink = await http(managerS1)
        .patch(`/people/${person.id}`, { version: person.version, userId: null })
        .expect(403);
      expect(reasonOf(unlink.body)).toBe('outside_scope');
      // The audit names no e-mail.
      const metadata = await sqlA<{ metadata: unknown }>(
        `SELECT metadata FROM audit_events WHERE resource_id = $1`,
        [person.id],
      );
      expect(JSON.stringify(metadata)).not.toContain(alice.email);
    });

    it('an account is linked to one person of its tenant at most', async () => {
      const first = await register(manager, id.S2, { userId: bruno.userId });
      const twice = await http(manager)
        .post('/people', {
          siteId: id.S1,
          employerId: id.C1,
          lastName: 'DÉMO x',
          firstName: 'DÉMO y',
          userId: bruno.userId,
        })
        .expect(409);
      expect(reasonOf(twice.body)).toBe('account_linked');
      // An account of another tenant, or unknown: the same answer.
      const foreign = await http(manager)
        .post('/people', {
          siteId: id.S1,
          employerId: id.C1,
          lastName: 'DÉMO x',
          firstName: 'DÉMO y',
          userId: accountB.userId,
        })
        .expect(404);
      const unknown = await http(manager)
        .post('/people', {
          siteId: id.S1,
          employerId: id.C1,
          lastName: 'DÉMO x',
          firstName: 'DÉMO y',
          userId: uuidv7(),
        })
        .expect(404);
      expect({ ...foreign.body, requestId: undefined }).toEqual({
        ...unknown.body,
        requestId: undefined,
      });
      const unlinked = (
        await http(manager)
          .patch(`/people/${first.id}`, { version: first.version, userId: null })
          .expect(200)
      ).body as PersonBody;
      expect(unlinked).toMatchObject({ hasAccount: false, account: null });
      // The database refuses an account of another tenant (composite key).
      const state = await sqlState(() =>
        sqlA(`UPDATE people SET user_id = $1 WHERE id = $2`, [accountB.userId, first.id]),
      );
      expect(state).toBe('23503');
    });

    it('the link grants no right', async () => {
      const person = await register(manager, id.S1);
      const charlie = await addUser(owner, adminA, 'people-charlie');
      await http(manager)
        .patch(`/people/${person.id}`, { version: person.version, userId: charlie.userId })
        .expect(200);
      const own = await tokenOf(charlie);
      await http(own).get(`/people/${person.id}`).expect(403);
      await http(own).get('/people').expect(403);
    });
  });

  // ------------------------------------------------------------- archiving

  describe('archiving', () => {
    it('archiving and restoring are audited; an archived person is read-only and hidden by default', async () => {
      const person = await register(managerS1, id.S1);
      const archived = (await http(managerS1).post(`/people/${person.id}/archive`).expect(200))
        .body as PersonBody;
      expect(archived.archivedAt).not.toBeNull();
      expect(archived.version).toBe(person.version + 1);
      const refused = await http(managerS1)
        .patch(`/people/${person.id}`, { version: archived.version, firstName: 'DÉMO x' })
        .expect(409);
      expect(reasonOf(refused.body)).toBe('archived');
      const active = (await http(managerS1).get('/people?pageSize=100').expect(200)).body as {
        items: PersonBody[];
      };
      expect(active.items.map((item) => item.id)).not.toContain(person.id);
      const listed = (await http(managerS1).get('/people?status=archived&pageSize=100').expect(200))
        .body as { items: PersonBody[] };
      expect(listed.items.map((item) => item.id)).toContain(person.id);
      // Archiving twice changes nothing.
      await http(managerS1).post(`/people/${person.id}/archive`).expect(200);
      const restored = (await http(managerS1).post(`/people/${person.id}/restore`).expect(200))
        .body as PersonBody;
      expect(restored.archivedAt).toBeNull();
      expect(await auditOf(person.id)).toEqual([
        { action: 'person.created', from_status: null, to_status: null },
        { action: 'person.archived', from_status: 'ACTIVE', to_status: 'ARCHIVED' },
        { action: 'person.restored', from_status: 'ARCHIVED', to_status: 'ACTIVE' },
      ]);
    });

    it('a person is never deleted and keeps their number (database)', async () => {
      const person = await register(managerS1, id.S1);
      expect(await sqlState(() => sqlA(`DELETE FROM people WHERE id = $1`, [person.id]))).toBe(
        '23514',
      );
      expect(
        await sqlState(() =>
          sqlA(`UPDATE people SET number = 'PER-9999' WHERE id = $1`, [person.id]),
        ),
      ).toBe('23514');
    });

    it('nobody is registered on, nor restored into, an archived site', async () => {
      const site = (
        await http(tokenA)
          .post('/sites', { companyId: id.C1, code: 'S4', name: 'DÉMO Site S4', ...SITE })
          .expect(201)
      ).body.id as string;
      const person = await register(manager, site);
      await http(manager).post(`/people/${person.id}/archive`).expect(200);
      await http(tokenA).post(`/sites/${site}/archive`).expect(200);
      const restore = await http(manager).post(`/people/${person.id}/restore`).expect(409);
      expect(reasonOf(restore.body)).toBe('site_archived');
      const create = await http(manager)
        .post('/people', {
          siteId: site,
          employerId: id.C1,
          lastName: 'DÉMO x',
          firstName: 'DÉMO y',
        })
        .expect(409);
      expect(reasonOf(create.body)).toBe('site_archived');
    });
  });

  // ------------------------------------------------------- isolation, permissions

  describe('isolation and permissions', () => {
    let onS1: PersonBody;
    let onS2: PersonBody;

    beforeAll(async () => {
      onS1 = await register(managerS1, id.S1, { lastName: 'DÉMO Isolation S1' });
      onS2 = await register(managerS2, id.S2, { lastName: 'DÉMO Isolation S2' });
    });

    const routes = (person: PersonBody): EndpointCase[] => [
      { method: 'get', url: `${BASE}/${person.id}` },
      {
        method: 'patch',
        url: `${BASE}/${person.id}`,
        body: { version: person.version, firstName: 'DÉMO x' },
      },
      { method: 'post', url: `${BASE}/${person.id}/archive` },
      { method: 'post', url: `${BASE}/${person.id}/restore` },
    ];
    const createBody = () => ({
      siteId: id.S1,
      employerId: id.C1,
      lastName: 'DÉMO x',
      firstName: 'DÉMO y',
    });

    it('CC-2: people routes need people:read or people:manage', async () => {
      const all: EndpointCase[] = [
        { method: 'get', url: BASE },
        { method: 'get', url: `${BASE}/options` },
        { method: 'post', url: BASE, body: createBody() },
        ...routes(onS1),
      ];
      for (const route of all) await expectPermissionRequired(app, route, nobody);
      // Reading allows no change.
      for (const route of [
        { method: 'get' as const, url: `${BASE}/options` },
        { method: 'post' as const, url: BASE, body: createBody() },
        ...routes(onS1).filter((route) => route.method !== 'get'),
      ]) {
        await expectPermissionRequired(app, route, readerS1);
      }
    });

    it('CC-1: a user of another tenant gets the answer of an unknown person', async () => {
      for (const route of routes(onS1)) {
        await expectInvisibleAcrossTenants(
          app,
          route,
          route.url.replace(onS1.id, uuidv7()),
          tokenB,
        );
      }
      await expectListExcludes(app, `${BASE}?status=all&pageSize=100`, tokenB, [onS1.id, onS2.id]);
      await http(tokenB).post('/people', createBody()).expect(404);
      const options = JSON.stringify((await http(tokenB).get('/people/options').expect(200)).body);
      expect(options).not.toContain(id.S1);
      expect(options).not.toContain(id.C1);
    });

    it('scope: a holder of S1 neither sees nor changes a person of S2', async () => {
      for (const route of routes(onS2)) {
        await expectInvisibleOutsideScope(
          app,
          route,
          route.url.replace(onS2.id, uuidv7()),
          managerS1,
        );
      }
      const visible = (
        await http(manager).get(`/people?siteId=${id.S1}&status=all&pageSize=100`).expect(200)
      ).body as { items: PersonBody[] };
      await expectListLimitedToScope(
        app,
        `${BASE}?siteId=${id.S1}&status=all&pageSize=100`,
        readerS1,
        { visibleIds: visible.items.map((item) => item.id), hiddenIds: [onS2.id] },
      );
      await expectListExcludes(app, `${BASE}?status=all&pageSize=100`, readerS1, [onS2.id]);
    });
  });
});
