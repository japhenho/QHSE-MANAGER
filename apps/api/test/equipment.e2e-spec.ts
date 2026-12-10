import {
  type EquipmentCategoryList,
  type EquipmentCategoryView,
  type EquipmentFormOptions,
  type EquipmentHistoryEntry,
  type EquipmentSummary,
  type EquipmentView,
  type Paginated,
  PERMISSIONS,
  type PermissionKey,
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

const {
  EQUIPMENT_READ: READ,
  EQUIPMENT_MANAGE: MANAGE,
  EQUIPMENT_CATEGORY_MANAGE: MANAGE_CATEGORIES,
} = PERMISSIONS;
const API = '/api/v1';

/** Equipment (lot P4-01). Tenant A: C1 ── S1, S2, S3; tenant B: CB ── SB. */
describe('Equipment (lot P4-01)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let adminA: Account;
  let tokenA: string;
  let tokenB: string;
  const id = {} as Record<'C1' | 'S1' | 'S2' | 'S3' | 'CB' | 'SB', string>;
  const category = {} as Record<'PUMP' | 'DETECTOR' | 'B', EquipmentCategoryView>;
  /** Configures the categories, nothing else. */
  let categoryManager: string;
  /** Reads and manages the equipment of S1. */
  let managerS1: string;
  /** Reads the equipment of S1. */
  let readerS1: string;
  /** Holds nothing. */
  let nobody: string;
  /** Reads and manages the equipment of S2 only. */
  let managerS2: string;
  /** Reads and manages the equipment of S1 and S3. */
  let managerS1S3: string;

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
    return addUser(owner, adminA, `equipment-user${String(counter)}`, { permissions, scope });
  }
  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, adminA.tenantId, async () => (await owner.query<T>(sql, values)).rows);

  async function registered(
    token: string,
    body: Partial<{ siteId: string; categoryId: string; name: string; id: string }> = {},
  ): Promise<EquipmentView> {
    return (
      await http(token)
        .post('/equipment', {
          siteId: id.S1,
          categoryId: category.PUMP.id,
          name: 'DÉMO Pompe incendie',
          criticality: 'CRITICAL',
          ...body,
        })
        .expect(201)
    ).body as EquipmentView;
  }
  const transition = (token: string, equipment: EquipmentView, body: object) =>
    http(token).post(`/equipment/${equipment.id}/transitions`, {
      version: equipment.version,
      ...body,
    });

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'equipment-alpha', { administrator: true });
    const adminB = await seedAccount(owner, 'equipment-bravo', { administrator: true });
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
            timeZone: 'Africa/Brazzaville',
            currencyCode: 'XAF',
          })
          .expect(201)
      ).body.id as string;
    const newCategory = async (token: string, code: string, measuringInstrument: boolean) =>
      (
        await http(token)
          .post('/equipment-categories', {
            code,
            labels: { fr: `DÉMO ${code}`, en: `DEMO ${code}` },
            measuringInstrument,
          })
          .expect(201)
      ).body as EquipmentCategoryView;

    id.C1 = await company(tokenA, 'C1');
    id.S1 = await site(tokenA, id.C1, 'S1');
    id.S2 = await site(tokenA, id.C1, 'S2');
    id.S3 = await site(tokenA, id.C1, 'S3');
    id.CB = await company(tokenB, 'CB');
    id.SB = await site(tokenB, id.CB, 'SB');
    category.PUMP = await newCategory(tokenA, 'FIRE_PUMP', false);
    category.DETECTOR = await newCategory(tokenA, 'GAS_DETECTOR', true);
    category.B = await newCategory(tokenB, 'FIRE_PUMP', false);

    const s1 = { type: 'site', id: id.S1 } as const;
    const s2 = { type: 'site', id: id.S2 } as const;
    categoryManager = await tokenOf(await accountWith([MANAGE_CATEGORIES]));
    managerS1 = await tokenOf(await accountWith([READ, MANAGE], s1));
    readerS1 = await tokenOf(await accountWith([READ], s1));
    nobody = await tokenOf(await accountWith([]));
    managerS2 = await tokenOf(await accountWith([READ, MANAGE], s2));
    const both = await accountWith([READ, MANAGE], s1);
    await grantPermissions(owner, both, [READ, MANAGE], { type: 'site', id: id.S3 });
    managerS1S3 = await tokenOf(both);
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  // ---------------------------------------------------------- access contract

  /** One of each route about one record, on records of tenant A. */
  async function routesOnA(): Promise<EndpointCase[]> {
    const equipment = await registered(managerS1);
    const e = `${API}/equipment/${equipment.id}`;
    return [
      {
        method: 'patch',
        url: `${API}/equipment-categories/${category.DETECTOR.id}`,
        body: { version: 1, labels: { fr: 'DÉMO x', en: 'DEMO x' } },
      },
      { method: 'post', url: `${API}/equipment-categories/${category.DETECTOR.id}/archive` },
      { method: 'post', url: `${API}/equipment-categories/${category.DETECTOR.id}/restore` },
      { method: 'get', url: e },
      { method: 'get', url: `${e}/history` },
      {
        method: 'patch',
        url: e,
        body: { version: equipment.version, location: 'DÉMO Local technique' },
      },
      {
        method: 'post',
        url: `${e}/transitions`,
        body: { action: 'take_out_of_service', version: equipment.version, reason: 'DÉMO Fuite' },
      },
    ];
  }

  /** The same route with every identifier replaced by a random one. */
  const unknown = (url: string) =>
    url.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, () => uuidv7());

  it('CC-2: equipment routes need equipment or category permissions', async () => {
    const routes = await routesOnA();
    const lists: EndpointCase[] = [
      { method: 'get', url: `${API}/equipment` },
      { method: 'get', url: `${API}/equipment/options` },
      {
        method: 'post',
        url: `${API}/equipment`,
        body: { siteId: id.S1, categoryId: category.PUMP.id, name: 'x', criticality: 'STANDARD' },
      },
      {
        method: 'post',
        url: `${API}/equipment-categories`,
        body: { code: 'X_CODE', labels: { fr: 'x', en: 'x' }, measuringInstrument: false },
      },
    ];
    for (const route of [...routes, ...lists]) await expectPermissionRequired(app, route, nobody);
    // The categories are open to any session, filtered: empty for whoever holds nothing.
    await server().get(`${API}/equipment-categories`).expect(401);
    expect((await http(nobody).get('/equipment-categories').expect(200)).body).toEqual({
      items: [],
      canManage: false,
    });
    const read = (await http(readerS1).get('/equipment-categories').expect(200))
      .body as EquipmentCategoryList;
    expect(read.canManage).toBe(false);
    expect(read.items.map((entry) => entry.code)).toEqual(['FIRE_PUMP', 'GAS_DETECTOR']);
    // Categories are configured on the whole tenant only.
    await http(managerS1)
      .post('/equipment-categories', {
        code: 'SCOPED',
        labels: { fr: 'DÉMO x', en: 'DEMO x' },
        measuringInstrument: false,
      })
      .expect(403);
    // A category manager configures them and sees no equipment.
    expect(
      (
        (await http(categoryManager).get('/equipment-categories').expect(200))
          .body as EquipmentCategoryList
      ).canManage,
    ).toBe(true);
    await http(categoryManager).get('/equipment').expect(403);
    // A reader registers nothing and changes nothing.
    const equipment = await registered(managerS1);
    await http(readerS1).get('/equipment/options').expect(403);
    await http(readerS1)
      .patch(`/equipment/${equipment.id}`, { version: equipment.version, name: 'x' })
      .expect(403);
    const viewed = (await http(readerS1).get(`/equipment/${equipment.id}`).expect(200))
      .body as EquipmentView;
    expect(viewed).toMatchObject({ canManage: false, availableActions: [] });
    expect(
      reasonOf(
        (
          await transition(readerS1, equipment, {
            action: 'take_out_of_service',
            reason: 'DÉMO x',
          }).expect(403)
        ).body,
      ),
    ).toBe('transition_forbidden');
    // Seen on S1 but managed on S2 only: outside the scope of the role.
    const mixed = await accountWith([READ], { type: 'site', id: id.S1 });
    await grantPermissions(owner, mixed, [MANAGE], { type: 'site', id: id.S2 });
    const refused = await http(await tokenOf(mixed))
      .patch(`/equipment/${equipment.id}`, { version: equipment.version, name: 'x' })
      .expect(403);
    expect(reasonOf(refused.body)).toBe('outside_scope');
  });

  it('CC-1: a user of another tenant gets the answer of unknown equipment or category', async () => {
    const routes = await routesOnA();
    for (const route of routes) {
      await expectInvisibleAcrossTenants(app, route, unknown(route.url), tokenB);
    }
    const listed = (await http(tokenB).get('/equipment-categories?status=all').expect(200))
      .body as EquipmentCategoryList;
    expect(listed.items.map((entry) => entry.id)).toEqual([category.B.id]);
    const equipment = (await http(tokenB).get('/equipment?status=IN_SERVICE').expect(200))
      .body as Paginated<EquipmentSummary>;
    expect(equipment).toMatchObject({ items: [], total: 0 });
    // Sites and categories of tenant A are unknown in tenant B, and the other way round.
    await http(tokenB)
      .post('/equipment', {
        siteId: id.S1,
        categoryId: category.B.id,
        name: 'DÉMO x',
        criticality: 'STANDARD',
      })
      .expect(404);
    await http(managerS1)
      .post('/equipment', {
        siteId: id.S1,
        categoryId: category.B.id,
        name: 'DÉMO x',
        criticality: 'STANDARD',
      })
      .expect(404);
    await http(tokenA)
      .post('/equipment', {
        siteId: id.SB,
        categoryId: category.PUMP.id,
        name: 'DÉMO x',
        criticality: 'STANDARD',
      })
      .expect(404);
  });

  it('scope: a holder of S1 neither sees nor changes the equipment of S2', async () => {
    const onS2 = await registered(managerS2, { siteId: id.S2 });
    const e = `${API}/equipment/${onS2.id}`;
    const routes: EndpointCase[] = [
      { method: 'get', url: e },
      { method: 'get', url: `${e}/history` },
      { method: 'patch', url: e, body: { version: onS2.version, name: 'DÉMO x' } },
      {
        method: 'post',
        url: `${e}/transitions`,
        body: { action: 'decommission', version: onS2.version, reason: 'DÉMO x' },
      },
    ];
    for (const route of routes) {
      await expectInvisibleOutsideScope(app, route, unknown(route.url), managerS1);
    }
    const onS1 = await registered(managerS1);
    await expectListLimitedToScope(app, `${API}/equipment?pageSize=100`, managerS2, {
      visibleIds: [onS2.id],
      hiddenIds: [onS1.id],
    });
    // Registering on S2, or moving there: unknown.
    await http(managerS1)
      .post('/equipment', {
        siteId: id.S2,
        categoryId: category.PUMP.id,
        name: 'DÉMO x',
        criticality: 'STANDARD',
      })
      .expect(404);
    await http(managerS1)
      .patch(`/equipment/${onS1.id}`, { version: onS1.version, siteId: id.S2 })
      .expect(404);
    const options = (await http(managerS1).get('/equipment/options').expect(200))
      .body as EquipmentFormOptions;
    expect(options.sites.map((entry) => entry.id)).toEqual([id.S1]);
    expect(options.categories.map((entry) => entry.code)).toEqual(['FIRE_PUMP', 'GAS_DETECTOR']);
  });

  // -------------------------------------------------------------- categories

  it('a category code is unique; code and kind never change; an archived category registers nothing', async () => {
    const body = {
      code: 'PRESSURE_GAUGE',
      labels: { fr: 'DÉMO Manomètre', en: 'DEMO Pressure gauge' },
      measuringInstrument: true,
    };
    const created = (await http(categoryManager).post('/equipment-categories', body).expect(201))
      .body as EquipmentCategoryView;
    expect(created).toMatchObject({
      code: 'PRESSURE_GAUGE',
      measuringInstrument: true,
      version: 1,
    });
    expect(
      reasonOf((await http(categoryManager).post('/equipment-categories', body).expect(409)).body),
    ).toBe('category_code_taken');
    const updated = (
      await http(categoryManager)
        .patch(`/equipment-categories/${created.id}`, {
          version: 1,
          labels: { fr: 'DÉMO Manomètre de process', en: 'DEMO Process pressure gauge' },
        })
        .expect(200)
    ).body as EquipmentCategoryView;
    expect(updated.version).toBe(2);
    expect(
      reasonOf(
        (
          await http(categoryManager)
            .patch(`/equipment-categories/${created.id}`, {
              version: 1,
              labels: { fr: 'x', en: 'x' },
            })
            .expect(409)
        ).body,
      ),
    ).toBe('stale_version');
    // Neither the code nor the kind changes, and a category is never deleted (trigger).
    for (const sql of [
      `UPDATE equipment_categories SET code = 'OTHER' WHERE id = $1`,
      `UPDATE equipment_categories SET measuring_instrument = false WHERE id = $1`,
      `DELETE FROM equipment_categories WHERE id = $1`,
    ]) {
      expect(await sqlState(() => sqlA(sql, [created.id]))).toBe('23514');
    }
    await http(categoryManager).post(`/equipment-categories/${created.id}/archive`).expect(200);
    expect(
      reasonOf(
        (
          await http(managerS1)
            .post('/equipment', {
              siteId: id.S1,
              categoryId: created.id,
              name: 'DÉMO x',
              criticality: 'STANDARD',
            })
            .expect(409)
        ).body,
      ),
    ).toBe('category_archived');
    const options = (await http(managerS1).get('/equipment/options').expect(200))
      .body as EquipmentFormOptions;
    expect(options.categories.map((entry) => entry.id)).not.toContain(created.id);
    await http(categoryManager).post(`/equipment-categories/${created.id}/restore`).expect(200);
    const actions = await sqlA<{ action: string }>(
      `SELECT action FROM audit_events WHERE resource_id = $1 ORDER BY occurred_at, id`,
      [created.id],
    );
    expect(actions.map((row) => row.action)).toEqual([
      'equipment_category.created',
      'equipment_category.updated',
      'equipment_category.archived',
      'equipment_category.restored',
    ]);
  });

  // -------------------------------------------------------------- equipment

  it('registers equipment with a server number, edits it with its version, moves it between managed sites', async () => {
    const clientId = uuidv7();
    const created = await registered(managerS1S3, {
      id: clientId,
      categoryId: category.DETECTOR.id,
      name: 'DÉMO Détecteur H2S',
    });
    expect(created).toMatchObject({
      id: clientId,
      status: 'IN_SERVICE',
      criticality: 'CRITICAL',
      category: { code: 'GAS_DETECTOR', measuringInstrument: true },
      site: { id: id.S1, companyName: 'DÉMO Entreprise C1', timeZone: 'Africa/Brazzaville' },
      statusReason: null,
      canManage: true,
      version: 1,
    });
    expect(created.number).toMatch(/^EQP-\d{4}$/);
    expect(created.availableActions.sort()).toEqual(['decommission', 'take_out_of_service']);
    // A retried creation gives the same equipment back; another author is refused.
    expect(
      (
        await http(managerS1S3)
          .post('/equipment', {
            id: clientId,
            siteId: id.S1,
            categoryId: category.DETECTOR.id,
            name: 'DÉMO Détecteur H2S',
            criticality: 'CRITICAL',
          })
          .expect(201)
      ).body,
    ).toMatchObject({ id: clientId, number: created.number });
    expect(
      reasonOf(
        (
          await http(managerS1)
            .post('/equipment', {
              id: clientId,
              siteId: id.S1,
              categoryId: category.PUMP.id,
              name: 'DÉMO x',
              criticality: 'STANDARD',
            })
            .expect(409)
        ).body,
      ),
    ).toBe('id_taken');

    const edited = (
      await http(managerS1S3)
        .patch(`/equipment/${created.id}`, {
          version: 1,
          serialNumber: 'DEMO-SN-001',
          location: 'DÉMO Unité de compression',
          criticality: 'IMPORTANT',
        })
        .expect(200)
    ).body as EquipmentView;
    expect(edited).toMatchObject({
      serialNumber: 'DEMO-SN-001',
      criticality: 'IMPORTANT',
      version: 2,
    });
    expect(
      reasonOf(
        (
          await http(managerS1S3)
            .patch(`/equipment/${created.id}`, { version: 1, name: 'DÉMO x' })
            .expect(409)
        ).body,
      ),
    ).toBe('stale_version');
    // Moved to S3: the holder of S1 alone no longer sees it.
    const moved = (
      await http(managerS1S3)
        .patch(`/equipment/${created.id}`, { version: 2, siteId: id.S3 })
        .expect(200)
    ).body as EquipmentView;
    expect(moved.site.id).toBe(id.S3);
    await http(managerS1).get(`/equipment/${created.id}`).expect(404);
    // The number and the author never change (trigger).
    expect(
      await sqlState(() =>
        sqlA(`UPDATE equipment SET number = 'EQP-9999' WHERE id = $1`, [created.id]),
      ),
    ).toBe('23514');
    const updates = await sqlA<{ action: string; metadata: Record<string, unknown> }>(
      `SELECT action, metadata FROM audit_events WHERE resource_id = $1 ORDER BY occurred_at, id`,
      [created.id],
    );
    expect(updates.map((row) => row.action)).toEqual([
      'equipment.created',
      'equipment.updated',
      'equipment.updated',
    ]);
    expect(updates[2]?.metadata).toMatchObject({ fromSiteId: id.S1, siteId: id.S3 });
    // Searchable by serial number.
    const found = (await http(managerS1S3).get('/equipment?search=demo-sn-001').expect(200))
      .body as Paginated<EquipmentSummary>;
    expect(found.items.map((entry) => entry.id)).toEqual([created.id]);
  });

  it('takes out of service, returns and decommissions with a reason; decommissioned, it is frozen', async () => {
    let equipment = await registered(managerS1, { name: 'DÉMO Pompe de relevage' });
    // Every change of status needs a reason.
    expect(
      reasonOf(
        (await transition(managerS1, equipment, { action: 'take_out_of_service' }).expect(400))
          .body,
      ),
    ).toBe('reason_required');
    // The status never changes through an update.
    await http(managerS1)
      .patch(`/equipment/${equipment.id}`, { version: equipment.version, status: 'OUT_OF_SERVICE' })
      .expect(400);
    equipment = (
      await transition(managerS1, equipment, {
        action: 'take_out_of_service',
        reason: 'DÉMO Garniture mécanique à remplacer',
      }).expect(200)
    ).body as EquipmentView;
    expect(equipment).toMatchObject({
      status: 'OUT_OF_SERVICE',
      statusReason: 'DÉMO Garniture mécanique à remplacer',
    });
    expect(equipment.availableActions.sort()).toEqual(['decommission', 'return_to_service']);
    expect(
      reasonOf(
        (
          await transition(managerS1, equipment, {
            action: 'take_out_of_service',
            reason: 'DÉMO x',
          }).expect(409)
        ).body,
      ),
    ).toBe('transition_not_allowed');
    equipment = (
      await transition(managerS1, equipment, {
        action: 'return_to_service',
        reason: 'DÉMO Garniture remplacée',
      }).expect(200)
    ).body as EquipmentView;
    expect(equipment.status).toBe('IN_SERVICE');
    equipment = (
      await transition(managerS1, equipment, {
        action: 'decommission',
        reason: 'DÉMO Remplacée par une pompe neuve',
      }).expect(200)
    ).body as EquipmentView;
    expect(equipment).toMatchObject({ status: 'DECOMMISSIONED', availableActions: [] });
    // Decommissioned: frozen for the service and for the database.
    expect(
      reasonOf(
        (
          await http(managerS1)
            .patch(`/equipment/${equipment.id}`, { version: equipment.version, name: 'DÉMO x' })
            .expect(409)
        ).body,
      ),
    ).toBe('decommissioned');
    for (const sql of [
      `UPDATE equipment SET name = 'DÉMO x' WHERE id = $1`,
      `UPDATE equipment SET status = 'IN_SERVICE' WHERE id = $1`,
      `DELETE FROM equipment WHERE id = $1`,
    ]) {
      expect(await sqlState(() => sqlA(sql, [equipment.id]))).toBe('23514');
    }
    // Hidden from the list unless asked for.
    const list = (await http(managerS1).get('/equipment?pageSize=100').expect(200))
      .body as Paginated<EquipmentSummary>;
    expect(list.items.map((entry) => entry.id)).not.toContain(equipment.id);
    const decommissioned = (
      await http(managerS1).get('/equipment?status=DECOMMISSIONED&pageSize=100').expect(200)
    ).body as Paginated<EquipmentSummary>;
    expect(decommissioned.items.map((entry) => entry.id)).toContain(equipment.id);
    // The history is read from the audit log, with actors, statuses and reasons.
    const history = (await http(readerS1).get(`/equipment/${equipment.id}/history`).expect(200))
      .body as EquipmentHistoryEntry[];
    expect(
      history.map(({ action, fromStatus, toStatus, reason }) => ({
        action,
        fromStatus,
        toStatus,
        reason,
      })),
    ).toEqual([
      { action: 'equipment.created', fromStatus: null, toStatus: null, reason: null },
      {
        action: 'equipment.taken_out_of_service',
        fromStatus: 'IN_SERVICE',
        toStatus: 'OUT_OF_SERVICE',
        reason: 'DÉMO Garniture mécanique à remplacer',
      },
      {
        action: 'equipment.returned_to_service',
        fromStatus: 'OUT_OF_SERVICE',
        toStatus: 'IN_SERVICE',
        reason: 'DÉMO Garniture remplacée',
      },
      {
        action: 'equipment.decommissioned',
        fromStatus: 'IN_SERVICE',
        toStatus: 'DECOMMISSIONED',
        reason: 'DÉMO Remplacée par une pompe neuve',
      },
    ]);
    expect(history.every((entry) => entry.actorEmail !== null)).toBe(true);
    // The database refuses a skipped step and a change without its reason.
    const fresh = await registered(managerS1, { name: 'DÉMO Extincteur' });
    expect(
      await sqlState(() =>
        sqlA(`UPDATE equipment SET status = 'OUT_OF_SERVICE' WHERE id = $1`, [fresh.id]),
      ),
    ).toBe('23514');
    expect(
      await sqlState(() =>
        sqlA(
          `INSERT INTO equipment (id, tenant_id, number, site_id, category_id, name, criticality, status, created_by)
        SELECT $1, tenant_id, 'EQP-8888', site_id, category_id, 'DÉMO x', 'STANDARD', 'OUT_OF_SERVICE', created_by
        FROM equipment WHERE id = $2`,
          [uuidv7(), fresh.id],
        ),
      ),
    ).toBe('23514');
  });
});
