import {
  type Paginated,
  PERMISSIONS,
  type PermissionKey,
  todayIn,
  type WasteLotFormOptions,
  type WasteLotHistoryEntry,
  type WasteLotSummary,
  type WasteLotView,
  type WasteStock,
  type WasteTypeList,
  type WasteTypeView,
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

const { WASTE_READ: READ, WASTE_MANAGE: MANAGE, WASTE_TYPE_MANAGE: MANAGE_TYPES } = PERMISSIONS;
const API = '/api/v1';
const ZONE = 'Africa/Brazzaville';
const labels = (code: string) => ({ fr: `DÉMO ${code}`, en: `DEMO ${code}` });
const route = (code: string) => ({ code, labels: labels(code) });

/**
 * Waste types and register of produced lots (lot P4-05). Every type, route and quantity
 * here is invented (D-18): no regulatory nomenclature. Tenant A: C1 ── S1, S2;
 * tenant B: CB ── SB.
 */
describe('Waste (lot P4-05)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let adminA: Account;
  let tokenA: string;
  let tokenB: string;
  const id = {} as Record<'C1' | 'S1' | 'S2' | 'CB' | 'SB', string>;
  const type = {} as Record<'RAGS' | 'OIL' | 'B', WasteTypeView>;
  /** Configures the types, nothing else. */
  let typeManager: string;
  /** Reads and manages the waste of S1. */
  let managerS1: string;
  /** Reads the waste of S1. */
  let readerS1: string;
  /** Holds nothing. */
  let nobody: string;
  /** Reads and manages the waste of S2 only. */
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
  const today = () => todayIn(ZONE, new Date());
  const dayAfter = (day: string) => {
    const date = new Date(`${day}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + 1);
    return date.toISOString().slice(0, 10);
  };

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
    return addUser(owner, adminA, `waste-user${String(counter)}`, { permissions, scope });
  }
  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, adminA.tenantId, async () => (await owner.query<T>(sql, values)).rows);

  async function recorded(
    token: string,
    body: Partial<{
      id: string;
      siteId: string;
      typeId: string;
      quantity: string;
      producedOn: string;
    }> = {},
  ): Promise<WasteLotView> {
    return (
      await http(token)
        .post('/waste-lots', {
          siteId: id.S1,
          typeId: type.RAGS.id,
          quantity: '12.5',
          producedOn: today(),
          storageLocation: 'DÉMO Aire de stockage 1',
          ...body,
        })
        .expect(201)
    ).body as WasteLotView;
  }
  const cancel = (token: string, lot: WasteLotView, reason?: string) =>
    http(token).post(`/waste-lots/${lot.id}/transitions`, {
      action: 'cancel',
      version: lot.version,
      ...(reason === undefined ? {} : { reason }),
    });

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'waste-alpha', { administrator: true });
    const adminB = await seedAccount(owner, 'waste-bravo', { administrator: true });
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
          .post('/sites', {
            companyId,
            code,
            name: `DÉMO Site ${code}`,
            countryCode: 'CG',
            timeZone: ZONE,
            currencyCode: 'XAF',
          })
          .expect(201)
      ).body.id as string;
    const newType = async (token: string, code: string, unit: string, hazardous: boolean) =>
      (
        await http(token)
          .post('/waste-types', {
            code,
            labels: labels(code),
            hazardous,
            unit,
            routes: [route('DEMO_ROUTE_A'), route('DEMO_ROUTE_B')],
          })
          .expect(201)
      ).body as WasteTypeView;

    id.C1 = await company(tokenA, 'C1');
    id.S1 = await site(tokenA, id.C1, 'S1');
    id.S2 = await site(tokenA, id.C1, 'S2');
    id.CB = await company(tokenB, 'CB');
    id.SB = await site(tokenB, id.CB, 'SB');
    type.RAGS = await newType(tokenA, 'DEMO_RAGS', 'KG', true);
    type.OIL = await newType(tokenA, 'DEMO_OIL', 'L', true);
    type.B = await newType(tokenB, 'DEMO_RAGS', 'KG', true);

    const s1 = { type: 'site', id: id.S1 } as const;
    typeManager = await tokenOf(await accountWith([MANAGE_TYPES]));
    managerS1 = await tokenOf(await accountWith([READ, MANAGE], s1));
    readerS1 = await tokenOf(await accountWith([READ], s1));
    nobody = await tokenOf(await accountWith([]));
    managerS2 = await tokenOf(await accountWith([READ, MANAGE], { type: 'site', id: id.S2 }));
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  // ---------------------------------------------------------- access contract

  /** One of each route about one record, on records of tenant A. */
  async function routesOnA(): Promise<EndpointCase[]> {
    const lot = await recorded(managerS1);
    const l = `${API}/waste-lots/${lot.id}`;
    return [
      {
        method: 'patch',
        url: `${API}/waste-types/${type.OIL.id}`,
        body: { version: 1, labels: labels('x') },
      },
      { method: 'post', url: `${API}/waste-types/${type.OIL.id}/archive` },
      { method: 'post', url: `${API}/waste-types/${type.OIL.id}/restore` },
      { method: 'get', url: l },
      { method: 'get', url: `${l}/history` },
      {
        method: 'patch',
        url: l,
        body: { version: lot.version, reason: 'DÉMO Pesée', quantity: '13' },
      },
      {
        method: 'post',
        url: `${l}/transitions`,
        body: { action: 'cancel', version: lot.version, reason: 'DÉMO Doublon' },
      },
    ];
  }

  /** The same route with every identifier replaced by a random one. */
  const unknown = (url: string) =>
    url.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, () => uuidv7());

  it('CC-2: waste routes need waste or waste type permissions', async () => {
    const routes = await routesOnA();
    const lists: EndpointCase[] = [
      { method: 'get', url: `${API}/waste-lots` },
      { method: 'get', url: `${API}/waste-lots/options` },
      { method: 'get', url: `${API}/waste-lots/stock` },
      {
        method: 'post',
        url: `${API}/waste-lots`,
        body: {
          siteId: id.S1,
          typeId: type.RAGS.id,
          quantity: '1',
          producedOn: today(),
          storageLocation: 'x',
        },
      },
      {
        method: 'post',
        url: `${API}/waste-types`,
        body: {
          code: 'X_CODE',
          labels: labels('x'),
          hazardous: false,
          unit: 'KG',
          routes: [route('X_ROUTE')],
        },
      },
    ];
    for (const entry of [...routes, ...lists]) await expectPermissionRequired(app, entry, nobody);
    // The types are open to any session, filtered: empty for whoever holds nothing.
    await server().get(`${API}/waste-types`).expect(401);
    expect((await http(nobody).get('/waste-types').expect(200)).body).toEqual({
      items: [],
      canManage: false,
    });
    const read = (await http(readerS1).get('/waste-types').expect(200)).body as WasteTypeList;
    expect(read.canManage).toBe(false);
    expect(read.items.map((entry) => entry.code)).toEqual(['DEMO_OIL', 'DEMO_RAGS']);
    // Types are configured on the whole tenant only.
    await http(managerS1)
      .post('/waste-types', {
        code: 'SCOPED',
        labels: labels('x'),
        hazardous: false,
        unit: 'KG',
        routes: [route('X_ROUTE')],
      })
      .expect(403);
    // A type manager configures them and sees no lot.
    expect(
      ((await http(typeManager).get('/waste-types').expect(200)).body as WasteTypeList).canManage,
    ).toBe(true);
    await http(typeManager).get('/waste-lots').expect(403);
    // A reader records nothing and changes nothing.
    const lot = await recorded(managerS1);
    await http(readerS1).get('/waste-lots/options').expect(403);
    await http(readerS1)
      .patch(`/waste-lots/${lot.id}`, { version: lot.version, reason: 'x', quantity: '2' })
      .expect(403);
    const viewed = (await http(readerS1).get(`/waste-lots/${lot.id}`).expect(200))
      .body as WasteLotView;
    expect(viewed).toMatchObject({ canManage: false, availableActions: [] });
    expect(reasonOf((await cancel(readerS1, lot, 'DÉMO x').expect(403)).body)).toBe(
      'transition_forbidden',
    );
    // Seen on S1 but managed on S2 only: outside the scope of the role.
    const mixed = await accountWith([READ], { type: 'site', id: id.S1 });
    await grantPermissions(owner, mixed, [MANAGE], { type: 'site', id: id.S2 });
    const refused = await http(await tokenOf(mixed))
      .patch(`/waste-lots/${lot.id}`, { version: lot.version, reason: 'x', quantity: '2' })
      .expect(403);
    expect(reasonOf(refused.body)).toBe('outside_scope');
  });

  it('CC-1: a user of another tenant gets the answer of an unknown lot or type', async () => {
    const routes = await routesOnA();
    for (const entry of routes) {
      await expectInvisibleAcrossTenants(app, entry, unknown(entry.url), tokenB);
    }
    const listed = (await http(tokenB).get('/waste-types?status=all').expect(200))
      .body as WasteTypeList;
    expect(listed.items.map((entry) => entry.id)).toEqual([type.B.id]);
    expect((await http(tokenB).get('/waste-lots').expect(200)).body).toMatchObject({
      items: [],
      total: 0,
    });
    expect((await http(tokenB).get('/waste-lots/stock').expect(200)).body).toEqual({ items: [] });
    // Sites and types of tenant A are unknown in tenant B, and the other way round.
    const body = { quantity: '1', producedOn: today(), storageLocation: 'DÉMO x' };
    await http(tokenB)
      .post('/waste-lots', { ...body, siteId: id.S1, typeId: type.B.id })
      .expect(404);
    await http(managerS1)
      .post('/waste-lots', { ...body, siteId: id.S1, typeId: type.B.id })
      .expect(404);
    await http(tokenA)
      .post('/waste-lots', { ...body, siteId: id.SB, typeId: type.RAGS.id })
      .expect(404);
  });

  it('scope: a holder of S1 neither sees, changes nor counts the waste of S2', async () => {
    const onS2 = await recorded(managerS2, { siteId: id.S2, quantity: '4' });
    const l = `${API}/waste-lots/${onS2.id}`;
    const routes: EndpointCase[] = [
      { method: 'get', url: l },
      { method: 'get', url: `${l}/history` },
      { method: 'patch', url: l, body: { version: onS2.version, reason: 'x', quantity: '2' } },
      {
        method: 'post',
        url: `${l}/transitions`,
        body: { action: 'cancel', version: onS2.version, reason: 'DÉMO x' },
      },
    ];
    for (const entry of routes) {
      await expectInvisibleOutsideScope(app, entry, unknown(entry.url), managerS1);
    }
    const onS1 = await recorded(managerS1);
    await expectListLimitedToScope(app, `${API}/waste-lots?pageSize=100`, managerS2, {
      visibleIds: [onS2.id],
      hiddenIds: [onS1.id],
    });
    await http(managerS1)
      .post('/waste-lots', {
        siteId: id.S2,
        typeId: type.RAGS.id,
        quantity: '1',
        producedOn: today(),
        storageLocation: 'DÉMO x',
      })
      .expect(404);
    const options = (await http(managerS1).get('/waste-lots/options').expect(200))
      .body as WasteLotFormOptions;
    expect(options.sites.map((entry) => entry.id)).toEqual([id.S1]);
    expect(options.types.map((entry) => entry.code)).toEqual(['DEMO_OIL', 'DEMO_RAGS']);
    const stock = (await http(managerS2).get('/waste-lots/stock').expect(200)).body as WasteStock;
    expect(stock.items.map((line) => line.site.id)).toEqual([id.S2]);
    // Asking for S2 by name changes nothing for a holder of S1.
    expect(
      (
        (await http(managerS1).get(`/waste-lots/stock?siteId=${id.S2}`).expect(200))
          .body as WasteStock
      ).items,
    ).toEqual([]);
  });

  // ------------------------------------------------------------------- types

  it('a type code is unique; code, unit and hazard never change; routes are edited; an archived type takes no lot', async () => {
    const body = {
      code: 'demo_sludge',
      labels: labels('DEMO_SLUDGE'),
      hazardous: false,
      unit: 'M3',
      routes: [route('DEMO_ROUTE_A')],
    };
    const created = (await http(typeManager).post('/waste-types', body).expect(201))
      .body as WasteTypeView;
    expect(created).toMatchObject({
      code: 'DEMO_SLUDGE',
      unit: 'M3',
      hazardous: false,
      version: 1,
    });
    expect(reasonOf((await http(typeManager).post('/waste-types', body).expect(409)).body)).toBe(
      'type_code_taken',
    );
    // No type without a route, nor with twice the same one.
    await http(typeManager)
      .post('/waste-types', { ...body, code: 'DEMO_X', routes: [] })
      .expect(400);
    const updated = (
      await http(typeManager)
        .patch(`/waste-types/${created.id}`, {
          version: 1,
          routes: [route('DEMO_ROUTE_A'), route('DEMO_ROUTE_C')],
        })
        .expect(200)
    ).body as WasteTypeView;
    expect(updated.version).toBe(2);
    expect(updated.routes.map((entry) => entry.code)).toEqual(['DEMO_ROUTE_A', 'DEMO_ROUTE_C']);
    // Unit and hazard are not part of a change.
    await http(typeManager)
      .patch(`/waste-types/${created.id}`, { version: 2, unit: 'KG' })
      .expect(400);
    expect(
      reasonOf(
        (
          await http(typeManager)
            .patch(`/waste-types/${created.id}`, { version: 1, labels: labels('x') })
            .expect(409)
        ).body,
      ),
    ).toBe('stale_version');
    for (const sql of [
      `UPDATE waste_types SET code = 'OTHER' WHERE id = $1`,
      `UPDATE waste_types SET unit = 'KG' WHERE id = $1`,
      `UPDATE waste_types SET hazardous = true WHERE id = $1`,
      `UPDATE waste_types SET routes = '[]'::jsonb WHERE id = $1`,
      `DELETE FROM waste_types WHERE id = $1`,
    ]) {
      expect(await sqlState(() => sqlA(sql, [created.id]))).toBe('23514');
    }
    await http(typeManager).post(`/waste-types/${created.id}/archive`).expect(200);
    expect(
      reasonOf(
        (
          await http(managerS1)
            .post('/waste-lots', {
              siteId: id.S1,
              typeId: created.id,
              quantity: '1',
              producedOn: today(),
              storageLocation: 'DÉMO x',
            })
            .expect(409)
        ).body,
      ),
    ).toBe('type_archived');
    const options = (await http(managerS1).get('/waste-lots/options').expect(200))
      .body as WasteLotFormOptions;
    expect(options.types.map((entry) => entry.code)).not.toContain('DEMO_SLUDGE');
    expect(
      (
        (await http(typeManager).get('/waste-types?status=archived').expect(200))
          .body as WasteTypeList
      ).items.map((entry) => entry.code),
    ).toEqual(['DEMO_SLUDGE']);
    const restored = (
      await http(typeManager).post(`/waste-types/${created.id}/restore`).expect(200)
    ).body as WasteTypeView;
    expect(restored.archivedAt).toBeNull();
  });

  // -------------------------------------------------------------------- lots

  it('a lot gets a server number, a positive quantity and a day that is never in the future', async () => {
    const lot = await recorded(managerS1, { quantity: '0.250' });
    expect(lot).toMatchObject({
      number: expect.stringMatching(/^DEC-\d{4}$/) as unknown as string,
      status: 'IN_STOCK',
      quantity: '0.25',
      producedOn: today(),
      type: { code: 'DEMO_RAGS', unit: 'KG', hazardous: true },
      canManage: true,
      availableActions: ['cancel'],
    });
    const body = {
      siteId: id.S1,
      typeId: type.RAGS.id,
      producedOn: today(),
      storageLocation: 'DÉMO x',
    };
    for (const quantity of ['0', '-1', '1.2345', 'abc']) {
      await http(managerS1)
        .post('/waste-lots', { ...body, quantity })
        .expect(400);
    }
    const future = await http(managerS1)
      .post('/waste-lots', { ...body, quantity: '1', producedOn: dayAfter(today()) })
      .expect(400);
    expect(reasonOf(future.body)).toBe('future_date');
    // The database refuses the same, whatever the writer.
    expect(
      await sqlState(() =>
        sqlA(`UPDATE waste_lots SET produced_on = produced_on + 2 WHERE id = $1`, [lot.id]),
      ),
    ).toBe('23514');
    expect(
      await sqlState(() => sqlA(`UPDATE waste_lots SET quantity = 0 WHERE id = $1`, [lot.id])),
    ).toBe('23514');
    // A retried creation gives the same lot back.
    const clientId = uuidv7();
    const first = await recorded(managerS1, { id: clientId });
    const again = await recorded(managerS1, { id: clientId });
    expect(again.number).toBe(first.number);
  });

  it('a correction carries a reason and is in the history with before and after; a cancelled lot is frozen and never deleted', async () => {
    const lot = await recorded(managerS1, { quantity: '10' });
    await http(managerS1)
      .patch(`/waste-lots/${lot.id}`, { version: lot.version, quantity: '9' })
      .expect(400);
    const corrected = (
      await http(managerS1)
        .patch(`/waste-lots/${lot.id}`, {
          version: lot.version,
          reason: 'DÉMO Nouvelle pesée',
          quantity: '9.5',
          typeId: type.OIL.id,
        })
        .expect(200)
    ).body as WasteLotView;
    expect(corrected).toMatchObject({ quantity: '9.5', type: { code: 'DEMO_OIL', unit: 'L' } });
    expect(corrected.version).toBe(lot.version + 1);
    expect(
      reasonOf(
        (
          await http(managerS1)
            .patch(`/waste-lots/${lot.id}`, {
              version: lot.version,
              reason: 'x',
              storageLocation: 'DÉMO y',
            })
            .expect(409)
        ).body,
      ),
    ).toBe('stale_version');
    expect(
      reasonOf(
        (
          await http(managerS1)
            .patch(`/waste-lots/${lot.id}`, {
              version: corrected.version,
              reason: 'x',
              producedOn: dayAfter(today()),
            })
            .expect(400)
        ).body,
      ),
    ).toBe('future_date');
    expect(reasonOf((await cancel(managerS1, corrected).expect(400)).body)).toBe('reason_required');
    const cancelled = (await cancel(managerS1, corrected, 'DÉMO Saisie en double').expect(200))
      .body as WasteLotView;
    expect(cancelled).toMatchObject({
      status: 'CANCELLED',
      statusReason: 'DÉMO Saisie en double',
      canManage: true,
      availableActions: [],
    });
    expect(
      reasonOf(
        (
          await http(managerS1)
            .patch(`/waste-lots/${lot.id}`, {
              version: cancelled.version,
              reason: 'x',
              quantity: '1',
            })
            .expect(409)
        ).body,
      ),
    ).toBe('cancelled');
    for (const sql of [
      `UPDATE waste_lots SET quantity = 1 WHERE id = $1`,
      `UPDATE waste_lots SET status = 'IN_STOCK', status_reason = NULL, status_changed_at = NULL WHERE id = $1`,
      `DELETE FROM waste_lots WHERE id = $1`,
    ]) {
      expect(await sqlState(() => sqlA(sql, [lot.id]))).toBe('23514');
    }
    const history = (await http(readerS1).get(`/waste-lots/${lot.id}/history`).expect(200))
      .body as WasteLotHistoryEntry[];
    expect(history.map((entry) => entry.action)).toEqual([
      'waste_lot.created',
      'waste_lot.corrected',
      'waste_lot.cancelled',
    ]);
    expect(history[1]).toMatchObject({
      reason: 'DÉMO Nouvelle pesée',
      fromStatus: 'IN_STOCK',
      toStatus: 'IN_STOCK',
    });
    expect([...history[1]!.changes].sort()).toEqual(['quantity', 'typeId']);
    const [event] = await sqlA<{ metadata: Record<string, unknown> }>(
      `SELECT metadata FROM audit_events WHERE resource_id = $1 AND action = 'waste_lot.corrected'`,
      [lot.id],
    );
    expect(event?.metadata.quantity).toEqual({ from: '10', to: '9.5' });
    expect(history[2]).toMatchObject({ toStatus: 'CANCELLED', reason: 'DÉMO Saisie en double' });
  });

  it('the stock sums exactly the lots in stock per site and type, cancelled lots left out', async () => {
    const site = (
      await http(tokenA)
        .post('/sites', {
          companyId: id.C1,
          code: 'S9',
          name: 'DÉMO Site S9',
          countryCode: 'CG',
          timeZone: ZONE,
          currencyCode: 'XAF',
        })
        .expect(201)
    ).body.id as string;
    const yesterday = new Date(`${today()}T00:00:00Z`);
    yesterday.setUTCDate(yesterday.getUTCDate() - 1);
    const earlier = yesterday.toISOString().slice(0, 10);
    await recorded(tokenA, { siteId: site, quantity: '0.1', producedOn: earlier });
    await recorded(tokenA, { siteId: site, quantity: '0.2' });
    const dropped = await recorded(tokenA, { siteId: site, quantity: '100' });
    await cancel(tokenA, dropped, 'DÉMO Erreur').expect(200);
    await recorded(tokenA, { siteId: site, typeId: type.OIL.id, quantity: '7' });
    const stock = (await http(tokenA).get(`/waste-lots/stock?siteId=${site}`).expect(200))
      .body as WasteStock;
    expect(
      stock.items.map((line) => [
        line.type.code,
        line.quantity,
        line.lotCount,
        line.oldestProducedOn,
      ]),
    ).toEqual([
      ['DEMO_OIL', '7', 1, today()],
      ['DEMO_RAGS', '0.3', 2, earlier],
    ]);
    const filtered = (
      await http(tokenA).get(`/waste-lots?siteId=${site}&status=IN_STOCK`).expect(200)
    ).body as Paginated<WasteLotSummary>;
    expect(filtered.total).toBe(3);
  });
});
