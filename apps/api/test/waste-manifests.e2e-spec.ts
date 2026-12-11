import {
  type ContractorView,
  type Paginated,
  PERMISSIONS,
  type PermissionKey,
  todayIn,
  type WasteLotView,
  type WasteManifestFormOptions,
  type WasteManifestHistoryEntry,
  type WasteManifestSummary,
  type WasteManifestView,
  type WasteStock,
  type WasteTypeView,
} from '@qhse/shared';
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
  expectListLimitedToScope,
  expectPermissionRequired,
} from './support/endpoint-contract.js';
import { pdfText } from './support/pdf-text.js';
import { SAMPLE_FILES } from './support/sample-files.js';
import { asTenant, sqlState } from './support/tenants.js';

const { WASTE_READ: READ, WASTE_MANAGE: MANAGE } = PERMISSIONS;
const API = '/api/v1';
const ZONE = 'Africa/Brazzaville';
const labels = (code: string) => ({ fr: `DÉMO ${code}`, en: `DEMO ${code}` });
const route = (code: string) => ({ code, labels: labels(code) });
const receipt = (tag: string) => Buffer.concat([SAMPLE_FILES.pdf(), Buffer.from(`%${tag}\n`)]);

/**
 * Waste removals and their manifests (lot P4-06). Every type, route, collector and
 * quantity here is invented (D-18). Tenant A: C1 ── S1, S2; tenant B: CB ── SB.
 */
describe('Waste manifests (lot P4-06)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let adminA: Account;
  let tokenA: string;
  let tokenB: string;
  const id = {} as Record<'C1' | 'S1' | 'S2' | 'CB' | 'SB', string>;
  const type = {} as Record<'RAGS' | 'OIL' | 'B', WasteTypeView>;
  const collector = {} as Record<'QUALIFIED' | 'PENDING' | 'B', ContractorView>;
  /** Reads and manages the waste of S1. */
  let managerS1: string;
  /** Reads the waste of S1. */
  let readerS1: string;
  let readerS1Account: Account;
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
      put: (url: string, body: object) => server().put(`${API}${url}`).set(auth).send(body),
    };
  };
  const upload = (token: string, url: string, content: Buffer, fileId?: string) => {
    let req = server().post(`${API}${url}`).set('Authorization', `Bearer ${token}`);
    if (fileId) req = req.field('id', fileId);
    return req.attach('file', content, { filename: 'recepisse.pdf' });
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
    return addUser(owner, adminA, `manifest-user${String(counter)}`, { permissions, scope });
  }
  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, adminA.tenantId, async () => (await owner.query<T>(sql, values)).rows);

  async function lot(
    token: string,
    body: Partial<{ siteId: string; typeId: string; quantity: string }> = {},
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
  async function draft(
    token: string,
    body: Partial<{ siteId: string; typeId: string; collectorId: string }> = {},
  ): Promise<WasteManifestView> {
    return (
      await http(token)
        .post('/waste-manifests', {
          siteId: id.S1,
          typeId: type.RAGS.id,
          collectorId: collector.QUALIFIED.id,
          carrier: 'DÉMO Transporteur',
          destination: 'DÉMO Installation de traitement',
          plannedRouteCode: 'DEMO_ROUTE_A',
          ...body,
        })
        .expect(201)
    ).body as WasteManifestView;
  }
  const withLots = async (token: string, manifest: WasteManifestView, lotIds: string[]) =>
    (
      await http(token)
        .put(`/waste-manifests/${manifest.id}/lots`, { version: manifest.version, lotIds })
        .expect(200)
    ).body as WasteManifestView;
  const move = (token: string, manifest: WasteManifestView, action: string, reason?: string) =>
    http(token).post(`/waste-manifests/${manifest.id}/transitions`, {
      action,
      version: manifest.version,
      ...(reason === undefined ? {} : { reason }),
    });
  const viewOf = async (token: string, manifestId: string) =>
    (await http(token).get(`/waste-manifests/${manifestId}`).expect(200)).body as WasteManifestView;
  async function removed(token: string, quantities: string[]): Promise<WasteManifestView> {
    const lots = [];
    for (const quantity of quantities) lots.push(await lot(token, { quantity }));
    const manifest = await withLots(
      token,
      await draft(token),
      lots.map((entry) => entry.id),
    );
    return (await move(token, manifest, 'remove').expect(200)).body as WasteManifestView;
  }

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'manifest-alpha', { administrator: true });
    const adminB = await seedAccount(owner, 'manifest-bravo', { administrator: true });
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
    const newType = async (token: string, code: string, unit: string) =>
      (
        await http(token)
          .post('/waste-types', {
            code,
            labels: labels(code),
            hazardous: true,
            unit,
            routes: [route('DEMO_ROUTE_A'), route('DEMO_ROUTE_B')],
          })
          .expect(201)
      ).body as WasteTypeView;
    const contractor = async (token: string, name: string, qualify: boolean) => {
      const created = (
        await http(token)
          .post('/contractors', { name: `DÉMO ${name}` })
          .expect(201)
      ).body as ContractorView;
      if (!qualify) return created;
      return (
        await http(token)
          .post(`/contractors/${created.id}/transitions`, {
            action: 'qualify',
            version: created.version,
          })
          .expect(200)
      ).body as ContractorView;
    };

    id.C1 = await company(tokenA, 'C1');
    id.S1 = await site(tokenA, id.C1, 'S1');
    id.S2 = await site(tokenA, id.C1, 'S2');
    id.CB = await company(tokenB, 'CB');
    id.SB = await site(tokenB, id.CB, 'SB');
    type.RAGS = await newType(tokenA, 'DEMO_RAGS', 'KG');
    type.OIL = await newType(tokenA, 'DEMO_OIL', 'L');
    type.B = await newType(tokenB, 'DEMO_RAGS', 'KG');
    collector.QUALIFIED = await contractor(tokenA, 'Collecteur qualifié', true);
    collector.PENDING = await contractor(tokenA, 'Collecteur en attente', false);
    collector.B = await contractor(tokenB, 'Collecteur B', true);

    const s1 = { type: 'site', id: id.S1 } as const;
    managerS1 = await tokenOf(await accountWith([READ, MANAGE], s1));
    readerS1Account = await accountWith([READ], s1);
    readerS1 = await tokenOf(readerS1Account);
    nobody = await tokenOf(await accountWith([]));
    managerS2 = await tokenOf(await accountWith([READ, MANAGE], { type: 'site', id: id.S2 }));
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  // ---------------------------------------------------------- access contract

  /** One of each route about one manifest, on records of tenant A. */
  async function routesOnA(): Promise<EndpointCase[]> {
    const manifest = await draft(managerS1);
    const done = await removed(managerS1, ['3']);
    const fileOf = (
      (
        await upload(managerS1, `/waste-manifests/${done.id}/receipt-files`, receipt('a')).expect(
          201,
        )
      ).body as WasteManifestView
    ).receiptFiles[0]?.id;
    const m = `${API}/waste-manifests/${manifest.id}`;
    const d = `${API}/waste-manifests/${done.id}`;
    return [
      { method: 'get', url: m },
      { method: 'get', url: `${m}/history` },
      { method: 'get', url: `${m}/pdf` },
      { method: 'patch', url: m, body: { version: manifest.version, carrier: 'DÉMO x' } },
      { method: 'put', url: `${m}/lots`, body: { version: manifest.version, lotIds: [] } },
      {
        method: 'post',
        url: `${m}/transitions`,
        body: { action: 'cancel', version: manifest.version, reason: 'DÉMO x' },
      },
      {
        method: 'put',
        url: `${d}/receipt`,
        body: {
          version: done.version,
          receivedOn: today(),
          receivedQuantity: '3',
          actualRouteCode: 'DEMO_ROUTE_A',
        },
      },
      { method: 'post', url: `${d}/receipt-files/${fileOf ?? uuidv7()}/download-link` },
    ];
  }

  /** The same route with every identifier replaced by a random one. */
  const unknown = (url: string) =>
    url.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, () => uuidv7());

  it('CC-2: manifest routes need waste permissions; a reader changes nothing', async () => {
    const routes = await routesOnA();
    const lists: EndpointCase[] = [
      { method: 'get', url: `${API}/waste-manifests` },
      { method: 'get', url: `${API}/waste-manifests/options` },
      {
        method: 'post',
        url: `${API}/waste-manifests`,
        body: {
          siteId: id.S1,
          typeId: type.RAGS.id,
          collectorId: collector.QUALIFIED.id,
          carrier: 'x',
          destination: 'x',
          plannedRouteCode: 'DEMO_ROUTE_A',
        },
      },
    ];
    for (const entry of [...routes, ...lists]) await expectPermissionRequired(app, entry, nobody);
    // The upload route too, without a file of its own.
    const manifest = await removed(managerS1, ['1']);
    await server().post(`${API}/waste-manifests/${manifest.id}/receipt-files`).expect(401);
    await upload(nobody, `/waste-manifests/${manifest.id}/receipt-files`, receipt('n')).expect(403);

    // A reader sees, prints and downloads, but prepares and changes nothing.
    await http(readerS1).get('/waste-manifests/options').expect(403);
    const seen = await viewOf(readerS1, manifest.id);
    expect(seen).toMatchObject({ canManage: false, availableActions: [] });
    const fresh = await draft(managerS1);
    await http(readerS1)
      .put(`/waste-manifests/${fresh.id}/lots`, { version: fresh.version, lotIds: [] })
      .expect(403);
    expect(reasonOf((await move(readerS1, fresh, 'cancel', 'DÉMO x').expect(403)).body)).toBe(
      'transition_forbidden',
    );
    await upload(readerS1, `/waste-manifests/${manifest.id}/receipt-files`, receipt('r')).expect(
      403,
    );
  });

  it('CC-1: a user of another tenant gets the answer of an unknown manifest', async () => {
    const routes = await routesOnA();
    for (const entry of routes) {
      await expectInvisibleAcrossTenants(app, entry, unknown(entry.url), tokenB);
    }
    expect((await http(tokenB).get('/waste-manifests').expect(200)).body).toMatchObject({
      items: [],
      total: 0,
    });
    // Sites, types, collectors and lots of tenant A are unknown in tenant B.
    const body = {
      carrier: 'DÉMO x',
      destination: 'DÉMO x',
      plannedRouteCode: 'DEMO_ROUTE_A',
    };
    await http(tokenB)
      .post('/waste-manifests', {
        ...body,
        siteId: id.S1,
        typeId: type.B.id,
        collectorId: collector.B.id,
      })
      .expect(404);
    await http(tokenB)
      .post('/waste-manifests', {
        ...body,
        siteId: id.SB,
        typeId: type.RAGS.id,
        collectorId: collector.B.id,
      })
      .expect(404);
    const refused = await http(tokenB)
      .post('/waste-manifests', {
        ...body,
        siteId: id.SB,
        typeId: type.B.id,
        collectorId: collector.QUALIFIED.id,
      })
      .expect(409);
    expect(reasonOf(refused.body)).toBe('collector_unknown');
    const onA = await lot(managerS1);
    const draftB = (
      await http(tokenB)
        .post('/waste-manifests', {
          ...body,
          siteId: id.SB,
          typeId: type.B.id,
          collectorId: collector.B.id,
        })
        .expect(201)
    ).body as WasteManifestView;
    await http(tokenB)
      .put(`/waste-manifests/${draftB.id}/lots`, { version: draftB.version, lotIds: [onA.id] })
      .expect(404);
  });

  it('scope: a holder of S1 neither sees nor changes the manifests of S2', async () => {
    const lotS2 = await lot(managerS2, { siteId: id.S2 });
    const onS2 = await withLots(managerS2, await draft(managerS2, { siteId: id.S2 }), [lotS2.id]);
    const m = `${API}/waste-manifests/${onS2.id}`;
    const routes: EndpointCase[] = [
      { method: 'get', url: m },
      { method: 'get', url: `${m}/history` },
      { method: 'get', url: `${m}/pdf` },
      { method: 'patch', url: m, body: { version: onS2.version, carrier: 'DÉMO x' } },
      { method: 'put', url: `${m}/lots`, body: { version: onS2.version, lotIds: [] } },
      {
        method: 'post',
        url: `${m}/transitions`,
        body: { action: 'remove', version: onS2.version },
      },
    ];
    for (const entry of routes) {
      await expectInvisibleOutsideScope(app, entry, unknown(entry.url), managerS1);
    }
    // The receipt and its files of a removed manifest of S2 are out of reach as well.
    const lotRemoved = await lot(managerS2, { siteId: id.S2, quantity: '2' });
    let doneS2 = await withLots(managerS2, await draft(managerS2, { siteId: id.S2 }), [
      lotRemoved.id,
    ]);
    doneS2 = (await move(managerS2, doneS2, 'remove').expect(200)).body as WasteManifestView;
    const r = `/waste-manifests/${doneS2.id}`;
    doneS2 = (await upload(managerS2, `${r}/receipt-files`, receipt('s2')).expect(201))
      .body as WasteManifestView;
    const fileS2 = doneS2.receiptFiles[0]?.id ?? uuidv7();
    const removedRoutes: EndpointCase[] = [
      {
        method: 'put',
        url: `${API}${r}/receipt`,
        body: {
          version: doneS2.version,
          receivedOn: today(),
          receivedQuantity: '2',
          actualRouteCode: 'DEMO_ROUTE_A',
        },
      },
      { method: 'post', url: `${API}${r}/receipt-files/${fileS2}/download-link` },
    ];
    for (const entry of removedRoutes) {
      await expectInvisibleOutsideScope(app, entry, unknown(entry.url), managerS1);
    }
    await upload(managerS1, `${r}/receipt-files`, receipt('x')).expect(404);
    const onS1 = await draft(managerS1);
    await expectListLimitedToScope(app, `${API}/waste-manifests?pageSize=100`, managerS2, {
      visibleIds: [onS2.id, doneS2.id],
      hiddenIds: [onS1.id],
    });
    await http(managerS1)
      .post('/waste-manifests', {
        siteId: id.S2,
        typeId: type.RAGS.id,
        collectorId: collector.QUALIFIED.id,
        carrier: 'DÉMO x',
        destination: 'DÉMO x',
        plannedRouteCode: 'DEMO_ROUTE_A',
      })
      .expect(404);
    // A lot of S2 is unknown to a draft of S1.
    await http(tokenA)
      .put(`/waste-manifests/${onS1.id}/lots`, { version: onS1.version, lotIds: [lotS2.id] })
      .expect(404);
    const options = (await http(managerS1).get('/waste-manifests/options').expect(200))
      .body as WasteManifestFormOptions;
    expect(options.sites.map((entry) => entry.id)).toEqual([id.S1]);
    expect(options.collectors.map((entry) => entry.id).sort()).toEqual(
      [collector.QUALIFIED.id, collector.PENDING.id].sort(),
    );
  });

  // ------------------------------------------------------------------- rules

  it('a lot is in one active manifest only; a cancelled draft gives its lots back', async () => {
    const first = await lot(managerS1, { quantity: '2' });
    const second = await lot(managerS1, { quantity: '3.25' });
    let a = await withLots(managerS1, await draft(managerS1), [first.id, second.id]);
    expect(a).toMatchObject({ lotCount: 2, quantity: '5.25' });
    expect(a.blockers).toEqual([]);
    expect(a.availableActions).toEqual(['remove', 'cancel']);

    // The lot shows its manifest, cannot be cancelled nor change type, and leaves the
    // list of unassigned lots.
    const shown = (await http(managerS1).get(`/waste-lots/${first.id}`).expect(200))
      .body as WasteLotView;
    expect(shown.manifest).toEqual({ id: a.id, number: a.number, status: 'DRAFT' });
    expect(shown.availableActions).toEqual([]);
    const refusedCancel = await http(managerS1)
      .post(`/waste-lots/${first.id}/transitions`, {
        action: 'cancel',
        version: shown.version,
        reason: 'DÉMO x',
      })
      .expect(409);
    expect(reasonOf(refusedCancel.body)).toBe('in_manifest');
    const refusedType = await http(managerS1)
      .patch(`/waste-lots/${first.id}`, {
        version: shown.version,
        reason: 'DÉMO x',
        typeId: type.OIL.id,
      })
      .expect(409);
    expect(reasonOf(refusedType.body)).toBe('in_manifest');
    const unassigned = (
      await http(managerS1).get(`/waste-lots?unassigned=true&pageSize=100`).expect(200)
    ).body as Paginated<WasteLotView>;
    expect(unassigned.items.map((item) => item.id)).not.toContain(first.id);

    // Another draft cannot take it; the database refuses a second active link too.
    const b = await draft(managerS1);
    const taken = await http(managerS1)
      .put(`/waste-manifests/${b.id}/lots`, { version: b.version, lotIds: [first.id] })
      .expect(409);
    expect(reasonOf(taken.body)).toBe('lot_taken');
    expect(
      await sqlState(() =>
        sqlA(
          `INSERT INTO waste_manifest_lots (id, tenant_id, manifest_id, lot_id, added_by)
           VALUES ($1, $2, $3, $4, $5)`,
          [uuidv7(), adminA.tenantId, b.id, first.id, adminA.userId],
        ),
      ),
    ).toBe('23505');

    // A lot of another type, or one cancelled, never joins.
    const oil = await lot(managerS1, { typeId: type.OIL.id });
    await http(managerS1)
      .put(`/waste-manifests/${b.id}/lots`, { version: b.version, lotIds: [oil.id] })
      .expect(404);
    const gone = await lot(managerS1);
    await http(managerS1)
      .post(`/waste-lots/${gone.id}/transitions`, {
        action: 'cancel',
        version: gone.version,
        reason: 'DÉMO Doublon',
      })
      .expect(200);
    const notInStock = await http(managerS1)
      .put(`/waste-manifests/${b.id}/lots`, { version: b.version, lotIds: [gone.id] })
      .expect(409);
    expect(reasonOf(notInStock.body)).toBe('lot_not_in_stock');

    // Taking a lot out releases it, without deleting the link.
    a = await withLots(managerS1, a, [first.id]);
    expect(a.lots.map((item) => item.id)).toEqual([first.id]);
    const links = await sqlA<{ released: boolean }>(
      `SELECT released_at IS NOT NULL AS released FROM waste_manifest_lots
       WHERE manifest_id = $1 ORDER BY added_at, id`,
      [a.id],
    );
    expect(links.map((link) => link.released).sort()).toEqual([false, true]);
    expect(
      await sqlState(() => sqlA(`DELETE FROM waste_manifest_lots WHERE manifest_id = $1`, [a.id])),
    ).toBe('23514');

    // Cancelling the draft needs a reason, gives the lot back and freezes the draft.
    expect(reasonOf((await move(managerS1, a, 'cancel').expect(400)).body)).toBe('reason_required');
    a = (await move(managerS1, a, 'cancel', 'DÉMO Enlèvement reporté').expect(200))
      .body as WasteManifestView;
    expect(a).toMatchObject({ status: 'CANCELLED', statusReason: 'DÉMO Enlèvement reporté' });
    expect(a.lots).toEqual([]);
    const freed = await withLots(managerS1, b, [first.id]);
    expect(freed.lots.map((item) => item.id)).toEqual([first.id]);
    const frozen = await http(managerS1)
      .patch(`/waste-manifests/${a.id}`, { version: a.version, carrier: 'DÉMO x' })
      .expect(409);
    expect(reasonOf(frozen.body)).toBe('not_editable');
    expect(await sqlState(() => sqlA(`DELETE FROM waste_manifests WHERE id = $1`, [a.id]))).toBe(
      '23514',
    );
  });

  it('a collector not qualified on the day of removal is refused, by the service and the database', async () => {
    const item = await lot(managerS1);
    let manifest = await withLots(
      managerS1,
      await draft(managerS1, { collectorId: collector.PENDING.id }),
      [item.id],
    );
    expect(manifest.collectorStanding?.cleared).toBe(false);
    expect(manifest.blockers).toEqual(['collector_not_cleared']);
    expect(manifest.availableActions).toEqual(['cancel']);
    const refused = await move(managerS1, manifest, 'remove').expect(409);
    expect(reasonOf(refused.body)).toBe('collector_not_cleared');
    // The database repeats the rule whatever the service says.
    expect(
      await sqlState(() =>
        sqlA(
          `UPDATE waste_manifests SET status = 'REMOVED', status_reason = '',
             status_changed_at = now(), version = version + 1 WHERE id = $1`,
          [manifest.id],
        ),
      ),
    ).toBe('23514');
    // An empty draft is refused as well.
    const empty = await draft(managerS1);
    expect(reasonOf((await move(managerS1, empty, 'remove').expect(409)).body)).toBe('no_lots');

    // With a qualified collector, the removal goes through.
    manifest = (
      await http(managerS1)
        .patch(`/waste-manifests/${manifest.id}`, {
          version: manifest.version,
          collectorId: collector.QUALIFIED.id,
        })
        .expect(200)
    ).body as WasteManifestView;
    expect(manifest.blockers).toEqual([]);
    manifest = (await move(managerS1, manifest, 'remove').expect(200)).body as WasteManifestView;
    expect(manifest.status).toBe('REMOVED');
    // Route codes come from the type.
    const badRoute = await http(managerS1)
      .post('/waste-manifests', {
        siteId: id.S1,
        typeId: type.RAGS.id,
        collectorId: collector.QUALIFIED.id,
        carrier: 'DÉMO x',
        destination: 'DÉMO x',
        plannedRouteCode: 'DEMO_ROUTE_Z',
      })
      .expect(409);
    expect(reasonOf(badRoute.body)).toBe('route_unknown');
  });

  it('a removal takes the lots out of the stock with the exact total; a gap needs a reason; closure needs the receipt file', async () => {
    const before = (await http(managerS1).get(`/waste-lots/stock?siteId=${id.S1}`).expect(200))
      .body as WasteStock;
    let manifest = await removed(managerS1, ['0.1', '0.2', '1250.005']);
    expect(manifest).toMatchObject({
      status: 'REMOVED',
      removedOn: today(),
      quantity: '1250.305',
      blockers: ['receipt_missing'],
      availableActions: [],
    });
    const [stored] = await sqlA<{ removed_quantity: string }>(
      `SELECT removed_quantity::text FROM waste_manifests WHERE id = $1`,
      [manifest.id],
    );
    expect(stored?.removed_quantity).toBe('1250.305');
    // The lots left the stock, are frozen and say so in their history.
    const after = (await http(managerS1).get(`/waste-lots/stock?siteId=${id.S1}`).expect(200))
      .body as WasteStock;
    const ragsBefore = before.items.find((line) => line.type.code === 'DEMO_RAGS');
    const ragsAfter = after.items.find((line) => line.type.code === 'DEMO_RAGS');
    expect(ragsAfter?.lotCount ?? 0).toBe(ragsBefore?.lotCount ?? 0);
    const firstLot = manifest.lots[0];
    if (!firstLot) throw new Error('no lot');
    expect(firstLot).toMatchObject({
      status: 'REMOVED',
      manifest: { id: manifest.id, status: 'REMOVED' },
    });
    const lotView = (await http(managerS1).get(`/waste-lots/${firstLot.id}`).expect(200))
      .body as WasteLotView;
    const frozenLot = await http(managerS1)
      .patch(`/waste-lots/${firstLot.id}`, {
        version: lotView.version,
        reason: 'DÉMO x',
        quantity: '9',
      })
      .expect(409);
    expect(reasonOf(frozenLot.body)).toBe('cancelled');
    const lotHistory = (await http(managerS1).get(`/waste-lots/${firstLot.id}/history`).expect(200))
      .body as { action: string; fromStatus: string | null; toStatus: string | null }[];
    expect(lotHistory.at(-1)).toMatchObject({
      action: 'waste_lot.removed',
      fromStatus: 'IN_STOCK',
      toStatus: 'REMOVED',
    });
    // Lots of a removed manifest change no more.
    const locked = await http(managerS1)
      .put(`/waste-manifests/${manifest.id}/lots`, { version: manifest.version, lotIds: [] })
      .expect(409);
    expect(reasonOf(locked.body)).toBe('not_editable');

    // Reception: never in the future, never before the removal, a route of the type.
    const receiptBody = {
      version: manifest.version,
      receivedOn: today(),
      receivedQuantity: '1250.3',
      actualRouteCode: 'DEMO_ROUTE_B',
    };
    expect(
      reasonOf(
        (
          await http(managerS1)
            .put(`/waste-manifests/${manifest.id}/receipt`, {
              ...receiptBody,
              receivedOn: dayAfter(today()),
            })
            .expect(400)
        ).body,
      ),
    ).toBe('future_date');
    expect(
      reasonOf(
        (
          await http(managerS1)
            .put(`/waste-manifests/${manifest.id}/receipt`, {
              ...receiptBody,
              receivedOn: '2020-01-01',
            })
            .expect(400)
        ).body,
      ),
    ).toBe('before_removal');
    manifest = (
      await http(managerS1).put(`/waste-manifests/${manifest.id}/receipt`, receiptBody).expect(200)
    ).body as WasteManifestView;
    expect(manifest.blockers).toEqual(['discrepancy_reason_required']);
    expect(reasonOf((await move(managerS1, manifest, 'receive').expect(409)).body)).toBe(
      'discrepancy_reason_required',
    );
    // The database refuses a gap without a reason too.
    expect(
      await sqlState(() =>
        sqlA(
          `UPDATE waste_manifests SET status = 'RECEIVED', status_reason = '',
             status_changed_at = now(), version = version + 1 WHERE id = $1`,
          [manifest.id],
        ),
      ),
    ).toBe('23514');
    manifest = (
      await http(managerS1)
        .put(`/waste-manifests/${manifest.id}/receipt`, {
          ...receiptBody,
          version: manifest.version,
          discrepancyReason: 'DÉMO Égouttage pendant le transport',
        })
        .expect(200)
    ).body as WasteManifestView;
    expect(manifest.availableActions).toEqual(['receive']);
    manifest = (await move(managerS1, manifest, 'receive').expect(200)).body as WasteManifestView;
    expect(manifest).toMatchObject({
      status: 'RECEIVED',
      receivedQuantity: '1250.3',
      actualRoute: { code: 'DEMO_ROUTE_B' },
      blockers: ['receipt_file_required'],
    });
    // The receipt is frozen once received.
    await http(managerS1)
      .put(`/waste-manifests/${manifest.id}/receipt`, { ...receiptBody, version: manifest.version })
      .expect(409);

    // Closure only with a receipt file, which the database repeats.
    expect(reasonOf((await move(managerS1, manifest, 'close').expect(409)).body)).toBe(
      'receipt_file_required',
    );
    expect(
      await sqlState(() =>
        sqlA(
          `UPDATE waste_manifests SET status = 'CLOSED', status_reason = '',
             status_changed_at = now(), version = version + 1 WHERE id = $1`,
          [manifest.id],
        ),
      ),
    ).toBe('23514');
    const fileId = uuidv7();
    manifest = (
      await upload(
        managerS1,
        `/waste-manifests/${manifest.id}/receipt-files`,
        receipt('ok'),
        fileId,
      ).expect(201)
    ).body as WasteManifestView;
    // A retried upload gives the same manifest back, without a second file.
    manifest = (
      await upload(
        managerS1,
        `/waste-manifests/${manifest.id}/receipt-files`,
        receipt('ok'),
        fileId,
      ).expect(201)
    ).body as WasteManifestView;
    expect(manifest.receiptFiles).toHaveLength(1);
    const receiptFile = manifest.receiptFiles[0];
    if (!receiptFile) throw new Error('no receipt file');
    const link = (
      await http(readerS1)
        .post(`/waste-manifests/${manifest.id}/receipt-files/${receiptFile.id}/download-link`)
        .expect(200)
    ).body as { url: string };
    expect(link.url).toContain('http');
    const [stored2] = await sqlA<{ file_id: string }>(
      `SELECT file_id FROM waste_manifest_files WHERE id = $1`,
      [receiptFile.id],
    );
    await http(tokenA)
      .get(`/files/${stored2?.file_id ?? uuidv7()}`)
      .expect(404);
    expect(
      await sqlState(() =>
        sqlA(`DELETE FROM waste_manifest_files WHERE id = $1`, [receiptFile.id]),
      ),
    ).toBe('23514');

    manifest = (await move(managerS1, manifest, 'close').expect(200)).body as WasteManifestView;
    expect(manifest).toMatchObject({ status: 'CLOSED', availableActions: [], blockers: [] });
    await upload(
      managerS1,
      `/waste-manifests/${manifest.id}/receipt-files`,
      receipt('late'),
    ).expect(409);

    // History and the printed manifest.
    const history = (
      await http(readerS1).get(`/waste-manifests/${manifest.id}/history`).expect(200)
    ).body as WasteManifestHistoryEntry[];
    expect(history.map((entry) => entry.action)).toEqual([
      'waste_manifest.created',
      'waste_manifest.lots_changed',
      'waste_manifest.removed',
      'waste_manifest.receipt_recorded',
      'waste_manifest.receipt_recorded',
      'waste_manifest.received',
      'waste_manifest.receipt_file_added',
      'waste_manifest.receipt_file_link_issued',
      'waste_manifest.closed',
    ]);
    const res = await server()
      .get(`${API}/waste-manifests/${manifest.id}/pdf?locale=fr`)
      .set({ Authorization: `Bearer ${readerS1}` })
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="bordereau-dechets-${manifest.number}.pdf"`,
    );
    const { text } = await pdfText(res.body as Buffer);
    expect(text).toContain('Bordereau d’enlèvement de déchets');
    expect(text).toContain(manifest.number);
    expect(text).toContain('Statut : Clôturé');
    expect(text).toContain('1250,305 kg');
    expect(text).toContain('DÉMO Égouttage pendant le transport');
    expect(text).toContain('DÉMO Collecteur qualifié');
    const [event] = await sqlA<{ actor_user_id: string }>(
      `SELECT actor_user_id FROM audit_events
       WHERE action = 'waste_manifest.pdf_generated' AND resource_id = $1`,
      [manifest.id],
    );
    expect(event?.actor_user_id).toBe(readerS1Account.userId);
    // Listed with its frozen total.
    const listed = (
      await http(readerS1).get(`/waste-manifests?status=CLOSED&pageSize=100`).expect(200)
    ).body as Paginated<WasteManifestSummary>;
    expect(listed.items.find((item) => item.id === manifest.id)).toMatchObject({
      quantity: '1250.305',
      receivedQuantity: '1250.3',
      lotCount: 3,
    });
  });
});
