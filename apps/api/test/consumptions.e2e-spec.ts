import {
  type ConsumptionEntryView,
  type ConsumptionItemList,
  type ConsumptionItemView,
  type ConsumptionYearView,
  currentPeriod,
  PERMISSIONS,
  type PermissionKey,
} from '@qhse/shared';
import type pg from 'pg';
import request from 'supertest';
import { hashPassword } from '../src/auth/password.service.js';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { uuidv7 } from '../src/tenancy/index.js';
import { seedDemo } from '../src/tenancy/provisioning/seed-demo.js';
import { createTestApp, type TestApp } from './create-test-app.js';
import { type Account, addUser, openSession } from './support/auth.js';
import { createOwnerClient, resetDatabase } from './support/db.js';
import { type EndpointCase, expectPermissionRequired } from './support/endpoint-contract.js';
import { asTenant, sqlState } from './support/tenants.js';

/** Demonstration password of the seeded accounts (test data, not a secret). */
const DEMO_PASSWORD = 'demo-password-consumptions';
const P = PERMISSIONS;
const API = '/api/v1';
const BASE = `${API}/consumptions`;
const CHECK_VIOLATION = '23514';
const INSUFFICIENT_PRIVILEGE = '42501';
/** Time zone of the demonstration site S1. */
const ZONE = 'Africa/Brazzaville';

/** A month before this one on the clocks of S1: `back(1)` is last month. */
function back(months: number): string {
  const [year, month] = currentPeriod(ZONE, new Date()).split('-').map(Number) as [number, number];
  const index = year * 12 + (month - 1) - months;
  return `${String(Math.floor(index / 12))}-${String((index % 12) + 1).padStart(2, '0')}`;
}
const yearOf = (period: string) => Number(period.slice(0, 4));
const labels = (text: string) => ({ fr: `DÉMO ${text}`, en: `DEMO ${text}` });
const reasonOf = (body: unknown) => (body as { details?: { reason?: string } }).details?.reason;

/**
 * Consumptions (lot P4-09): items of the tenant, one cell per site, month and item,
 * "not entered" against zero, validation and lock, CSV import all or nothing, scope and
 * other tenant.
 */
describe('Consumptions (lot P4-09)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let tenantA: Pick<Account, 'organization' | 'tenantId'>;
  const site = {} as Record<'S1' | 'S2', string>;
  const item = {} as Record<'EAU' | 'ELEC' | 'GAZOLE', ConsumptionItemView>;
  let qhseA: string;
  let qhseB: string;
  let nobody: string;
  /** Reads and enters consumptions on S1 only; validates nowhere. */
  let clerkS1: string;
  /** Reads, enters and validates on the whole tenant. */
  let controller: string;
  /** Configures the items, nothing else. */
  let itemManager: string;

  const server = () => request(app.getHttpServer());
  const http = (token: string) => ({
    get: (url: string) => server().get(`${API}${url}`).set('Authorization', `Bearer ${token}`),
    post: (url: string, body: object = {}) =>
      server().post(`${API}${url}`).set('Authorization', `Bearer ${token}`).send(body),
    patch: (url: string, body: object) =>
      server().patch(`${API}${url}`).set('Authorization', `Bearer ${token}`).send(body),
  });
  const call = (token: string) => ({
    put: (body: object) =>
      server().put(`${BASE}/entries`).set('Authorization', `Bearer ${token}`).send(body),
    validate: (body: object) =>
      server().post(`${BASE}/validations`).set('Authorization', `Bearer ${token}`).send(body),
    import: (content: string) =>
      server().post(`${BASE}/import`).set('Authorization', `Bearer ${token}`).send({ content }),
  });
  const yearView = async (token: string, year: number) =>
    (
      await http(token)
        .get(`/consumptions?year=${String(year)}`)
        .expect(200)
    ).body as ConsumptionYearView;
  const periodOf = (view: ConsumptionYearView, siteId: string, period: string) =>
    view.sites.find((entry) => entry.siteId === siteId)?.periods.find((p) => p.period === period);
  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, tenantA.tenantId, async () => (await owner.query<T>(sql, values)).rows);
  const auditOf = (action: string) =>
    sqlA<{ metadata: Record<string, unknown> }>(
      'SELECT metadata FROM audit_events WHERE action = $1 ORDER BY occurred_at, id',
      [action],
    );
  const activeItems = async () =>
    ((await http(controller).get('/consumption-items').expect(200)).body as ConsumptionItemList)
      .items;

  async function tokenOf(organization: string, email: string) {
    app.get(RateLimiter).reset();
    const res = await server()
      .post(`${API}/auth/login`)
      .send({ organization, email, password: DEMO_PASSWORD })
      .expect(200);
    return (res.body as { accessToken: string }).accessToken;
  }
  let counter = 0;
  async function tokenWith(
    permissions?: readonly PermissionKey[],
    scope?: { type: 'site'; id: string },
  ): Promise<string> {
    counter += 1;
    const account = await addUser(owner, tenantA, `consumption-user${String(counter)}`, {
      permissions,
      scope,
    });
    app.get(RateLimiter).reset();
    return (await openSession(app, account)).accessToken;
  }

  const entry = (overrides: object = {}) => ({
    siteId: site.S1,
    period: back(3),
    itemId: item.EAU.id,
    quantity: '100',
    version: null,
    ...overrides,
  });

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    const seed = (slug: string) =>
      seedDemo(owner, { slug, password: DEMO_PASSWORD, nodeEnv: 'test' }, hashPassword);
    const seededA = await seed('demo-a');
    await seed('demo-b');
    tenantA = { organization: 'demo-a', tenantId: seededA.tenant.id };
    for (const row of await sqlA<{ id: string; code: string }>('SELECT id, code FROM sites')) {
      if (row.code === 'DEMO-S1') site.S1 = row.id;
      if (row.code === 'DEMO-S2') site.S2 = row.id;
    }
    app = await createTestApp();
    qhseA = await tokenOf('demo-a', 'qhse@demo-a.example.test');
    qhseB = await tokenOf('demo-b', 'qhse@demo-b.example.test');
    nobody = await tokenWith();
    clerkS1 = await tokenWith([P.CONSUMPTION_READ, P.CONSUMPTION_MANAGE], {
      type: 'site',
      id: site.S1,
    });
    controller = await tokenWith([
      P.CONSUMPTION_READ,
      P.CONSUMPTION_MANAGE,
      P.CONSUMPTION_VALIDATE,
    ]);
    itemManager = await tokenWith([P.CONSUMPTION_ITEM_MANAGE]);
    for (const view of await activeItems()) {
      if (view.code === 'DEMO_EAU') item.EAU = view;
      if (view.code === 'DEMO_ELEC') item.ELEC = view;
      if (view.code === 'DEMO_GAZOLE') item.GAZOLE = view;
    }
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  it('the demonstration tenant holds invented items and two months of S1, the oldest validated', async () => {
    expect((await activeItems()).map((view) => [view.code, view.unit])).toEqual([
      ['DEMO_EAU', 'm3'],
      ['DEMO_ELEC', 'kWh'],
      ['DEMO_GAZOLE', 'L'],
    ]);
    const validated = periodOf(await yearView(qhseA, yearOf(back(2))), site.S1, back(2));
    expect(validated?.entries).toHaveLength(3);
    expect(validated?.validated?.byEmail).toBe('qhse@demo-a.example.test');
    const last = periodOf(await yearView(qhseA, yearOf(back(1))), site.S1, back(1));
    expect(last?.entries.map((cell) => cell.itemId).sort()).toEqual(
      [item.EAU.id, item.ELEC.id].sort(),
    );
    expect(last?.entries.find((cell) => cell.itemId === item.EAU.id)?.quantity).toBe('398');
    expect(last?.validated).toBeNull();
  });

  // ------------------------------------------------------------------ CC-2

  it('CC-2: consumption routes need consumption permissions', async () => {
    const cases: EndpointCase[] = [
      { method: 'get', url: `${BASE}?year=2026` },
      { method: 'put', url: `${BASE}/entries`, body: entry() },
      { method: 'post', url: `${BASE}/import`, body: { content: 'x' } },
      { method: 'post', url: `${BASE}/validations`, body: { siteId: site.S1, period: back(3) } },
      {
        method: 'post',
        url: `${API}/consumption-items`,
        body: { code: 'X_CODE', labels: labels('x'), unit: 'm3' },
      },
      {
        method: 'patch',
        url: `${API}/consumption-items/${item.EAU.id}`,
        body: { version: item.EAU.version, labels: labels('x') },
      },
      { method: 'post', url: `${API}/consumption-items/${item.EAU.id}/archive` },
      { method: 'post', url: `${API}/consumption-items/${item.EAU.id}/restore` },
    ];
    for (const endpoint of cases) await expectPermissionRequired(app, endpoint, nobody);
    // The items are open to any session, filtered: empty for whoever holds nothing.
    await server().get(`${API}/consumption-items`).expect(401);
    expect((await http(nobody).get('/consumption-items').expect(200)).body).toEqual({
      items: [],
      canManage: false,
    });
    const read = (await http(clerkS1).get('/consumption-items').expect(200))
      .body as ConsumptionItemList;
    expect(read).toMatchObject({ canManage: false });
    expect(read.items).toHaveLength(3);
    // Items are configured on the whole tenant only; entering does not configure them.
    await http(clerkS1)
      .post('/consumption-items', { code: 'SCOPED', labels: labels('x'), unit: 'm3' })
      .expect(403);
    // An item manager configures them and reads no consumption.
    expect(
      ((await http(itemManager).get('/consumption-items').expect(200)).body as ConsumptionItemList)
        .canManage,
    ).toBe(true);
    await http(itemManager).get('/consumptions?year=2026').expect(403);
    // Entering does not validate.
    await call(clerkS1)
      .validate({ siteId: site.S1, period: back(3) })
      .expect(403);
  });

  // ------------------------------------------------------------------ CC-1

  /** Entering on this site answers as for a site that does not exist (404, same body). */
  async function expectSameAsUnknownSite(token: string, siteId: string, period: string) {
    const strip = (body: Record<string, unknown>) => ({ ...body, requestId: undefined });
    const unknown = uuidv7();
    const foreign = await call(token).put(entry({ siteId, period })).expect(404);
    const missing = await call(token)
      .put(entry({ siteId: unknown, period }))
      .expect(404);
    expect(strip(foreign.body)).toEqual(strip(missing.body));
    expect(foreign.body).toMatchObject({ code: 'NOT_FOUND' });
    const target = await call(token).validate({ siteId, period });
    const none = await call(token).validate({ siteId: unknown, period });
    expect([target.status, strip(target.body)]).toEqual([none.status, strip(none.body)]);
  }

  it('CC-1: a user of another tenant neither sees nor changes the consumptions of tenant A', async () => {
    await call(qhseA)
      .put(entry({ period: back(10), quantity: '4321.5' }))
      .expect(200);
    const viewB = await yearView(qhseB, yearOf(back(10)));
    expect(JSON.stringify(viewB)).not.toContain(site.S1);
    expect(JSON.stringify(viewB)).not.toContain(item.EAU.id);
    expect(JSON.stringify(viewB)).not.toContain('4321.5');
    // B's item of the same code is its own; A's item is unknown to B.
    const itemsB = (await http(qhseB).get('/consumption-items').expect(200))
      .body as ConsumptionItemList;
    expect(itemsB.items.map((view) => view.id)).not.toContain(item.EAU.id);
    await http(qhseB)
      .patch(`/consumption-items/${item.EAU.id}`, { version: 1, labels: labels('x') })
      .expect(404);
    await http(qhseB).post(`/consumption-items/${item.EAU.id}/archive`).expect(404);
    // A's item on B's own site answers as an unknown item.
    const bSite = viewB.sites[0]?.siteId ?? '';
    await call(qhseB)
      .put(entry({ siteId: bSite, period: back(10) }))
      .expect(404);
    await expectSameAsUnknownSite(qhseB, site.S1, back(10));
    // B's import of the same codes writes B's own site, never A's.
    await call(qhseB)
      .import(`site;periode;poste;quantite\nDEMO-S1;${back(10)};DEMO_EAU;7\n`)
      .expect(200);
    const rows = await sqlA<{ quantity: string }>(
      'SELECT quantity::text FROM consumptions WHERE site_id = $1 AND period = $2',
      [site.S1, back(10)],
    );
    expect(rows).toEqual([{ quantity: '4321.500' }]);
  });

  // ------------------------------------------------------------------ scope

  it('scope: a holder of S1 neither sees nor enters nor imports the consumptions of S2', async () => {
    await call(qhseA)
      .put(entry({ siteId: site.S2, period: back(9), quantity: '900' }))
      .expect(200);
    const view = await yearView(clerkS1, yearOf(back(9)));
    expect(view.sites.map((entry) => entry.siteId)).toEqual([site.S1]);
    expect(view.sites[0]).toMatchObject({ canManage: true, canValidate: false });
    expect(JSON.stringify(view)).not.toContain('"900"');
    await expectSameAsUnknownSite(clerkS1, site.S2, back(9));
    const refused = await call(clerkS1)
      .import(
        `site;periode;poste;quantite\nDEMO-S1;${back(9)};DEMO_EAU;1\nDEMO-S2;${back(9)};DEMO_EAU;2\n`,
      )
      .expect(422);
    expect(refused.body.details).toEqual({
      reason: 'import_invalid',
      errors: [{ line: 3, reason: 'site' }],
    });
  });

  // ------------------------------------------------------------------ items

  it('an item code is unique; code and unit never change; an archived item takes no new cell', async () => {
    const created = (
      await http(itemManager)
        .post('/consumption-items', { code: 'DEMO_GAZ', labels: labels('Gaz'), unit: 'Nm3' })
        .expect(201)
    ).body as ConsumptionItemView;
    const taken = await http(itemManager)
      .post('/consumption-items', { code: 'DEMO_GAZ', labels: labels('x'), unit: 'm3' })
      .expect(409);
    expect(reasonOf(taken.body)).toBe('item_code_taken');
    const renamed = (
      await http(itemManager)
        .patch(`/consumption-items/${created.id}`, {
          version: created.version,
          labels: labels('Gaz naturel (exemple)'),
        })
        .expect(200)
    ).body as ConsumptionItemView;
    expect(renamed).toMatchObject({ unit: 'Nm3', labels: labels('Gaz naturel (exemple)') });
    await http(itemManager)
      .patch(`/consumption-items/${created.id}`, { version: renamed.version, unit: 'L' })
      .expect(400);
    expect(
      await sqlState(() =>
        sqlA(`UPDATE consumption_items SET unit = 'L' WHERE id = $1`, [created.id]),
      ),
    ).toBe(CHECK_VIOLATION);
    expect(
      await sqlState(() => sqlA('DELETE FROM consumption_items WHERE id = $1', [created.id])),
    ).toBe(CHECK_VIOLATION);
    // A cell entered while active stays correctable once the item is archived.
    const cell = (
      await call(controller)
        .put(entry({ itemId: created.id, period: back(8), quantity: '12' }))
        .expect(200)
    ).body as ConsumptionEntryView;
    await http(itemManager).post(`/consumption-items/${created.id}/archive`).expect(200);
    const archived = await call(controller)
      .put(entry({ itemId: created.id, period: back(7), quantity: '1' }))
      .expect(409);
    expect(reasonOf(archived.body)).toBe('item_archived');
    expect(
      await sqlState(() =>
        sqlA(
          `INSERT INTO consumptions (id, tenant_id, site_id, period, item_id, quantity, created_by, updated_by)
           SELECT $1, $2, $3, $4, $5, 1, id, id FROM users LIMIT 1`,
          [uuidv7(), tenantA.tenantId, site.S1, back(7), created.id],
        ),
      ),
    ).toBe(CHECK_VIOLATION);
    await call(controller)
      .put(entry({ itemId: created.id, period: back(8), quantity: '13', version: cell.version }))
      .expect(200);
    // The archived item is still shown in a year where it holds a cell.
    const view = await yearView(controller, yearOf(back(8)));
    expect(view.items.map((entry) => entry.code)).toContain('DEMO_GAZ');
    expect((await auditOf('consumption_item.updated')).at(-1)?.metadata).toMatchObject({
      code: 'DEMO_GAZ',
      fields: 'labels',
    });
    expect((await activeItems()).map((view) => view.code)).not.toContain('DEMO_GAZ');
  });

  // ------------------------------------------------------------------ entries

  it('enters, refuses a second first entry, corrects with the version, and keeps one row', async () => {
    const period = back(4);
    const first = (
      await call(clerkS1)
        .put(entry({ period, quantity: '1200.250' }))
        .expect(200)
    ).body as ConsumptionEntryView;
    expect(first).toMatchObject({ itemId: item.EAU.id, quantity: '1200.25', version: 1 });
    const again = await call(clerkS1)
      .put(entry({ period, quantity: '1300' }))
      .expect(409);
    expect(again.body.details).toEqual({ reason: 'stale_version' });
    const corrected = (
      await call(clerkS1)
        .put(entry({ period, quantity: '1250', version: 1 }))
        .expect(200)
    ).body as ConsumptionEntryView;
    expect(corrected).toMatchObject({ id: first.id, quantity: '1250', version: 2 });
    // The same quantity again, however written, changes nothing, not even the version.
    const same = (
      await call(clerkS1)
        .put(entry({ period, quantity: '1250.000', version: 2 }))
        .expect(200)
    ).body as ConsumptionEntryView;
    expect(same.version).toBe(2);
    await call(clerkS1)
      .put(entry({ period, quantity: '1', version: 1 }))
      .expect(409);
    const rows = await sqlA<{ count: string }>(
      'SELECT count(*) FROM consumptions WHERE site_id = $1 AND period = $2',
      [site.S1, period],
    );
    expect(rows[0]?.count).toBe('1');
    const audit = (await auditOf('consumption.recorded')).filter(
      (event) => event.metadata['period'] === period,
    );
    expect(
      audit.map((event) => [event.metadata['previousQuantity'], event.metadata['quantity']]),
    ).toEqual([
      [null, '1200.25'],
      ['1200.25', '1250'],
    ]);
    // A cell is never erased, whoever writes.
    expect(await sqlState(() => sqlA('DELETE FROM consumptions WHERE id = $1', [first.id]))).toBe(
      INSUFFICIENT_PRIVILEGE,
    );
  });

  it('refuses negative and too precise quantities, unknown items and months still to come', async () => {
    for (const quantity of ['-1', '2.5555', 'abc', '']) {
      await call(clerkS1).put(entry({ quantity })).expect(400);
    }
    await call(clerkS1)
      .put(entry({ itemId: uuidv7() }))
      .expect(404);
    const next = currentPeriod(ZONE, new Date(Date.now() + 40 * 86_400_000));
    const future = await call(clerkS1)
      .put(entry({ period: next }))
      .expect(409);
    expect(future.body.details).toEqual({ reason: 'future_period' });
    // The database refuses them too, whoever writes.
    const state = await sqlState(() =>
      sqlA(
        `INSERT INTO consumptions (id, tenant_id, site_id, period, item_id, quantity, created_by, updated_by)
         SELECT $1, $2, $3, $4, $5, 10, id, id FROM users LIMIT 1`,
        [uuidv7(), tenantA.tenantId, site.S1, next, item.EAU.id],
      ),
    );
    expect(state).toBe(CHECK_VIOLATION);
  });

  it('tells a month without entry from a month at zero', async () => {
    const period = back(5);
    await call(clerkS1)
      .put(entry({ period, itemId: item.GAZOLE.id, quantity: '0' }))
      .expect(200);
    const month = periodOf(await yearView(clerkS1, yearOf(period)), site.S1, period);
    expect(month?.entries.map((cell) => [cell.itemId, cell.quantity])).toEqual([
      [item.GAZOLE.id, '0'],
    ]);
    const empty = periodOf(await yearView(clerkS1, yearOf(back(6))), site.S1, back(6));
    expect(empty?.entries).toEqual([]);
  });

  // ------------------------------------------------------------------ validation

  it('validates a complete month, then locks it: correcting needs :validate and a reason', async () => {
    const period = back(11);
    const target = { siteId: site.S1, period };
    const active = await activeItems();
    const own = (
      await call(clerkS1)
        .put(entry({ period, quantity: '800' }))
        .expect(200)
    ).body as ConsumptionEntryView;
    const incomplete = await call(controller).validate(target).expect(409);
    expect(incomplete.body.details).toEqual({
      reason: 'period_incomplete',
      missing: active.filter((view) => view.id !== item.EAU.id).map((view) => view.id),
    });
    for (const view of active.filter((candidate) => candidate.id !== item.EAU.id)) {
      await call(clerkS1)
        .put(entry({ period, itemId: view.id, quantity: '0' }))
        .expect(200);
    }
    await call(controller).validate(target).expect(204);
    const again = await call(controller).validate(target).expect(409);
    expect(again.body.details).toEqual({ reason: 'already_validated' });
    const month = periodOf(await yearView(clerkS1, yearOf(period)), site.S1, period);
    expect(month?.validated).toMatchObject({
      byEmail: expect.stringContaining('consumption-user'),
    });

    const locked = await call(clerkS1)
      .put(entry({ period, quantity: '900', version: 1 }))
      .expect(409);
    expect(locked.body.details).toEqual({ reason: 'period_validated' });
    const noReason = await call(controller)
      .put(entry({ period, quantity: '900', version: 1 }))
      .expect(400);
    expect(noReason.body.details).toEqual({ reason: 'reason_required' });
    const corrected = (
      await call(controller)
        .put(entry({ period, quantity: '900', version: 1, reason: 'Relevé du compteur corrigé' }))
        .expect(200)
    ).body as ConsumptionEntryView;
    expect(corrected).toMatchObject({ id: own.id, quantity: '900', version: 2 });
    expect((await auditOf('consumption.corrected')).at(-1)?.metadata).toMatchObject({
      period,
      previousQuantity: '800',
      quantity: '900',
      reason: 'Relevé du compteur corrigé',
    });
    expect((await auditOf('consumption.period_validated')).at(-1)?.metadata).toEqual(target);
    // A validation is never undone in the database.
    expect(
      await sqlState(() =>
        sqlA('DELETE FROM consumption_periods WHERE site_id = $1 AND period = $2', [
          site.S1,
          period,
        ]),
      ),
    ).toBe(INSUFFICIENT_PRIVILEGE);
    // A month still to come is never validated.
    const next = currentPeriod(ZONE, new Date(Date.now() + 40 * 86_400_000));
    const future = await call(controller).validate({ siteId: site.S1, period: next }).expect(409);
    expect(future.body.details).toEqual({ reason: 'future_period' });
  });

  // ------------------------------------------------------------------ import

  it('imports all or nothing, names the faulty lines, and replays without doubling', async () => {
    const period = back(12);
    const faulty = [
      'Site;Période;Poste;Quantité',
      `DEMO-S1;${period};DEMO_EAU;1 250,5`,
      `DEMO-S1;${period};DEMO_ELEC;-4`,
      `DEMO-S9;${period};DEMO_EAU;10`,
      `DEMO-S1;${period};DEMO_INCONNU;10`,
      `DEMO-S1;${back(11)};DEMO_ELEC;10`,
    ].join('\r\n');
    const refused = await call(controller).import(faulty).expect(422);
    expect(refused.body.details).toEqual({
      reason: 'import_invalid',
      errors: [
        { line: 3, reason: 'quantity' },
        { line: 4, reason: 'site' },
        { line: 5, reason: 'item' },
        { line: 6, reason: 'validated_period' },
      ],
    });
    expect(await sqlA('SELECT 1 FROM consumptions WHERE period = $1', [period])).toEqual([]);

    const file = [
      'Site;Période;Poste;Quantité',
      `DEMO-S1;${period};demo_eau;1 250,5`,
      `DEMO-S1;${period};DEMO_ELEC;18 000`,
      `DEMO-S2;${period};DEMO_GAZOLE;640`,
    ].join('\r\n');
    const done = await call(controller).import(file).expect(200);
    expect(done.body).toEqual({ lines: 3, changed: 3, unchanged: 0 });
    const replay = await call(controller).import(file).expect(200);
    expect(replay.body).toEqual({ lines: 3, changed: 0, unchanged: 3 });
    const rows = await sqlA<{ code: string; quantity: string; version: number }>(
      `SELECT i.code, c.quantity::text, c.version FROM consumptions c
         JOIN consumption_items i ON i.id = c.item_id
        WHERE c.site_id = $1 AND c.period = $2 ORDER BY i.code`,
      [site.S1, period],
    );
    expect(rows).toEqual([
      { code: 'DEMO_EAU', quantity: '1250.500', version: 1 },
      { code: 'DEMO_ELEC', quantity: '18000.000', version: 1 },
    ]);
    expect(
      (await auditOf('consumption.imported')).slice(-2).map((event) => event.metadata),
    ).toEqual([
      { lines: 3, changed: 3, unchanged: 0 },
      { lines: 3, changed: 0, unchanged: 3 },
    ]);
  });
});
