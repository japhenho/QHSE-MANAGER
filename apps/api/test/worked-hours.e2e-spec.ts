import {
  currentPeriod,
  PERMISSIONS,
  type PermissionKey,
  type WorkedHoursYearView,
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
import { expectPermissionRequired } from './support/endpoint-contract.js';
import { asTenant, sqlState } from './support/tenants.js';

/** Demonstration password of the seeded accounts (test data, not a secret). */
const DEMO_PASSWORD = 'demo-password-hours';
const P = PERMISSIONS;
const BASE = '/api/v1/worked-hours';

/** A month before this one, whatever today is: `back(1)` is last month. */
function back(months: number): string {
  const [year, month] = currentPeriod('Africa/Douala', new Date()).split('-').map(Number) as [
    number,
    number,
  ];
  const index = year * 12 + (month - 1) - months;
  return `${String(Math.floor(index / 12))}-${String((index % 12) + 1).padStart(2, '0')}`;
}
const yearOf = (period: string) => Number(period.slice(0, 4));

interface EntryBody {
  id: string;
  category: string;
  hours: number;
  version: number;
}

/**
 * Worked hours (lot P2-12): entry and correction, months still to come, "not entered"
 * against zero, validation and lock, CSV import all or nothing, scope and other tenant.
 */
describe('Worked hours (lot P2-12)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let tenantA: Pick<Account, 'organization' | 'tenantId'>;
  const site = {} as Record<'S1' | 'S2' | 'S3', string>;
  let qhseA: string;
  let qhseB: string;
  let nobody: string;
  /** Reads and enters hours on S1 only; validates nowhere. */
  let clerkS1: string;
  /** Reads, enters and validates on the whole tenant. */
  let controller: string;

  const server = () => request(app.getHttpServer());
  const call = (token: string) => ({
    get: (url: string) => server().get(`${BASE}${url}`).set('Authorization', `Bearer ${token}`),
    put: (body: object) =>
      server().put(`${BASE}/entries`).set('Authorization', `Bearer ${token}`).send(body),
    validate: (body: object) =>
      server().post(`${BASE}/validations`).set('Authorization', `Bearer ${token}`).send(body),
    import: (content: string) =>
      server().post(`${BASE}/import`).set('Authorization', `Bearer ${token}`).send({ content }),
  });
  const yearView = async (token: string, year: number) =>
    (
      await call(token)
        .get(`?year=${String(year)}`)
        .expect(200)
    ).body as WorkedHoursYearView;
  const periodOf = (view: WorkedHoursYearView, siteId: string, period: string) =>
    view.sites.find((item) => item.siteId === siteId)?.periods.find((p) => p.period === period);
  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, tenantA.tenantId, async () => (await owner.query<T>(sql, values)).rows);
  const auditOf = (action: string) =>
    sqlA<{ metadata: Record<string, unknown> }>(
      'SELECT metadata FROM audit_events WHERE action = $1 ORDER BY occurred_at, id',
      [action],
    );

  async function tokenOf(organization: string, email: string) {
    app.get(RateLimiter).reset();
    const res = await server()
      .post('/api/v1/auth/login')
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
    const account = await addUser(owner, tenantA, `hours-user${String(counter)}`, {
      permissions,
      scope,
    });
    app.get(RateLimiter).reset();
    return (await openSession(app, account)).accessToken;
  }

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
      if (row.code === 'DEMO-S3') site.S3 = row.id;
    }
    app = await createTestApp();
    qhseA = await tokenOf('demo-a', 'qhse@demo-a.example.test');
    qhseB = await tokenOf('demo-b', 'qhse@demo-b.example.test');
    nobody = await tokenWith();
    clerkS1 = await tokenWith([P.WORKED_HOURS_READ, P.WORKED_HOURS_MANAGE], {
      type: 'site',
      id: site.S1,
    });
    controller = await tokenWith([
      P.WORKED_HOURS_READ,
      P.WORKED_HOURS_MANAGE,
      P.WORKED_HOURS_VALIDATE,
    ]);
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  it('the demonstration tenant holds fictitious hours: S3 validated, S1 incomplete', async () => {
    const libreville = (months: number) => {
      const [year, month] = currentPeriod('Africa/Libreville', new Date())
        .split('-')
        .map(Number) as [number, number];
      const index = year * 12 + (month - 1) - months;
      return `${String(Math.floor(index / 12))}-${String((index % 12) + 1).padStart(2, '0')}`;
    };
    const oldest = periodOf(await yearView(qhseA, yearOf(libreville(3))), site.S3, libreville(3));
    expect(oldest?.entries).toHaveLength(2);
    expect(oldest?.validated?.byEmail).toBe('qhse@demo-a.example.test');
    const zero = periodOf(await yearView(qhseA, yearOf(libreville(2))), site.S3, libreville(2));
    expect(zero?.entries.find((item) => item.category === 'CONTRACTORS')?.hours).toBe(0);
    expect(zero?.validated).toBeNull();
    const s1 = periodOf(await yearView(qhseA, yearOf(back(1))), site.S1, back(1));
    expect(s1?.entries.map((item) => item.category)).toEqual(['OWN_STAFF']);
    expect(
      (await auditOf('worked_hours.recorded')).filter(
        (item) => item.metadata['via'] === 'demo-seed',
      ),
    ).toHaveLength(7);
  });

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

  const entry = (overrides: object = {}) => ({
    siteId: site.S1,
    period: back(3),
    category: 'OWN_STAFF',
    hours: 1000,
    version: null,
    ...overrides,
  });

  // ------------------------------------------------------------------ CC-2

  it('CC-2: worked hours routes need worked-hours:read, :manage or :validate', async () => {
    const cases = [
      { method: 'get' as const, url: `${BASE}?year=2026` },
      { method: 'put' as const, url: `${BASE}/entries`, body: entry() },
      { method: 'post' as const, url: `${BASE}/import`, body: { content: 'x' } },
      {
        method: 'post' as const,
        url: `${BASE}/validations`,
        body: { siteId: site.S1, period: back(3) },
      },
    ];
    for (const endpoint of cases) await expectPermissionRequired(app, endpoint, nobody);
    // Entering hours does not validate them.
    await call(clerkS1)
      .validate({ siteId: site.S1, period: back(3) })
      .expect(403);
  });

  // ------------------------------------------------------------------ CC-1

  it('CC-1: a user of another tenant neither sees nor changes the hours of tenant A', async () => {
    await call(qhseA)
      .put(entry({ period: back(10), hours: 4321 }))
      .expect(200);
    const viewB = await yearView(qhseB, yearOf(back(10)));
    expect(JSON.stringify(viewB)).not.toContain(site.S1);
    expect(JSON.stringify(viewB)).not.toContain('4321');
    await expectSameAsUnknownSite(qhseB, site.S1, back(10));
    // B's import of the same site code writes B's own site, never A's.
    await call(qhseB)
      .import(`site;periode;categorie;heures\nDEMO-S1;${back(10)};OWN_STAFF;7\n`)
      .expect(200);
    const rows = await sqlA<{ hours: number }>(
      `SELECT hours FROM worked_hours WHERE site_id = $1 AND period = $2`,
      [site.S1, back(10)],
    );
    expect(rows).toEqual([{ hours: 4321 }]);
  });

  // ------------------------------------------------------------------ scope

  it('scope: a holder of S1 neither sees nor enters nor imports the hours of S2', async () => {
    await call(qhseA)
      .put(entry({ siteId: site.S2, period: back(9), hours: 900 }))
      .expect(200);
    const view = await yearView(clerkS1, yearOf(back(9)));
    expect(view.sites.map((item) => item.siteId)).toEqual([site.S1]);
    expect(view.sites[0]).toMatchObject({ canManage: true, canValidate: false });
    await expectSameAsUnknownSite(clerkS1, site.S2, back(9));
    const refused = await call(clerkS1)
      .import(
        `site;periode;categorie;heures\nDEMO-S1;${back(9)};OWN_STAFF;1\nDEMO-S2;${back(9)};OWN_STAFF;2\n`,
      )
      .expect(422);
    expect(refused.body.details).toEqual({
      reason: 'import_invalid',
      errors: [{ line: 3, reason: 'site' }],
    });
  });

  // ------------------------------------------------------------------ entries

  it('enters, refuses a second first entry, corrects with the version, and keeps one row', async () => {
    const period = back(4);
    const first = (
      await call(clerkS1)
        .put(entry({ period, hours: 1200 }))
        .expect(200)
    ).body as EntryBody;
    expect(first).toMatchObject({ category: 'OWN_STAFF', hours: 1200, version: 1 });
    const again = await call(clerkS1)
      .put(entry({ period, hours: 1300 }))
      .expect(409);
    expect(again.body.details).toEqual({ reason: 'stale_version' });
    const corrected = (
      await call(clerkS1)
        .put(entry({ period, hours: 1250, version: 1 }))
        .expect(200)
    ).body as EntryBody;
    expect(corrected).toMatchObject({ id: first.id, hours: 1250, version: 2 });
    // The same value again changes nothing, not even the version.
    const same = (
      await call(clerkS1)
        .put(entry({ period, hours: 1250, version: 2 }))
        .expect(200)
    ).body as EntryBody;
    expect(same.version).toBe(2);
    await call(clerkS1)
      .put(entry({ period, hours: 1, version: 1 }))
      .expect(409);
    const rows = await sqlA<{ count: string }>(
      'SELECT count(*) FROM worked_hours WHERE site_id = $1 AND period = $2',
      [site.S1, period],
    );
    expect(rows[0]?.count).toBe('1');
    const audit = (await auditOf('worked_hours.recorded')).filter(
      (item) => item.metadata['period'] === period,
    );
    expect(audit.map((item) => [item.metadata['previousHours'], item.metadata['hours']])).toEqual([
      [null, 1200],
      [1200, 1250],
    ]);
  });

  it('refuses negative, fractional and aberrant hours, and months still to come', async () => {
    for (const hours of [-1, 2.5, 5_000_001]) {
      await call(clerkS1).put(entry({ hours })).expect(400);
    }
    const next = currentPeriod('Africa/Douala', new Date(Date.now() + 40 * 86_400_000));
    const future = await call(clerkS1)
      .put(entry({ period: next }))
      .expect(409);
    expect(future.body.details).toEqual({ reason: 'future_period' });
    // The database refuses them too, whoever writes.
    const state = await sqlState(() =>
      sqlA(
        `INSERT INTO worked_hours (id, tenant_id, site_id, period, category, hours, created_by, updated_by)
         SELECT $1, $2, $3, $4, 'OWN_STAFF', 10, id, id FROM users LIMIT 1`,
        [uuidv7(), tenantA.tenantId, site.S1, next],
      ),
    );
    expect(state).toBe('23514');
  });

  it('tells a month without entry from a month at zero hours', async () => {
    const period = back(5);
    await call(clerkS1)
      .put(entry({ period, category: 'CONTRACTORS', hours: 0 }))
      .expect(200);
    const month = periodOf(await yearView(clerkS1, yearOf(period)), site.S1, period);
    expect(month?.entries.map((item) => [item.category, item.hours])).toEqual([['CONTRACTORS', 0]]);
    const empty = periodOf(await yearView(clerkS1, yearOf(back(6))), site.S1, back(6));
    expect(empty?.entries).toEqual([]);
  });

  // ------------------------------------------------------------------ validation

  it('validates a complete month, then locks it: correcting needs :validate and a reason', async () => {
    const period = back(2);
    const target = { siteId: site.S1, period };
    const own = (
      await call(clerkS1)
        .put(entry({ period, hours: 800 }))
        .expect(200)
    ).body as EntryBody;
    const incomplete = await call(controller).validate(target).expect(409);
    expect(incomplete.body.details).toEqual({
      reason: 'period_incomplete',
      missing: ['CONTRACTORS'],
    });
    await call(clerkS1)
      .put(entry({ period, category: 'CONTRACTORS', hours: 0 }))
      .expect(200);
    await call(controller).validate(target).expect(204);
    const again = await call(controller).validate(target).expect(409);
    expect(again.body.details).toEqual({ reason: 'already_validated' });
    const month = periodOf(await yearView(clerkS1, yearOf(period)), site.S1, period);
    expect(month?.validated).toMatchObject({ byEmail: expect.stringContaining('hours-user') });

    const locked = await call(clerkS1)
      .put(entry({ period, hours: 900, version: 1 }))
      .expect(409);
    expect(locked.body.details).toEqual({ reason: 'period_validated' });
    const noReason = await call(controller)
      .put(entry({ period, hours: 900, version: 1 }))
      .expect(400);
    expect(noReason.body.details).toEqual({ reason: 'reason_required' });
    const corrected = (
      await call(controller)
        .put(entry({ period, hours: 900, version: 1, reason: 'Pointage du mois corrigé' }))
        .expect(200)
    ).body as EntryBody;
    expect(corrected).toMatchObject({ id: own.id, hours: 900, version: 2 });
    const audit = await auditOf('worked_hours.corrected');
    expect(audit.at(-1)?.metadata).toMatchObject({
      period,
      previousHours: 800,
      hours: 900,
      reason: 'Pointage du mois corrigé',
    });
    expect((await auditOf('worked_hours.period_validated')).at(-1)?.metadata).toEqual(target);
    // A validation is never undone in the database.
    const state = await sqlState(() =>
      sqlA('DELETE FROM worked_hours_periods WHERE site_id = $1 AND period = $2', [
        site.S1,
        period,
      ]),
    );
    expect(state).toBe('42501');
  });

  it('refuses to validate a month still to come', async () => {
    const next = currentPeriod('Africa/Douala', new Date(Date.now() + 40 * 86_400_000));
    const res = await call(controller).validate({ siteId: site.S1, period: next }).expect(409);
    expect(res.body.details).toEqual({ reason: 'future_period' });
  });

  // ------------------------------------------------------------------ import

  it('imports all or nothing, names the faulty lines, and replays without doubling', async () => {
    const period = back(7);
    const faulty = [
      'Site;Période;Catégorie;Heures',
      `DEMO-S1;${period};Personnel propre;12 000`,
      `DEMO-S1;${period};sous-traitants;-4`,
      `DEMO-S9;${period};OWN_STAFF;10`,
      `DEMO-S1;${back(2)};OWN_STAFF;10`,
    ].join('\r\n');
    const refused = await call(controller).import(faulty).expect(422);
    expect(refused.body.details).toEqual({
      reason: 'import_invalid',
      errors: [
        { line: 3, reason: 'hours' },
        { line: 4, reason: 'site' },
        { line: 5, reason: 'validated_period' },
      ],
    });
    const nothing = await sqlA('SELECT 1 FROM worked_hours WHERE period = $1', [period]);
    expect(nothing).toEqual([]);

    const file = [
      'Site;Période;Catégorie;Heures',
      `DEMO-S1;${period};Personnel propre;12 000`,
      `DEMO-S1;${period};sous-traitants;3 500`,
      `DEMO-S2;${period};OWN_STAFF;640`,
    ].join('\r\n');
    const done = await call(controller).import(file).expect(200);
    expect(done.body).toEqual({ lines: 3, changed: 3, unchanged: 0 });
    const replay = await call(controller).import(file).expect(200);
    expect(replay.body).toEqual({ lines: 3, changed: 0, unchanged: 3 });
    const rows = await sqlA<{ category: string; hours: number; version: number }>(
      `SELECT category, hours, version FROM worked_hours
        WHERE site_id = $1 AND period = $2 ORDER BY category`,
      [site.S1, period],
    );
    expect(rows).toEqual([
      { category: 'OWN_STAFF', hours: 12000, version: 1 },
      { category: 'CONTRACTORS', hours: 3500, version: 1 },
    ]);
    expect((await auditOf('worked_hours.imported')).slice(-2).map((item) => item.metadata)).toEqual(
      [
        { lines: 3, changed: 3, unchanged: 0 },
        { lines: 3, changed: 0, unchanged: 3 },
      ],
    );
  });
});
