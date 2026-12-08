import {
  addDays,
  addMonths,
  type Paginated,
  PERMISSIONS,
  type PermissionKey,
  type PpeIssueHistoryEntry,
  type PpeIssueOptions,
  type PpeIssueSummary,
  type PpeIssueView,
  type PpeItemList,
  type PpeItemView,
  todayIn,
} from '@qhse/shared';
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
  expectListLimitedToScope,
  expectPermissionRequired,
} from './support/endpoint-contract.js';
import { asTenant, sqlState } from './support/tenants.js';

/** Always at least one calendar day apart: UTC+14 and UTC-11. */
const EARLY = 'Pacific/Kiritimati';
const LATE = 'Pacific/Pago_Pago';
const { PPE_READ: READ, PPE_MANAGE: MANAGE, PPE_ITEM_MANAGE: MANAGE_ITEMS } = PERMISSIONS;
const API = '/api/v1';

/**
 * PPE (lot P3-11). Tenant A: C1 ── S1 (UTC+14), S2 (UTC-11); tenant B: CB ── SB.
 * P1, P3 work on S1, P2 on S2, PB on SB.
 */
describe('PPE (lot P3-11)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let adminA: Account;
  let tokenA: string;
  let tokenB: string;
  const id = {} as Record<'C1' | 'S1' | 'S2' | 'CB' | 'SB' | 'P1' | 'P2' | 'P3' | 'PB', string>;
  const item = {} as Record<'HELMET' | 'GLOVES' | 'VEST' | 'B', PpeItemView>;
  /** Configures the catalogue, nothing else. */
  let itemManager: string;
  /** Reads and manages the issues of S1. */
  let managerS1: string;
  /** Reads the issues of S1. */
  let readerS1: string;
  /** Holds nothing. */
  let nobody: string;
  /** Reads and manages the issues of S2 only. */
  let managerS2: string;

  const server = () => request(app.getHttpServer());
  const http = (token: string) => {
    const auth = { Authorization: `Bearer ${token}` };
    return {
      get: (url: string) => server().get(`${API}${url}`).set(auth),
      post: (url: string, body: object = {}) => server().post(`${API}${url}`).set(auth).send(body),
      patch: (url: string, body: object) => server().patch(`${API}${url}`).set(auth).send(body),
    };
  };
  const reasonOf = (body: unknown) => (body as { details?: { reason?: string } }).details?.reason;
  const today = (timeZone: string) => todayIn(timeZone, new Date());

  async function tokenOf(account: Account): Promise<string> {
    app.get(RateLimiter).reset();
    return (await openSession(app, account)).accessToken;
  }
  let counter = 0;
  async function accountWith(
    permissions: readonly PermissionKey[],
    scope?: { type: 'company' | 'site'; id: string },
  ): Promise<Account> {
    counter += 1;
    return addUser(owner, adminA, `ppe-user${String(counter)}`, { permissions, scope });
  }
  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, adminA.tenantId, async () => (await owner.query<T>(sql, values)).rows);

  async function issued(
    token: string,
    body: Partial<{ personId: string; itemId: string; size: string | null; issuedOn: string }> = {},
  ): Promise<PpeIssueView> {
    return (
      await http(token)
        .post('/ppe-issues', {
          personId: id.P1,
          itemId: item.HELMET.id,
          size: 'M',
          issuedOn: '2025-03-10',
          ...body,
        })
        .expect(201)
    ).body as PpeIssueView;
  }
  const transition = (token: string, issue: PpeIssueView, body: object) =>
    http(token).post(`/ppe-issues/${issue.id}/transitions`, { version: issue.version, ...body });

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'ppe-alpha', { administrator: true });
    const adminB = await seedAccount(owner, 'ppe-bravo', { administrator: true });
    app = await createTestApp();
    tokenA = await tokenOf(adminA);
    tokenB = await tokenOf(adminB);
    const company = async (token: string, code: string) =>
      (
        await http(token)
          .post('/companies', { code, name: `DÉMO Entreprise ${code}` })
          .expect(201)
      ).body.id as string;
    const site = async (token: string, companyId: string, code: string, timeZone: string) =>
      (
        await http(token)
          .post('/sites', {
            companyId,
            code,
            name: `DÉMO Site ${code}`,
            countryCode: 'CG',
            timeZone,
            currencyCode: 'XAF',
          })
          .expect(201)
      ).body.id as string;
    const person = async (token: string, siteId: string, employerId: string, name: string) =>
      (
        await http(token)
          .post('/people', { siteId, employerId, lastName: `DÉMO ${name}`, firstName: 'DÉMO' })
          .expect(201)
      ).body.id as string;
    const newItem = async (token: string, code: string, lifespanMonths: number | null) =>
      (
        await http(token)
          .post('/ppe-items', {
            code,
            labels: { fr: `DÉMO ${code}`, en: `DEMO ${code}` },
            lifespanMonths,
          })
          .expect(201)
      ).body as PpeItemView;

    id.C1 = await company(tokenA, 'C1');
    id.S1 = await site(tokenA, id.C1, 'S1', EARLY);
    id.S2 = await site(tokenA, id.C1, 'S2', LATE);
    id.CB = await company(tokenB, 'CB');
    id.SB = await site(tokenB, id.CB, 'SB', 'Africa/Brazzaville');
    id.P1 = await person(tokenA, id.S1, id.C1, 'Un');
    id.P2 = await person(tokenA, id.S2, id.C1, 'Deux');
    id.P3 = await person(tokenA, id.S1, id.C1, 'Trois');
    id.PB = await person(tokenB, id.SB, id.CB, 'Bravo');
    item.HELMET = await newItem(tokenA, 'HELMET', 36);
    item.GLOVES = await newItem(tokenA, 'GLOVES', null);
    item.VEST = await newItem(tokenA, 'VEST', 12);
    item.B = await newItem(tokenB, 'HELMET', 36);

    const s1 = { type: 'site', id: id.S1 } as const;
    const s2 = { type: 'site', id: id.S2 } as const;
    itemManager = await tokenOf(await accountWith([MANAGE_ITEMS]));
    managerS1 = await tokenOf(await accountWith([READ, MANAGE], s1));
    readerS1 = await tokenOf(await accountWith([READ], s1));
    nobody = await tokenOf(await accountWith([]));
    managerS2 = await tokenOf(await accountWith([READ, MANAGE], s2));
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  // ---------------------------------------------------------- access contract

  /** One of each route about one record, on records of tenant A. */
  async function routesOnA(): Promise<EndpointCase[]> {
    const issue = await issued(managerS1);
    const i = `${API}/ppe-issues/${issue.id}`;
    return [
      {
        method: 'patch',
        url: `${API}/ppe-items/${item.GLOVES.id}`,
        body: { version: 1, labels: { fr: 'DÉMO x', en: 'DEMO x' } },
      },
      { method: 'post', url: `${API}/ppe-items/${item.GLOVES.id}/archive` },
      { method: 'post', url: `${API}/ppe-items/${item.GLOVES.id}/restore` },
      { method: 'get', url: i },
      { method: 'get', url: `${i}/history` },
      {
        method: 'post',
        url: `${i}/transitions`,
        body: { action: 'return', version: issue.version, on: '2025-03-11' },
      },
    ];
  }

  /** The same route with every identifier replaced by a random one. */
  const unknown = (url: string) =>
    url.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, () => uuidv7());

  it('CC-2: PPE routes need PPE or catalogue permissions', async () => {
    const routes = await routesOnA();
    const lists: EndpointCase[] = [
      { method: 'get', url: `${API}/ppe-issues` },
      { method: 'get', url: `${API}/ppe-issues/options` },
      {
        method: 'post',
        url: `${API}/ppe-issues`,
        body: { personId: id.P1, itemId: item.HELMET.id, size: null, issuedOn: '2025-03-10' },
      },
      {
        method: 'post',
        url: `${API}/ppe-items`,
        body: { code: 'X_CODE', labels: { fr: 'x', en: 'x' }, lifespanMonths: null },
      },
    ];
    for (const route of [...routes, ...lists]) await expectPermissionRequired(app, route, nobody);
    // The catalogue is open to any session, filtered: empty for whoever holds nothing.
    await server().get(`${API}/ppe-items`).expect(401);
    expect((await http(nobody).get('/ppe-items').expect(200)).body).toEqual({
      items: [],
      canManage: false,
    });
    const read = (await http(readerS1).get('/ppe-items').expect(200)).body as PpeItemList;
    expect(read.canManage).toBe(false);
    expect(read.items.map((entry) => entry.code)).toEqual(['GLOVES', 'HELMET', 'VEST']);
    // The catalogue is configured on the whole tenant only.
    await http(managerS1)
      .post('/ppe-items', { code: 'SCOPED', labels: { fr: 'DÉMO x' }, lifespanMonths: null })
      .expect(403);
    // A catalogue manager configures it and sees no issue.
    expect(
      ((await http(itemManager).get('/ppe-items').expect(200)).body as PpeItemList).canManage,
    ).toBe(true);
    await http(itemManager).get('/ppe-issues').expect(403);
    // A reader issues nothing and records nothing.
    const issue = await issued(managerS1);
    await http(readerS1).get('/ppe-issues/options').expect(403);
    await http(readerS1)
      .post('/ppe-issues', {
        personId: id.P1,
        itemId: item.HELMET.id,
        size: null,
        issuedOn: '2025-03-10',
      })
      .expect(403);
    expect(
      reasonOf(
        (await transition(readerS1, issue, { action: 'return', on: '2025-03-11' }).expect(403))
          .body,
      ),
    ).toBe('transition_forbidden');
    // Seen on S1 but managed on S2 only: outside the scope of the role.
    const mixed = await accountWith([READ], { type: 'site', id: id.S1 });
    await grantPermissions(owner, mixed, [MANAGE], { type: 'site', id: id.S2 });
    const refused = await http(await tokenOf(mixed))
      .post('/ppe-issues', {
        personId: id.P1,
        itemId: item.HELMET.id,
        size: null,
        issuedOn: '2025-03-10',
      })
      .expect(403);
    expect(reasonOf(refused.body)).toBe('outside_scope');
  });

  it('CC-1: a user of another tenant gets the answer of an unknown issue or article', async () => {
    const routes = await routesOnA();
    for (const route of routes) {
      await expectInvisibleAcrossTenants(app, route, unknown(route.url), tokenB);
    }
    const listed = (await http(tokenB).get('/ppe-items?status=all').expect(200))
      .body as PpeItemList;
    expect(listed.items.map((entry) => entry.id)).toEqual([item.B.id]);
    const issues = (await http(tokenB).get('/ppe-issues').expect(200))
      .body as Paginated<PpeIssueSummary>;
    expect(issues).toMatchObject({ items: [], total: 0 });
    // Tenant A's people and articles are unknown in tenant B, and the other way round.
    await http(tokenB)
      .post('/ppe-issues', {
        personId: id.P1,
        itemId: item.B.id,
        size: null,
        issuedOn: '2025-03-10',
      })
      .expect(404);
    await http(managerS1)
      .post('/ppe-issues', {
        personId: id.P1,
        itemId: item.B.id,
        size: null,
        issuedOn: '2025-03-10',
      })
      .expect(404);
    await http(managerS1)
      .post('/ppe-issues', {
        personId: id.PB,
        itemId: item.HELMET.id,
        size: null,
        issuedOn: '2025-03-10',
      })
      .expect(404);
  });

  it('scope: a holder of S1 neither sees nor changes the issues of S2', async () => {
    const onS2 = await issued(managerS2, { personId: id.P2 });
    const i = `${API}/ppe-issues/${onS2.id}`;
    const routes: EndpointCase[] = [
      { method: 'get', url: i },
      { method: 'get', url: `${i}/history` },
      {
        method: 'post',
        url: `${i}/transitions`,
        body: { action: 'declare_lost', version: onS2.version, on: '2025-03-11', reason: 'x' },
      },
    ];
    for (const route of routes) {
      await expectInvisibleOutsideScope(app, route, unknown(route.url), managerS1);
    }
    const onS1 = await issued(managerS1);
    await expectListLimitedToScope(app, `${API}/ppe-issues?pageSize=100`, managerS2, {
      visibleIds: [onS2.id],
      hiddenIds: [onS1.id],
    });
    // Issuing to a person of S2: unknown.
    await http(managerS1)
      .post('/ppe-issues', {
        personId: id.P2,
        itemId: item.HELMET.id,
        size: null,
        issuedOn: '2025-03-10',
      })
      .expect(404);
    const options = (await http(managerS1).get('/ppe-issues/options').expect(200))
      .body as PpeIssueOptions;
    expect(options).toMatchObject({ items: [], people: [], today: null });
    expect(options.sites.map((entry) => entry.id)).toEqual([id.S1]);
    await http(managerS1).get(`/ppe-issues/options?siteId=${id.S2}`).expect(404);
    const onSite = (await http(managerS1).get(`/ppe-issues/options?siteId=${id.S1}`).expect(200))
      .body as PpeIssueOptions;
    expect(onSite.people.map((entry) => entry.id).sort()).toEqual([id.P1, id.P3].sort());
    expect(onSite.items.map((entry) => entry.code)).toEqual(['GLOVES', 'HELMET', 'VEST']);
    expect(onSite.today).toBe(today(EARLY));
  });

  // -------------------------------------------------------------- catalogue

  it('an article code is unique and immutable; an archived article is not issued', async () => {
    const body = {
      code: 'EAR_PLUGS',
      labels: { fr: 'DÉMO Bouchons', en: 'DEMO Ear plugs' },
      lifespanMonths: 6,
    };
    const created = (await http(itemManager).post('/ppe-items', body).expect(201))
      .body as PpeItemView;
    expect(created).toMatchObject({ code: 'EAR_PLUGS', lifespanMonths: 6, version: 1 });
    expect(reasonOf((await http(itemManager).post('/ppe-items', body).expect(409)).body)).toBe(
      'item_code_taken',
    );
    const updated = (
      await http(itemManager)
        .patch(`/ppe-items/${created.id}`, { version: 1, lifespanMonths: null })
        .expect(200)
    ).body as PpeItemView;
    expect(updated).toMatchObject({ lifespanMonths: null, version: 2 });
    expect(
      reasonOf(
        (
          await http(itemManager)
            .patch(`/ppe-items/${created.id}`, { version: 1, lifespanMonths: 3 })
            .expect(409)
        ).body,
      ),
    ).toBe('stale_version');
    // The code never changes, and an article is never deleted (trigger).
    expect(
      await sqlState(() => sqlA(`UPDATE ppe_items SET code = 'OTHER' WHERE id = $1`, [created.id])),
    ).toBe('23514');
    expect(await sqlState(() => sqlA(`DELETE FROM ppe_items WHERE id = $1`, [created.id]))).toBe(
      '23514',
    );
    await http(itemManager).post(`/ppe-items/${created.id}/archive`).expect(200);
    expect(
      reasonOf(
        (
          await http(managerS1)
            .post('/ppe-issues', {
              personId: id.P1,
              itemId: created.id,
              size: null,
              issuedOn: '2025-03-10',
            })
            .expect(409)
        ).body,
      ),
    ).toBe('item_archived');
    const active = (await http(readerS1).get('/ppe-items').expect(200)).body as PpeItemList;
    expect(active.items.map((entry) => entry.id)).not.toContain(created.id);
    const restored = (await http(itemManager).post(`/ppe-items/${created.id}/restore`).expect(200))
      .body as PpeItemView;
    expect(restored.archivedAt).toBeNull();
    const actions = await sqlA<{ action: string; to_status: string | null }>(
      `SELECT action, to_status FROM audit_events WHERE resource_id = $1 ORDER BY occurred_at, id`,
      [created.id],
    );
    expect(actions.map((row) => row.action)).toEqual([
      'ppe_item.created',
      'ppe_item.updated',
      'ppe_item.archived',
      'ppe_item.restored',
    ]);
  });

  // ------------------------------------------------------------------ issues

  it('issues an article with its renewal date, numbered, on the person site calendar', async () => {
    const issue = await issued(managerS1, { issuedOn: '2022-01-31', size: ' L ' });
    expect(issue).toMatchObject({
      number: expect.stringMatching(/^EPI-\d{5}$/),
      person: { id: id.P1 },
      item: { id: item.HELMET.id, code: 'HELMET' },
      site: { id: id.S1, timeZone: EARLY },
      size: 'L',
      issuedOn: '2022-01-31',
      dueOn: addMonths('2022-01-31', 36),
      status: 'ISSUED',
      renewal: 'DUE',
      availableActions: ['return', 'declare_lost'],
    });
    const gloves = await issued(managerS1, { itemId: item.GLOVES.id, size: null });
    expect(gloves).toMatchObject({ dueOn: null, renewal: 'NOT_RENEWED' });
    // A reader sees it, and can do nothing with it.
    const seen = (await http(readerS1).get(`/ppe-issues/${issue.id}`).expect(200))
      .body as PpeIssueView;
    expect(seen.availableActions).toEqual([]);
    // Not in the future of the site: S1 (UTC+14) is always a day ahead of S2 (UTC-11).
    expect(
      reasonOf(
        (
          await http(managerS1)
            .post('/ppe-issues', {
              personId: id.P1,
              itemId: item.HELMET.id,
              size: null,
              issuedOn: addDays(today(EARLY), 1),
            })
            .expect(400)
        ).body,
      ),
    ).toBe('date_in_future');
    await issued(managerS1, { issuedOn: today(EARLY) });
    expect(
      reasonOf(
        (
          await http(managerS2)
            .post('/ppe-issues', {
              personId: id.P2,
              itemId: item.HELMET.id,
              size: null,
              issuedOn: today(EARLY),
            })
            .expect(400)
        ).body,
      ),
    ).toBe('date_in_future');
    // A retried issue gives the same record; another body with the same id is refused.
    const clientId = uuidv7();
    const body = {
      id: clientId,
      personId: id.P3,
      itemId: item.VEST.id,
      size: null,
      issuedOn: '2025-05-02',
    };
    const first = (await http(managerS1).post('/ppe-issues', body).expect(201))
      .body as PpeIssueView;
    const again = (await http(managerS1).post('/ppe-issues', body).expect(201))
      .body as PpeIssueView;
    expect(again.number).toBe(first.number);
    expect(
      reasonOf(
        (
          await http(managerS1)
            .post('/ppe-issues', { ...body, itemId: item.HELMET.id })
            .expect(409)
        ).body,
      ),
    ).toBe('id_taken');
    // Not to an archived person.
    const archivedPerson = (
      await http(tokenA)
        .post('/people', {
          siteId: id.S1,
          employerId: id.C1,
          lastName: 'DÉMO Archivé',
          firstName: 'DÉMO',
        })
        .expect(201)
    ).body as { id: string; version: number };
    await http(tokenA).post(`/people/${archivedPerson.id}/archive`).expect(200);
    expect(
      reasonOf(
        (
          await http(managerS1)
            .post('/ppe-issues', {
              personId: archivedPerson.id,
              itemId: item.HELMET.id,
              size: null,
              issuedOn: '2025-03-10',
            })
            .expect(409)
        ).body,
      ),
    ).toBe('person_archived');
  });

  it('records a return or a loss once, with its day; nothing changes afterwards', async () => {
    const returned = await issued(managerS1, { issuedOn: '2025-03-10' });
    expect(
      reasonOf(
        (await transition(managerS1, returned, { action: 'return', on: '2025-03-09' }).expect(400))
          .body,
      ),
    ).toBe('date_before_issue');
    expect(
      reasonOf(
        (
          await transition(managerS1, returned, {
            action: 'return',
            on: addDays(today(EARLY), 1),
          }).expect(400)
        ).body,
      ),
    ).toBe('date_in_future');
    const back = (
      await transition(managerS1, returned, { action: 'return', on: '2025-06-01' }).expect(200)
    ).body as PpeIssueView;
    expect(back).toMatchObject({
      status: 'RETURNED',
      returnedOn: '2025-06-01',
      renewal: null,
      availableActions: [],
      closedBy: { email: expect.any(String) },
    });
    expect(
      reasonOf(
        (
          await transition(managerS1, back, {
            action: 'declare_lost',
            on: '2025-06-02',
            reason: 'x',
          }).expect(409)
        ).body,
      ),
    ).toBe('transition_not_allowed');

    const lost = await issued(managerS1, { itemId: item.VEST.id, issuedOn: '2025-03-10' });
    expect(
      reasonOf(
        (
          await transition(managerS1, lost, { action: 'declare_lost', on: '2025-04-01' }).expect(
            400,
          )
        ).body,
      ),
    ).toBe('reason_required');
    const gone = (
      await transition(managerS1, lost, {
        action: 'declare_lost',
        on: '2025-04-01',
        reason: 'DÉMO Perdu en mer',
      }).expect(200)
    ).body as PpeIssueView;
    expect(gone).toMatchObject({
      status: 'LOST',
      lostOn: '2025-04-01',
      lossReason: 'DÉMO Perdu en mer',
    });
    const history = (await http(readerS1).get(`/ppe-issues/${lost.id}/history`).expect(200))
      .body as PpeIssueHistoryEntry[];
    expect(history.map((entry) => entry.action)).toEqual(['ppe_issue.created', 'ppe_issue.lost']);
    expect(history.at(-1)).toMatchObject({
      fromStatus: 'ISSUED',
      toStatus: 'LOST',
      reason: 'DÉMO Perdu en mer',
    });
    // Never deleted, never changed in the database either.
    expect(await sqlState(() => sqlA(`DELETE FROM ppe_issues WHERE id = $1`, [lost.id]))).toBe(
      '23514',
    );
    expect(
      await sqlState(() => sqlA(`UPDATE ppe_issues SET size = 'XL' WHERE id = $1`, [lost.id])),
    ).toBe('23514');
    const held = await issued(managerS1, { issuedOn: '2025-03-10' });
    expect(
      await sqlState(() =>
        sqlA(`UPDATE ppe_issues SET issued_on = '2025-03-01' WHERE id = $1`, [held.id]),
      ),
    ).toBe('23514');
    expect(
      await sqlState(() =>
        sqlA(
          `UPDATE ppe_issues SET status = 'LOST', lost_on = '2025-04-01', closed_at = now(),
                closed_by = created_by WHERE id = $1`,
          [held.id],
        ),
      ),
    ).toBe('23514');
    // An issue is made on the site of the person (trigger).
    expect(
      await sqlState(() =>
        sqlA(
          `INSERT INTO ppe_issues (id, tenant_id, number, person_id, item_id, site_id, issued_on, created_by)
           SELECT $1, tenant_id, 'EPI-X', $2, item_id, $3, issued_on, created_by FROM ppe_issues WHERE id = $4`,
          [uuidv7(), id.P1, id.S2, held.id],
        ),
      ),
    ).toBe('23514');
  });

  it('lists the renewals due on the calendar of each site', async () => {
    // An issue made such that its renewal is today on S1, a day ahead of S2.
    const dueToday = today(EARLY);
    let issuedOn = addDays(dueToday, -370);
    while (addMonths(issuedOn, 12) !== dueToday) issuedOn = addDays(issuedOn, 1);
    const onS1 = await issued(managerS1, { itemId: item.VEST.id, issuedOn });
    const onS2 = await issued(managerS2, { personId: id.P2, itemId: item.VEST.id, issuedOn });
    expect(onS1).toMatchObject({ dueOn: dueToday, renewal: 'DUE' });
    expect(onS2).toMatchObject({ dueOn: dueToday, renewal: 'DUE_SOON' });
    const recent = await issued(managerS1, { itemId: item.VEST.id, issuedOn: today(EARLY) });
    const returned = await issued(managerS1, { itemId: item.VEST.id, issuedOn });
    await transition(managerS1, returned, { action: 'return', on: today(EARLY) }).expect(200);

    const admin = http(tokenA);
    const ids = async (query: string) =>
      (
        (await admin.get(`/ppe-issues?pageSize=100&${query}`).expect(200))
          .body as Paginated<PpeIssueSummary>
      ).items.map((entry) => entry.id);
    const due = await ids('renewal=due');
    expect(due).toContain(onS1.id);
    expect(due).not.toContain(onS2.id);
    expect(due).not.toContain(returned.id);
    expect(due).not.toContain(recent.id);
    const soon = await ids('renewal=soon');
    expect(soon).toEqual(expect.arrayContaining([onS1.id, onS2.id]));
    expect(soon).not.toContain(recent.id);
    expect(await ids(`renewal=due&siteId=${id.S2}`)).toEqual([]);
    expect(await ids(`personId=${id.P2}&status=ISSUED`)).toContain(onS2.id);
  });
});
