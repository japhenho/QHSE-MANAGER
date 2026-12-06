import { jest } from '@jest/globals';
import { type DashboardView, PERMISSIONS, type PermissionKey } from '@qhse/shared';
import type pg from 'pg';
import request from 'supertest';
import { hashPassword } from '../src/auth/password.service.js';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { CapaService } from '../src/capa/capa.service.js';
import { IncidentsService } from '../src/incidents/incidents.service.js';
import { InspectionsService } from '../src/inspections/inspections.service.js';
import { KpiService } from '../src/kpi/kpi.service.js';
import { uuidv7 } from '../src/tenancy/index.js';
import { seedDemo } from '../src/tenancy/provisioning/seed-demo.js';
import { createTestApp, type TestApp } from './create-test-app.js';
import { type Account, addUser, grantPermissions, openSession } from './support/auth.js';
import { createOwnerClient, resetDatabase } from './support/db.js';
import { asTenant } from './support/tenants.js';

/** Demonstration password of the seeded accounts (test data, not a secret). */
const DEMO_PASSWORD = 'demo-password-dashboard';
const P = PERMISSIONS;
const URL = '/api/v1/dashboard';
const PERIOD = 'from=2025-01&to=2025-03';
const WIDGETS = [
  'indicators',
  'incidentsToProcess',
  'overdueActions',
  'myActions',
  'overdueInspections',
  'myInspections',
] as const;

/**
 * The dashboard (lot P2-14). Each widget is the answer of a domain's own list, with that
 * domain's scope; a widget whose permission is not held anywhere is neither computed nor
 * sent. The test writes, on S1 and S2 of tenant A, a submitted incident, an overdue action
 * and an overdue inspection, all owned by the account `worker` (S1) or `other` (S2).
 */
describe('Dashboard (lot P2-14)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let tenantA: Pick<Account, 'organization' | 'tenantId'>;
  const site = {} as Record<'S1' | 'S2', string>;
  const record = {} as Record<
    'incidentS1' | 'incidentS2' | 'actionS1' | 'actionS2' | 'inspectionS1' | 'inspectionS2',
    string
  >;
  let qhseA: string;
  let qhseB: string;
  let worker: Account;

  const server = () => request(app.getHttpServer());
  const dashboard = async (token: string, query = PERIOD) =>
    (await server().get(`${URL}?${query}`).set('Authorization', `Bearer ${token}`).expect(200))
      .body as DashboardView;
  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, tenantA.tenantId, async () => (await owner.query<T>(sql, values)).rows);

  async function tokenOf(organization: string, email: string) {
    app.get(RateLimiter).reset();
    const res = await server()
      .post('/api/v1/auth/login')
      .send({ organization, email, password: DEMO_PASSWORD })
      .expect(200);
    return (res.body as { accessToken: string }).accessToken;
  }
  let counter = 0;
  async function accountWith(
    grants: { permissions: readonly PermissionKey[]; siteId?: string }[],
  ): Promise<Account> {
    counter += 1;
    const account = await addUser(owner, tenantA, `dashboard-user${String(counter)}`);
    for (const grant of grants) {
      await grantPermissions(
        owner,
        account,
        grant.permissions,
        grant.siteId ? { type: 'site', id: grant.siteId } : undefined,
      );
    }
    return account;
  }
  async function tokenFor(account: Account) {
    app.get(RateLimiter).reset();
    return (await openSession(app, account)).accessToken;
  }
  const tokenWith = async (grants: { permissions: readonly PermissionKey[]; siteId?: string }[]) =>
    tokenFor(await accountWith(grants));

  // ------------------------------------------------------------------ data

  async function incident(siteId: string, number: string, reporter: string) {
    const id = uuidv7();
    await sqlA(
      `INSERT INTO incidents (id, tenant_id, number, status, site_id, occurred_at, event_type_id,
         severity_id, title, description, reported_by, submitted_at, created_at)
       SELECT $1, $2, $3, 'SUBMITTED', $4, '2025-02-10T08:00:00Z',
         (SELECT id FROM incident_classification_values
           WHERE kind = 'EVENT_TYPE' AND code = 'ACCIDENT' AND site_id IS NULL),
         (SELECT id FROM incident_classification_values
           WHERE kind = 'SEVERITY' AND code = 'MINOR' AND site_id IS NULL),
         'DÉMO Incident du tableau de bord', 'DÉMO Description de test', $5,
         '2020-01-01T08:00:00Z', '2020-01-01T08:00:00Z'`,
      [id, tenantA.tenantId, number, siteId, reporter],
    );
    return id;
  }
  async function action(siteId: string, number: string, ownerId: string) {
    const id = uuidv7();
    await sqlA(
      `INSERT INTO capa_actions (id, tenant_id, number, type, priority, title, site_id, owner_id,
         due_date, created_by)
       VALUES ($1, $2, $3, 'CORRECTIVE', 'MEDIUM', 'DÉMO Action du tableau de bord', $4, $5,
         '2020-01-10', $5)`,
      [id, tenantA.tenantId, number, siteId, ownerId],
    );
    return id;
  }
  async function inspection(siteId: string, number: string, inspectorId: string) {
    const id = uuidv7();
    await sqlA(
      `INSERT INTO inspections (id, tenant_id, number, site_id, template_id, inspector_id,
         planned_date, created_by)
       SELECT $1, $2, $3, $4, (SELECT id FROM checklist_templates LIMIT 1), $5, '2020-01-05', $5`,
      [id, tenantA.tenantId, number, siteId, inspectorId],
    );
    return id;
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
    }
    app = await createTestApp();
    qhseA = await tokenOf('demo-a', 'qhse@demo-a.example.test');
    qhseB = await tokenOf('demo-b', 'qhse@demo-b.example.test');
    const everything = [P.KPI_READ, P.INCIDENT_READ, P.CAPA_READ, P.INSPECTION_READ];
    worker = await accountWith([{ permissions: everything, siteId: site.S1 }]);
    const other = await accountWith([{ permissions: everything, siteId: site.S2 }]);
    // Dated 2020, the oldest of the tenant: first in every list, whatever the seed holds.
    record.incidentS1 = await incident(site.S1, 'DASH-INC-1', worker.userId);
    record.incidentS2 = await incident(site.S2, 'DASH-INC-2', other.userId);
    record.actionS1 = await action(site.S1, 'DASH-ACT-1', worker.userId);
    record.actionS2 = await action(site.S2, 'DASH-ACT-2', other.userId);
    record.inspectionS1 = await inspection(site.S1, 'DASH-INS-1', worker.userId);
    record.inspectionS2 = await inspection(site.S2, 'DASH-INS-2', other.userId);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  it('gives the holder of every permission each widget, read through the lists of the domains', async () => {
    const view = await dashboard(qhseA);
    expect(Object.keys(view).sort()).toEqual(['from', 'sites', 'to', ...WIDGETS].sort());
    expect(view).toMatchObject({ from: '2025-01', to: '2025-03' });
    // Each list says the same as the list of its domain, with the same filters.
    const total = async (path: string) =>
      (
        (await server().get(path).set('Authorization', `Bearer ${qhseA}`).expect(200)).body as {
          total: number;
        }
      ).total;
    expect(view.incidentsToProcess?.total).toBe(await total('/api/v1/incidents?status=SUBMITTED'));
    expect(view.overdueActions?.total).toBe(await total('/api/v1/capa?overdue=true'));
    expect(view.overdueInspections?.total).toBe(await total('/api/v1/inspections?overdue=true'));
    for (const list of [view.incidentsToProcess, view.overdueActions, view.overdueInspections]) {
      expect(list?.items.length).toBeLessThanOrEqual(5);
    }
    // The oldest first: the records of 2020.
    expect(view.incidentsToProcess?.items.slice(0, 2).map((item) => item.number)).toEqual(
      expect.arrayContaining(['DASH-INC-1', 'DASH-INC-2']),
    );
    expect(view.overdueActions?.items[0]).toMatchObject({
      title: 'DÉMO Action du tableau de bord',
      status: 'OPEN',
      date: '2020-01-10',
      timeZone: 'Africa/Brazzaville',
    });
    // The indicators of the tenant, computed on the period.
    expect(view.indicators?.map((item) => item.code)).toEqual(
      expect.arrayContaining(['DEMO-TF', 'DEMO-NEARMISS']),
    );
    for (const item of view.indicators ?? []) {
      expect(item.period).toEqual({ from: '2025-01', to: '2025-03' });
      expect(item.months.map((month) => month.period)).toEqual(['2025-01', '2025-02', '2025-03']);
    }
  });

  it('my lists hold what the caller owns or performs, still to do', async () => {
    const view = await dashboard(await tokenFor(worker));
    expect(view.myActions?.items.map((item) => item.id)).toEqual([record.actionS1]);
    expect(view.myInspections?.items.map((item) => item.id)).toEqual([record.inspectionS1]);
    expect(view.myInspections?.items[0]).toMatchObject({ date: '2020-01-05', status: 'PLANNED' });
    // Done, an action leaves "my actions" (only open or in progress actions are listed).
    const done = await action(site.S1, 'DASH-ACT-3', worker.userId);
    expect((await dashboard(await tokenFor(worker))).myActions?.total).toBe(2);
    await sqlA(`UPDATE capa_actions SET status = 'IN_PROGRESS', started_at = now() WHERE id = $1`, [
      done,
    ]);
    await sqlA(`UPDATE capa_actions SET status = 'COMPLETED', completed_at = now() WHERE id = $1`, [
      done,
    ]);
    const after = await dashboard(await tokenFor(worker));
    expect(after.myActions?.items.map((item) => item.id)).toEqual([record.actionS1]);
  });

  // ------------------------------------------------------------------ CC-2

  it('CC-2: a widget whose permission is not held is neither sent nor computed', async () => {
    await server().get(`${URL}?${PERIOD}`).expect(401);
    const spies = {
      kpi: jest.spyOn(app.get(KpiService), 'results'),
      incidents: jest.spyOn(app.get(IncidentsService), 'list'),
      capa: jest.spyOn(app.get(CapaService), 'list'),
      inspections: jest.spyOn(app.get(InspectionsService), 'list'),
    };
    const reset = () => Object.values(spies).forEach((spy) => spy.mockClear());
    const called = () =>
      Object.entries(spies)
        .filter(([, spy]) => spy.mock.calls.length > 0)
        .map(([name]) => name)
        .sort();

    // No role at all: an empty dashboard, nothing computed.
    const nobody = await dashboard(await tokenWith([]));
    expect(nobody).toEqual({ from: '2025-01', to: '2025-03', sites: [] });
    expect(called()).toEqual([]);

    // One permission, one domain read.
    for (const [permission, keys, domain] of [
      [P.KPI_READ, ['indicators'], 'kpi'],
      [P.INCIDENT_READ, ['incidentsToProcess'], 'incidents'],
      [P.CAPA_READ, ['myActions', 'overdueActions'], 'capa'],
      [P.INSPECTION_READ, ['myInspections', 'overdueInspections'], 'inspections'],
    ] as const) {
      const token = await tokenWith([{ permissions: [permission] }]);
      reset();
      const view = await dashboard(token);
      expect(Object.keys(view).sort()).toEqual(['from', 'sites', 'to', ...keys].sort());
      expect(called()).toEqual([domain]);
    }
    // A permission that is no widget's adds none.
    const other = await dashboard(await tokenWith([{ permissions: [P.RISK_READ] }]));
    expect(Object.keys(other).sort()).toEqual(['from', 'sites', 'to']);

    // The period is validated like the indicators'.
    for (const query of ['', 'from=2025-03&to=2025-01', 'from=2023-01&to=2025-03', 'from=x&to=y']) {
      await server().get(`${URL}?${query}`).set('Authorization', `Bearer ${qhseA}`).expect(400);
    }
  });

  // ------------------------------------------------------------------ CC-1

  it('CC-1: a user of another tenant sees none of tenant A on the dashboard, and its sites answer as unknown', async () => {
    const view = await dashboard(qhseB);
    const text = JSON.stringify(view);
    for (const id of [site.S1, site.S2, ...Object.values(record)]) {
      expect(text).not.toContain(id);
    }
    const strip = (body: Record<string, unknown>) => ({ ...body, requestId: undefined });
    const foreign = await server()
      .get(`${URL}?${PERIOD}&siteId=${site.S1}`)
      .set('Authorization', `Bearer ${qhseB}`)
      .expect(404);
    const unknown = await server()
      .get(`${URL}?${PERIOD}&siteId=${uuidv7()}`)
      .set('Authorization', `Bearer ${qhseB}`)
      .expect(404);
    expect(strip(foreign.body)).toEqual(strip(unknown.body));
  });

  // ------------------------------------------------------------------ scope

  it('scope: a holder of S1 sees only S1 in every widget, and S2 answers as an unknown site', async () => {
    const token = await tokenWith([
      {
        permissions: [P.KPI_READ, P.INCIDENT_READ, P.CAPA_READ, P.INSPECTION_READ],
        siteId: site.S1,
      },
    ]);
    const view = await dashboard(token);
    expect(view.sites.map((item) => item.id)).toEqual([site.S1]);
    const [s1] = view.sites;
    for (const key of WIDGETS.filter((item) => item !== 'indicators')) {
      for (const item of view[key]?.items ?? []) expect(item.siteName).toBe(s1?.name);
    }
    const ids = WIDGETS.flatMap((key) =>
      key === 'indicators' ? [] : (view[key]?.items ?? []).map((item) => item.id),
    );
    expect(ids).toEqual(
      expect.arrayContaining([record.incidentS1, record.actionS1, record.inspectionS1]),
    );
    for (const id of [record.incidentS2, record.actionS2, record.inspectionS2]) {
      expect(ids).not.toContain(id);
    }
    for (const indicator of view.indicators ?? []) expect(indicator.siteIds).toEqual([site.S1]);
    await server()
      .get(`${URL}?${PERIOD}&siteId=${site.S2}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(404);

    // Indicators on S1, incidents on the whole tenant: S2 may be chosen; it narrows the
    // incidents, and the indicators, measured on no site, are not computable.
    const mixed = await tokenWith([
      { permissions: [P.KPI_READ], siteId: site.S1 },
      { permissions: [P.INCIDENT_READ] },
    ]);
    const onS2 = await dashboard(mixed, `${PERIOD}&siteId=${site.S2}`);
    expect(onS2.incidentsToProcess?.items.map((item) => item.id)).toContain(record.incidentS2);
    expect(onS2.incidentsToProcess?.items.map((item) => item.id)).not.toContain(record.incidentS1);
    for (const indicator of onS2.indicators ?? []) {
      expect(indicator).toMatchObject({ siteIds: [], value: null, months: [] });
      expect(indicator.reason === 'no_site' || indicator.reason === 'no_version').toBe(true);
    }
  });
});
