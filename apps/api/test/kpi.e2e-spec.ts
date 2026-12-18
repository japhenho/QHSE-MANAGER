import {
  type KpiDefinitionContent,
  type KpiDefinitionView,
  type KpiRecordsView,
  type KpiResult,
  type KpiResultsView,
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
import { type Account, addUser, grantPermissions, openSession } from './support/auth.js';
import { createOwnerClient, resetDatabase } from './support/db.js';
import {
  expectInvisibleAcrossTenants,
  expectPermissionRequired,
} from './support/endpoint-contract.js';
import { asTenant, sqlState } from './support/tenants.js';

/** Demonstration password of the seeded accounts (test data, not a secret). */
const DEMO_PASSWORD = 'demo-password-kpi';
const P = PERMISSIONS;
const BASE = '/api/v1/kpi';

const RATE: KpiDefinitionContent = {
  name: { fr: 'DÉMO Taux de fréquence des accidents', en: 'DEMO Accident frequency rate' },
  unit: { fr: 'par million d’heures', en: 'per million hours' },
  kind: 'LAGGING',
  formula: 'RATE',
  numerator: { source: 'INCIDENTS', eventTypes: ['ACCIDENT'], severities: [] },
  denominator: { source: 'WORKED_HOURS', population: 'ALL' },
  factor: 1_000_000,
  decimals: 2,
};
const ACTIONS_ON_TIME: KpiDefinitionContent = {
  name: { fr: 'DÉMO Actions réalisées à temps', en: 'DEMO Actions completed on time' },
  unit: { fr: '%', en: '%' },
  kind: 'LEADING',
  formula: 'PERCENTAGE',
  numerator: { source: 'ACTIONS_DUE', completedOnTime: true },
  denominator: { source: 'ACTIONS_DUE', completedOnTime: false },
  factor: null,
  decimals: 1,
};
const INSPECTIONS_DONE: KpiDefinitionContent = {
  name: { fr: 'DÉMO Inspections réalisées', en: 'DEMO Inspections completed' },
  unit: { fr: '%', en: '%' },
  kind: 'LEADING',
  formula: 'PERCENTAGE',
  numerator: { source: 'INSPECTIONS_PLANNED', completed: true },
  denominator: { source: 'INSPECTIONS_PLANNED', completed: false },
  factor: null,
  decimals: 1,
};

/**
 * Indicators (lot P2-13). Every expected value below is computed by hand from the data
 * the test writes, on the months 2025-01 to 2025-05, where the demonstration tenant holds
 * nothing. Sites S1 and S2 are on Africa/Brazzaville (UTC+1).
 *
 * Site S1:
 * - accidents (submitted, not rejected, by their site's calendar): 2024-12-31T23:30Z is
 *   2025-01-01 local (January), 2025-02-10, 2025-03-15; 2025-03-31T23:30Z is April
 *   local, out. Not counted: a draft, a rejected one, a near miss, an accident qualified
 *   as a near miss. January–March: 3; January–February: 2.
 * - hours: January 80 000 + 20 000, February 80 000 + 20 000, March 40 000 + 10 000:
 *   250 000 over January–March, 200 000 over January–February. May: 0 + 0.
 *   - rate per 1 000 000 h, January–March: 3 × 1 000 000 ÷ 250 000 = 12;
 *   - the same per 200 000 h: 3 × 200 000 ÷ 250 000 = 2.4;
 *   - January–February per 1 000 000 h: 2 × 1 000 000 ÷ 200 000 = 10.
 * - actions due in February: two completed on or before their due date, one completed
 *   late, one open, one cancelled (out): 2 ÷ 4 = 50 %.
 * - inspections planned in February: two, none completed: 0 ÷ 2 = 0 %; none planned in
 *   January: not computable (denominator zero).
 * Site S2: two accidents in February, no hours.
 */
describe('Indicators (lot P2-13)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let tenantA: Pick<Account, 'organization' | 'tenantId'>;
  const site = {} as Record<'S1' | 'S2' | 'S3', string>;
  let qhseA: string;
  let qhseB: string;
  let nobody: string;
  /** Reads indicators on S1 only. */
  let readerS1: string;
  /** Reads indicators on the whole tenant, manages none. */
  let reader: string;
  let userA: string;

  const server = () => request(app.getHttpServer());
  const as = (token: string) => ({
    get: (url: string) => server().get(`${BASE}${url}`).set('Authorization', `Bearer ${token}`),
    post: (url: string, body: object) =>
      server().post(`${BASE}${url}`).set('Authorization', `Bearer ${token}`).send(body),
  });
  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, tenantA.tenantId, async () => (await owner.query<T>(sql, values)).rows);
  const auditOf = (action: string) =>
    sqlA<{ resource_id: string; metadata: Record<string, unknown> }>(
      'SELECT resource_id, metadata FROM audit_events WHERE action = $1 ORDER BY occurred_at, id',
      [action],
    );

  async function define(code: string, content: KpiDefinitionContent, effectiveFrom = '2025-01') {
    const res = await as(qhseA).post('/definitions', { code, effectiveFrom, content }).expect(201);
    return res.body as KpiDefinitionView;
  }
  async function results(token: string, query: string) {
    return (await as(token).get(`/results?${query}`).expect(200)).body as KpiResultsView;
  }
  const resultOf = (view: KpiResultsView, id: string): KpiResult => {
    const found = view.results.find((item) => item.definitionId === id);
    if (!found) throw new Error(`no result for ${id}`);
    return found;
  };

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
    const account = await addUser(owner, tenantA, `kpi-user${String(counter)}`, {
      permissions,
      scope,
    });
    app.get(RateLimiter).reset();
    return (await openSession(app, account)).accessToken;
  }

  // ------------------------------------------------------------------ data

  let incidentCount = 0;
  async function incident(
    siteId: string,
    occurredAt: string,
    options: { type?: string; status?: string; qualifiedAs?: string } = {},
  ) {
    incidentCount += 1;
    const status = options.status ?? 'SUBMITTED';
    await sqlA(
      `WITH c AS (
         SELECT (SELECT id FROM incident_classification_values
                  WHERE kind = 'EVENT_TYPE' AND code = $5 AND site_id IS NULL) AS event_type,
                (SELECT id FROM incident_classification_values
                  WHERE kind = 'EVENT_TYPE' AND code = $6 AND site_id IS NULL) AS qualified,
                (SELECT id FROM incident_classification_values
                  WHERE kind = 'SEVERITY' AND code = 'MINOR' AND site_id IS NULL) AS severity
       )
       INSERT INTO incidents (id, tenant_id, number, status, site_id, occurred_at, event_type_id,
         severity_id, title, description, reported_by, submitted_at, qualified_event_type_id,
         actual_severity_id, potential_severity_id, qualified_by, qualified_at)
       SELECT $1, $2, $3, $4::incident_status, $7, $8::timestamptz, c.event_type, c.severity,
         'DÉMO Événement de test', 'DÉMO Description de test', $9,
         CASE WHEN $4 = 'DRAFT' THEN NULL ELSE $8::timestamptz END,
         c.qualified,
         CASE WHEN c.qualified IS NULL THEN NULL ELSE c.severity END,
         CASE WHEN c.qualified IS NULL THEN NULL ELSE c.severity END,
         CASE WHEN c.qualified IS NULL THEN NULL ELSE $9::uuid END,
         CASE WHEN c.qualified IS NULL THEN NULL ELSE $8::timestamptz END
       FROM c`,
      [
        uuidv7(),
        tenantA.tenantId,
        `KPI-TEST-${String(incidentCount)}`,
        status,
        options.type ?? 'ACCIDENT',
        options.qualifiedAs ?? null,
        siteId,
        occurredAt,
        userA,
      ],
    );
  }
  async function hours(siteId: string, period: string, own: number, contractors: number) {
    for (const [category, value] of [
      ['OWN_STAFF', own],
      ['CONTRACTORS', contractors],
    ] as const) {
      await sqlA(
        `INSERT INTO worked_hours (id, tenant_id, site_id, period, category, hours, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $7)`,
        [uuidv7(), tenantA.tenantId, siteId, period, category, value, userA],
      );
    }
  }
  let actionCount = 0;
  /** An action due on `dueDate`, moved to its status through the allowed changes. */
  async function action(dueDate: string, completedAt: string | null, cancelled = false) {
    actionCount += 1;
    const id = uuidv7();
    await sqlA(
      `INSERT INTO capa_actions (id, tenant_id, number, type, priority, title, site_id, owner_id,
         due_date, created_by)
       VALUES ($1, $2, $3, 'CORRECTIVE', 'MEDIUM', 'DÉMO Action de test', $4, $5, $6, $5)`,
      [id, tenantA.tenantId, `KPI-ACT-${String(actionCount)}`, site.S1, userA, dueDate],
    );
    if (cancelled) {
      await sqlA(`UPDATE capa_actions SET status = 'CANCELLED' WHERE id = $1`, [id]);
    }
    if (completedAt) {
      await sqlA(
        `UPDATE capa_actions SET status = 'IN_PROGRESS', started_at = $2::timestamptz WHERE id = $1`,
        [id, completedAt],
      );
      await sqlA(
        `UPDATE capa_actions SET status = 'COMPLETED', completed_at = $2::timestamptz WHERE id = $1`,
        [id, completedAt],
      );
    }
  }
  let inspectionCount = 0;
  async function inspection(plannedDate: string) {
    inspectionCount += 1;
    await sqlA(
      `INSERT INTO inspections (id, tenant_id, number, site_id, template_id, inspector_id,
         planned_date, created_by)
       SELECT $1, $2, $3, $4, (SELECT id FROM checklist_templates LIMIT 1), $5, $6, $5`,
      [
        uuidv7(),
        tenantA.tenantId,
        `KPI-INS-${String(inspectionCount)}`,
        site.S1,
        userA,
        plannedDate,
      ],
    );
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
    const [qhseUser] = await sqlA<{ id: string }>(
      `SELECT id FROM users WHERE email = 'qhse@demo-a.example.test'`,
    );
    userA = qhseUser?.id ?? '';
    app = await createTestApp();
    qhseA = await tokenOf('demo-a', 'qhse@demo-a.example.test');
    qhseB = await tokenOf('demo-b', 'qhse@demo-b.example.test');
    nobody = await tokenWith();
    readerS1 = await tokenWith([P.KPI_READ], { type: 'site', id: site.S1 });
    reader = await tokenWith([P.KPI_READ]);

    await incident(site.S1, '2024-12-31T23:30:00Z');
    await incident(site.S1, '2025-02-10T08:00:00Z');
    await incident(site.S1, '2025-03-15T08:00:00Z');
    await incident(site.S1, '2025-03-31T23:30:00Z');
    await incident(site.S1, '2025-02-11T08:00:00Z', { status: 'DRAFT' });
    await incident(site.S1, '2025-02-12T08:00:00Z', { status: 'REJECTED' });
    await incident(site.S1, '2025-02-13T08:00:00Z', { type: 'NEAR_MISS' });
    await incident(site.S1, '2025-02-14T08:00:00Z', {
      status: 'UNDER_REVIEW',
      qualifiedAs: 'NEAR_MISS',
    });
    await incident(site.S2, '2025-02-03T08:00:00Z');
    await incident(site.S2, '2025-02-04T08:00:00Z');
    await hours(site.S1, '2025-01', 80_000, 20_000);
    await hours(site.S1, '2025-02', 80_000, 20_000);
    await hours(site.S1, '2025-03', 40_000, 10_000);
    await hours(site.S1, '2025-05', 0, 0);
    await action('2025-02-15', '2025-02-10T09:00:00Z');
    // 23:30 UTC on the 15th is 00:30 on the 16th in Brazzaville: late, by the site's calendar.
    await action('2025-02-15', '2025-02-15T23:30:00Z');
    await action('2025-02-20', '2025-02-20T22:00:00Z');
    await action('2025-02-25', null);
    await action('2025-02-26', null, true);
    await action('2025-04-02', '2025-04-01T09:00:00Z');
    await inspection('2025-02-05');
    await inspection('2025-02-06');
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  it('the demonstration tenant holds candidate indicators to validate, rates per 1 000 000 and 200 000 h', async () => {
    const list = (await as(reader).get('/definitions').expect(200)).body as {
      code: string;
      latest: { number: number; content: KpiDefinitionContent };
    }[];
    const demo = list.filter((item) => item.code.startsWith('DEMO-'));
    // P4-10 added four environmental candidates; none of them carries a factor.
    expect(demo.map((item) => item.code).sort()).toEqual([
      'DEMO-CAPA-ONTIME',
      'DEMO-EXCEEDANCES',
      'DEMO-INSPECTIONS',
      'DEMO-NEARMISS',
      'DEMO-SPILLS',
      'DEMO-TF',
      'DEMO-TF200K',
      'DEMO-USED-OIL',
      'DEMO-WATER',
    ]);
    for (const item of demo) {
      expect(item.latest.number).toBe(1);
      expect(item.latest.content.name.fr).toMatch(/^DÉMO .*\(à valider\)$/);
    }
    const factors = demo
      .filter((item) => item.latest.content.formula === 'RATE')
      .map((item) => item.latest.content.factor);
    expect(factors.sort()).toEqual([1_000_000, 200_000]);
    expect(
      (await auditOf('kpi.definition_created')).filter(
        (item) => item.metadata['via'] === 'demo-seed',
      ),
    ).toHaveLength(9);
  });

  // ------------------------------------------------------------------ CC-2

  it('CC-2: indicator routes need kpi:read, and kpi:manage to change a definition', async () => {
    const id = uuidv7();
    const body = { code: 'X1', effectiveFrom: '2025-01', content: RATE };
    const cases = [
      { method: 'get' as const, url: `${BASE}/definitions` },
      { method: 'get' as const, url: `${BASE}/definitions/${id}` },
      { method: 'post' as const, url: `${BASE}/definitions`, body },
      {
        method: 'post' as const,
        url: `${BASE}/definitions/${id}/versions`,
        body: { version: 1, effectiveFrom: '2025-01', content: RATE },
      },
      { method: 'post' as const, url: `${BASE}/definitions/${id}/archive`, body: { version: 1 } },
      { method: 'post' as const, url: `${BASE}/definitions/${id}/restore`, body: { version: 1 } },
      { method: 'get' as const, url: `${BASE}/results?from=2025-01&to=2025-03` },
      {
        method: 'get' as const,
        url: `${BASE}/records?definitionId=${id}&from=2025-01&to=2025-03`,
      },
    ];
    for (const endpoint of cases) await expectPermissionRequired(app, endpoint, nobody);
    // Reading indicators, even on the whole tenant, does not configure them; nor does
    // kpi:manage limited to a site.
    const manageS1 = await tokenWith([P.KPI_READ, P.KPI_MANAGE], { type: 'site', id: site.S1 });
    for (const token of [reader, manageS1]) {
      await as(token).post('/definitions', body).expect(403);
    }
    const created = await define('CC2-RATE', RATE);
    for (const token of [reader, manageS1]) {
      await as(token)
        .post(`/definitions/${created.id}/versions`, {
          version: 1,
          effectiveFrom: '2025-02',
          content: RATE,
        })
        .expect(403);
      await as(token).post(`/definitions/${created.id}/archive`, { version: 1 }).expect(403);
      await as(token).post(`/definitions/${created.id}/restore`, { version: 1 }).expect(403);
    }
    const read = (await as(reader).get(`/definitions/${created.id}`).expect(200))
      .body as KpiDefinitionView;
    expect(read.canManage).toBe(false);
  });

  // ------------------------------------------------------------------ CC-1

  it('CC-1: a user of another tenant gets the answer of an unknown indicator', async () => {
    const created = await define('CC1-RATE', RATE);
    for (const [method, path, body] of [
      ['get', '', undefined],
      ['post', '/versions', { version: 1, effectiveFrom: '2025-02', content: RATE }],
      ['post', '/archive', { version: 1 }],
      ['post', '/restore', { version: 1 }],
    ] as const) {
      await expectInvisibleAcrossTenants(
        app,
        { method, url: `${BASE}/definitions/${created.id}${path}`, body },
        `${BASE}/definitions/${uuidv7()}${path}`,
        qhseB,
      );
    }
    const listB = (await as(qhseB).get('/definitions').expect(200)).body as { id: string }[];
    expect(listB.map((item) => item.id)).not.toContain(created.id);
    const resultsB = await results(qhseB, 'from=2025-01&to=2025-03');
    expect(JSON.stringify(resultsB)).not.toContain(created.id);
    expect(JSON.stringify(resultsB)).not.toContain(site.S1);
    await as(qhseB).get(`/results?from=2025-01&to=2025-03&siteId=${site.S1}`).expect(404);
    await as(qhseB).get(`/results?from=2025-01&to=2025-03&definitionId=${created.id}`).expect(404);
    await expectInvisibleAcrossTenants(
      app,
      { method: 'get', url: `${BASE}/records?definitionId=${created.id}&from=2025-01&to=2025-03` },
      `${BASE}/records?definitionId=${uuidv7()}&from=2025-01&to=2025-03`,
      qhseB,
    );
    await as(qhseB)
      .get(`/records?definitionId=${uuidv7()}&from=2025-01&to=2025-03&siteId=${site.S1}`)
      .expect(404);
    // The same code is free in tenant B: codes are per tenant.
    await as(qhseB)
      .post('/definitions', { code: 'CC1-RATE', effectiveFrom: '2025-01', content: RATE })
      .expect(201);
  });

  // ------------------------------------------------------------------ scope

  it('scope: a holder of S1 gets results measured on S1 only, never on S2', async () => {
    const created = await define('SCOPE-RATE', RATE);
    const view = await results(readerS1, `from=2025-01&to=2025-03&definitionId=${created.id}`);
    expect(view.sites.map((item) => item.id)).toEqual([site.S1]);
    expect(resultOf(view, created.id)).toMatchObject({
      siteIds: [site.S1],
      numerator: 3,
      denominator: 250_000,
      value: 12,
      reason: null,
    });
    // S2 answers as an unknown site; the definitions themselves are configuration.
    const strip = (body: Record<string, unknown>) => ({ ...body, requestId: undefined });
    const foreign = await as(readerS1)
      .get(`/results?from=2025-01&to=2025-03&siteId=${site.S2}`)
      .expect(404);
    const unknown = await as(readerS1)
      .get(`/results?from=2025-01&to=2025-03&siteId=${uuidv7()}`)
      .expect(404);
    expect(strip(foreign.body)).toEqual(strip(unknown.body));
    await as(readerS1).get(`/definitions/${created.id}`).expect(200);
    // The whole tenant counts the two accidents of S2 as well.
    const all = await results(reader, `from=2025-01&to=2025-03&definitionId=${created.id}`);
    expect(resultOf(all, created.id)).toMatchObject({ numerator: 5 });
    // The records counted: on S1 only, and S2 as an unknown site.
    const records = (
      await as(readerS1)
        .get(`/records?definitionId=${created.id}&from=2025-01&to=2025-03`)
        .expect(200)
    ).body as KpiRecordsView;
    expect(records.counted).toBe(3);
    await as(readerS1)
      .get(`/records?definitionId=${created.id}&from=2025-01&to=2025-03&siteId=${site.S2}`)
      .expect(404);
  });

  // ------------------------------------------------------------------ computation

  it('computes the rate by hand, with the factor of the definition, 200 000 or 1 000 000', async () => {
    const perMillion = await define('TF-1M', RATE);
    const per200k = await define('TF-200K', { ...RATE, factor: 200_000 });
    const view = await results(qhseA, `from=2025-01&to=2025-03&siteId=${site.S1}`);
    expect(view).toMatchObject({ from: '2025-01', to: '2025-03' });
    const million = resultOf(view, perMillion.id);
    expect(million).toEqual({
      definitionId: perMillion.id,
      code: 'TF-1M',
      version: {
        id: perMillion.latest.id,
        number: 1,
        effectiveFrom: '2025-01',
        content: RATE,
      },
      period: { from: '2025-01', to: '2025-03' },
      siteIds: [site.S1],
      numerator: 3,
      denominator: 250_000,
      value: 12,
      reason: null,
      missing: [],
      missingConsumptions: [],
      // Month by month, by the site's calendar: the accident of 2024-12-31T23:30Z is
      // January; the one of 2025-03-31T23:30Z is April.
      months: [
        {
          period: '2025-01',
          versionNumber: 1,
          numerator: 1,
          denominator: 100_000,
          value: 10,
          reason: null,
        },
        {
          period: '2025-02',
          versionNumber: 1,
          numerator: 1,
          denominator: 100_000,
          value: 10,
          reason: null,
        },
        {
          period: '2025-03',
          versionNumber: 1,
          numerator: 1,
          denominator: 50_000,
          value: 20,
          reason: null,
        },
      ],
    });
    expect(resultOf(view, per200k.id)).toMatchObject({
      numerator: 3,
      denominator: 250_000,
      value: 2.4,
    });
  });

  it('never gives zero when hours are missing: not computable, with what is missing', async () => {
    const created = await define('TF-MISSING', RATE);
    const view = await results(qhseA, `from=2025-01&to=2025-03&definitionId=${created.id}`);
    const result = resultOf(view, created.id);
    expect(result).toMatchObject({
      numerator: 5,
      denominator: null,
      value: null,
      reason: 'hours_missing',
    });
    // S2 and S3 entered nothing: three months each, both categories.
    expect(result.missing).toHaveLength(6);
    expect(result.missing[0]).toEqual({
      siteId: result.missing[0]?.siteId,
      siteCode: expect.stringMatching(/^DEMO-S[23]$/) as unknown as string,
      period: '2025-01',
      categories: ['OWN_STAFF', 'CONTRACTORS'],
    });
    expect(new Set(result.missing.map((item) => item.siteId))).toEqual(new Set([site.S2, site.S3]));
    // On S1, April has no hours: one month missing is enough.
    const april = resultOf(
      await results(qhseA, `from=2025-03&to=2025-04&siteId=${site.S1}&definitionId=${created.id}`),
      created.id,
    );
    expect(april).toMatchObject({ reason: 'hours_missing', value: null });
    expect(april.missing.map((item) => item.period)).toEqual(['2025-04']);
    // Month by month, March is computed; April is not computable, never zero.
    expect(april.months).toEqual([
      expect.objectContaining({ period: '2025-03', value: 20, reason: null }),
      {
        period: '2025-04',
        versionNumber: 1,
        numerator: 1,
        denominator: null,
        value: null,
        reason: 'hours_missing',
      },
    ]);
  });

  it('a zero denominator is not computable, never zero; a zero numerator is a real zero', async () => {
    const rate = await define('TF-ZERO', RATE);
    const actions = await define('ACT-ONTIME', ACTIONS_ON_TIME);
    const inspections = await define('INS-DONE', INSPECTIONS_DONE);
    const may = await results(qhseA, `from=2025-05&to=2025-05&siteId=${site.S1}`);
    expect(resultOf(may, rate.id)).toMatchObject({
      numerator: 0,
      denominator: 0,
      value: null,
      reason: 'denominator_zero',
    });
    const february = await results(qhseA, `from=2025-02&to=2025-02&siteId=${site.S1}`);
    expect(resultOf(february, actions.id)).toMatchObject({
      numerator: 2,
      denominator: 4,
      value: 50,
      reason: null,
    });
    expect(resultOf(february, inspections.id)).toMatchObject({
      numerator: 0,
      denominator: 2,
      value: 0,
      reason: null,
    });
    const january = await results(qhseA, `from=2025-01&to=2025-01&siteId=${site.S1}`);
    expect(resultOf(january, inspections.id)).toMatchObject({
      numerator: 0,
      denominator: 0,
      value: null,
      reason: 'denominator_zero',
    });
  });

  it('a new version applies from its month; a past period keeps the version then in force', async () => {
    const created = await define('TF-VERSIONS', RATE);
    const changed = (
      await as(qhseA)
        .post(`/definitions/${created.id}/versions`, {
          version: created.version,
          effectiveFrom: '2025-03',
          content: { ...RATE, factor: 200_000 },
        })
        .expect(201)
    ).body as KpiDefinitionView;
    expect(changed.versions.map((item) => [item.number, item.effectiveFrom])).toEqual([
      [2, '2025-03'],
      [1, '2025-01'],
    ]);
    expect(changed.latest.content.factor).toBe(200_000);
    const query = (from: string, to: string) =>
      `from=${from}&to=${to}&siteId=${site.S1}&definitionId=${created.id}`;
    const past = resultOf(await results(qhseA, query('2025-01', '2025-02')), created.id);
    expect(past).toMatchObject({ version: { number: 1 }, numerator: 2, value: 10 });
    const current = resultOf(await results(qhseA, query('2025-01', '2025-03')), created.id);
    expect(current).toMatchObject({ version: { number: 2 }, numerator: 3, value: 2.4 });
    // Each month keeps the version in force that month: 1 × 1 000 000 ÷ 100 000 in
    // February, 1 × 200 000 ÷ 50 000 in March.
    expect(current.months.map((item) => [item.period, item.versionNumber, item.value])).toEqual([
      ['2025-01', 1, 10],
      ['2025-02', 1, 10],
      ['2025-03', 2, 4],
    ]);
    const before = resultOf(await results(qhseA, query('2024-11', '2024-12')), created.id);
    expect(before).toMatchObject({ version: null, value: null, reason: 'no_version' });
    expect(before.months.map((item) => item.reason)).toEqual(['no_version', 'no_version']);
    const across = resultOf(await results(qhseA, query('2024-12', '2025-01')), created.id);
    expect(across.months.map((item) => [item.versionNumber, item.value, item.reason])).toEqual([
      [null, null, 'no_version'],
      [1, 10, null],
    ]);
    // A version cannot apply before the previous one, nor be added on a stale read.
    const earlier = await as(qhseA)
      .post(`/definitions/${created.id}/versions`, {
        version: changed.version,
        effectiveFrom: '2025-02',
        content: RATE,
      })
      .expect(400);
    expect(earlier.body.details).toEqual({
      reason: 'effective_before_previous',
      previous: '2025-03',
    });
    const stale = await as(qhseA)
      .post(`/definitions/${created.id}/versions`, {
        version: created.version,
        effectiveFrom: '2025-04',
        content: RATE,
      })
      .expect(409);
    expect(stale.body.details).toEqual({ reason: 'stale_version' });
    const audit = (await auditOf('kpi.version_created')).filter(
      (item) => item.resource_id === created.id,
    );
    expect(
      audit.map((item) => [item.metadata['versionNumber'], item.metadata['effectiveFrom']]),
    ).toEqual([[2, '2025-03']]);
  });

  it('a period still to come is not computable', async () => {
    const created = await define('TF-FUTURE', RATE);
    const next = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 7);
    const result = resultOf(
      await results(qhseA, `from=${next}&to=${next}&definitionId=${created.id}`),
      created.id,
    );
    expect(result).toMatchObject({ value: null, reason: 'future_period', numerator: null });
    expect(result.months).toEqual([]);
  });

  // ------------------------------------------------------------------ records

  it('lists the records an indicator counts, only where the caller also reads their domain', async () => {
    const created = await define('REC-RATE', RATE);
    const query = `definitionId=${created.id}&from=2025-01&to=2025-03`;
    const records = async (token: string, extra = '') =>
      (await as(token).get(`/records?${query}${extra}`).expect(200)).body as KpiRecordsView;
    const all = await records(qhseA);
    expect(all).toMatchObject({
      code: 'REC-RATE',
      version: { number: 1 },
      measure: 'numerator',
      period: { from: '2025-01', to: '2025-03' },
      counted: 5,
      visibleTotal: 5,
      hidden: 0,
    });
    // Oldest first, by the time of the event.
    expect(all.items.map((item) => [item.type, item.siteCode, item.date])).toEqual([
      ['INCIDENT', 'DEMO-S1', '2024-12-31T23:30:00.000Z'],
      ['INCIDENT', 'DEMO-S2', '2025-02-03T08:00:00.000Z'],
      ['INCIDENT', 'DEMO-S2', '2025-02-04T08:00:00.000Z'],
      ['INCIDENT', 'DEMO-S1', '2025-02-10T08:00:00.000Z'],
      ['INCIDENT', 'DEMO-S1', '2025-03-15T08:00:00.000Z'],
    ]);
    // Indicators on the whole tenant, incidents on S1 only: S2 is counted, never shown.
    const mixed = await addUser(owner, tenantA, 'kpi-mixed', { permissions: [P.KPI_READ] });
    await grantPermissions(owner, mixed, [P.INCIDENT_READ], { type: 'site', id: site.S1 });
    app.get(RateLimiter).reset();
    const readerWithIncidentsOnS1 = (await openSession(app, mixed)).accessToken;
    const partial = await records(readerWithIncidentsOnS1);
    expect(partial).toMatchObject({ counted: 5, visibleTotal: 3, hidden: 2 });
    expect(new Set(partial.items.map((item) => item.siteCode))).toEqual(new Set(['DEMO-S1']));
    // Without incident:read, nothing is listed: the count alone.
    expect(await records(reader)).toMatchObject({
      counted: 5,
      items: [],
      visibleTotal: 0,
      hidden: 5,
    });
    // The denominator of a percentage is listed too; worked hours have no records.
    const actions = await define('REC-ACT', ACTIONS_ON_TIME);
    const due = (
      await as(qhseA)
        .get(`/records?definitionId=${actions.id}&from=2025-02&to=2025-02&measure=denominator`)
        .expect(200)
    ).body as KpiRecordsView;
    expect(due).toMatchObject({ counted: 4, visibleTotal: 4 });
    expect(due.items.map((item) => [item.type, item.date])).toEqual([
      ['CAPA', '2025-02-15'],
      ['CAPA', '2025-02-15'],
      ['CAPA', '2025-02-20'],
      ['CAPA', '2025-02-25'],
    ]);
    const hours = await as(qhseA).get(`/records?${query}&measure=denominator`).expect(400);
    expect(hours.body.details).toEqual({ reason: 'not_a_count' });
    const count = await define('REC-COUNT', {
      ...RATE,
      formula: 'COUNT',
      denominator: null,
      factor: null,
    });
    const none = await as(qhseA)
      .get(`/records?definitionId=${count.id}&from=2025-01&to=2025-03&measure=denominator`)
      .expect(400);
    expect(none.body.details).toEqual({ reason: 'no_denominator' });
    // No version in force: nothing counted, nothing listed.
    expect(
      (
        await as(qhseA)
          .get(`/records?definitionId=${created.id}&from=2024-11&to=2024-12`)
          .expect(200)
      ).body,
    ).toMatchObject({ version: null, counted: null, items: [] });
  });

  // ------------------------------------------------------------------ configuration

  it('validates a definition: coherent formula, known codes, a code used once', async () => {
    const refused = await as(qhseA)
      .post('/definitions', {
        code: 'BAD-RATE',
        effectiveFrom: '2025-01',
        content: { ...RATE, factor: null },
      })
      .expect(400);
    expect(refused.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    const unknown = await as(qhseA)
      .post('/definitions', {
        code: 'BAD-CODES',
        effectiveFrom: '2025-01',
        content: {
          ...RATE,
          numerator: { source: 'INCIDENTS', eventTypes: ['ACCIDENT', 'NOPE'], severities: ['ZZZ'] },
        },
      })
      .expect(400);
    expect(unknown.body.details).toEqual({
      reason: 'unknown_classification',
      codes: ['NOPE', 'ZZZ'],
    });
    await define('ONCE', RATE);
    const taken = await as(qhseA)
      .post('/definitions', { code: 'once', effectiveFrom: '2025-01', content: RATE })
      .expect(409);
    expect(taken.body.details).toEqual({ reason: 'code_taken' });
    const created = (await auditOf('kpi.definition_created')).find(
      (item) => item.metadata['code'] === 'ONCE',
    );
    expect(created?.metadata).toMatchObject({ versionNumber: 1, effectiveFrom: '2025-01' });
  });

  it('archives an indicator: no longer computed nor changed, then restores it', async () => {
    const created = await define('TF-ARCHIVE', RATE);
    const archived = (
      await as(qhseA)
        .post(`/definitions/${created.id}/archive`, { version: created.version })
        .expect(200)
    ).body as KpiDefinitionView;
    expect(archived.archived).toBe(true);
    const view = await results(qhseA, `from=2025-01&to=2025-03&siteId=${site.S1}`);
    expect(view.results.map((item) => item.definitionId)).not.toContain(created.id);
    const locked = await as(qhseA)
      .post(`/definitions/${created.id}/versions`, {
        version: archived.version,
        effectiveFrom: '2025-04',
        content: RATE,
      })
      .expect(409);
    expect(locked.body.details).toEqual({ reason: 'not_editable' });
    const restored = (
      await as(qhseA)
        .post(`/definitions/${created.id}/restore`, { version: archived.version })
        .expect(200)
    ).body as KpiDefinitionView;
    expect(restored.archived).toBe(false);
    const list = (await as(reader).get('/definitions').expect(200)).body as { id: string }[];
    expect(list.map((item) => item.id)).toContain(created.id);
    expect((await auditOf('kpi.definition_archived')).map((item) => item.resource_id)).toContain(
      created.id,
    );
    expect((await auditOf('kpi.definition_restored')).map((item) => item.resource_id)).toContain(
      created.id,
    );
  });

  it('the database keeps every definition and version: no delete, no change', async () => {
    const created = await define('TF-GUARD', RATE);
    expect(
      await sqlState(() => sqlA('DELETE FROM kpi_definitions WHERE id = $1', [created.id])),
    ).toBe('42501');
    expect(
      await sqlState(() =>
        sqlA(`UPDATE kpi_definitions SET code = 'OTHER' WHERE id = $1`, [created.id]),
      ),
    ).toBe('42501');
    expect(
      await sqlState(() =>
        sqlA(
          `UPDATE kpi_definition_versions SET effective_from = '2025-02' WHERE definition_id = $1`,
          [created.id],
        ),
      ),
    ).toBe('42501');
    expect(
      await sqlState(() =>
        sqlA(
          `INSERT INTO kpi_definition_versions (id, tenant_id, definition_id, number, effective_from, content, created_by)
           VALUES ($1, $2, $3, 3, '2025-02', '{}', $4)`,
          [uuidv7(), tenantA.tenantId, created.id, userA],
        ),
      ),
    ).toBe('23514');
  });
});
