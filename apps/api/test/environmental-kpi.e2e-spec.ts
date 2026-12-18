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
import { type Account, addUser, openSession } from './support/auth.js';
import { createOwnerClient, resetDatabase } from './support/db.js';
import { asTenant } from './support/tenants.js';

/** Demonstration password of the seeded accounts (test data, not a secret). */
const DEMO_PASSWORD = 'demo-password-env-kpi';
const P = PERMISSIONS;
const BASE = '/api/v1/kpi';

const content = (
  numerator: KpiDefinitionContent['numerator'],
  more: Partial<KpiDefinitionContent> = {},
): KpiDefinitionContent => ({
  name: { fr: 'DÉMO Indicateur environnemental de test', en: 'DEMO Environmental test indicator' },
  unit: { fr: 'unité DÉMO', en: 'DEMO unit' },
  kind: 'LAGGING',
  formula: 'COUNT',
  numerator,
  denominator: null,
  factor: null,
  decimals: 2,
  ...more,
});

/**
 * Environmental indicators (lot P4-10). Every value below is computed by hand from the
 * data the test writes on 2025-01 to 2025-03, where the demonstration tenant holds
 * nothing. Sites S1 and S2 are on Africa/Brazzaville (UTC+1). Codes `KPI_…` are invented.
 *
 * Site S1:
 * - waste type KPI_HUILES (KG): lots of 120.5 (January) and 80 (February); a lot of 50 in
 *   February is cancelled (out). January–February: 200.5.
 * - spills: 2024-12-31T23:30Z is January locally, 30 L on soil; February: 2 M3 at sea,
 *   15 L at sea and in fresh water. January–February: 3 spills, 2 touching the sea; 45 L
 *   (the cubic metres are never converted), 15 L at sea, 2 M3.
 * - readings of KPI_PH (limit at most 9): January 8 (within), February 10 (exceeded),
 *   February 11 (exceeded) corrected since by 8.5 (within). Current readings: 3, one
 *   exceeded: 33.33 %.
 * - consumption of KPI_EAU: January 100, February 50.5, March not entered.
 * - hours: 100 000 in January and in February.
 * Site S2: a lot of 10 KG in January, a spill of 5 L in February, no consumption.
 */
describe('Environmental indicators (lot P4-10)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let tenantA: Pick<Account, 'organization' | 'tenantId'>;
  const site = {} as Record<'S1' | 'S2', string>;
  let qhseA: string;
  let qhseB: string;
  let readerS1: string;
  let userA: string;

  const server = () => request(app.getHttpServer());
  const as = (token: string) => ({
    get: (url: string) => server().get(`${BASE}${url}`).set('Authorization', `Bearer ${token}`),
    post: (url: string, body: object) =>
      server().post(`${BASE}${url}`).set('Authorization', `Bearer ${token}`).send(body),
  });
  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, tenantA.tenantId, async () => (await owner.query<T>(sql, values)).rows);

  let codeCount = 0;
  async function define(numerator: KpiDefinitionContent['numerator'], more = {}) {
    codeCount += 1;
    const res = await as(qhseA)
      .post('/definitions', {
        code: `ENV-${String(codeCount)}`,
        effectiveFrom: '2025-01',
        content: content(numerator, more),
      })
      .expect(201);
    return res.body as KpiDefinitionView;
  }
  async function resultFor(token: string, id: string, query: string): Promise<KpiResult> {
    const res = await as(token).get(`/results?definitionId=${id}&${query}`).expect(200);
    const found = (res.body as KpiResultsView).results[0];
    if (!found) throw new Error(`no result for ${id}`);
    return found;
  }
  const s1 = () => `siteId=${site.S1}`;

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
    permissions: readonly PermissionKey[],
    scope?: { type: 'site'; id: string },
  ): Promise<string> {
    counter += 1;
    const account = await addUser(owner, tenantA, `env-kpi-user${String(counter)}`, {
      permissions,
      scope,
    });
    app.get(RateLimiter).reset();
    return (await openSession(app, account)).accessToken;
  }

  // ------------------------------------------------------------------ data

  let number = 0;
  const next = (prefix: string) => {
    number += 1;
    return `${prefix}-${String(number)}`;
  };
  async function lot(siteId: string, typeId: string, quantity: string, producedOn: string) {
    const id = uuidv7();
    await sqlA(
      `INSERT INTO waste_lots (id, tenant_id, number, site_id, type_id, quantity, produced_on,
         storage_location, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'DÉMO Aire de stockage', $8)`,
      [id, tenantA.tenantId, next('KPI-DEC'), siteId, typeId, quantity, producedOn, userA],
    );
    return id;
  }
  async function spill(
    siteId: string,
    occurredAt: string,
    quantity: string,
    unit: string,
    media: string[],
  ) {
    await sqlA(
      `INSERT INTO spills (id, tenant_id, number, site_id, occurred_at, product,
         estimated_quantity, unit, media, created_by)
       VALUES ($1, $2, $3, $4, $5, 'DÉMO Gazole', $6, $7, $8, $9)`,
      [
        uuidv7(),
        tenantA.tenantId,
        next('KPI-DEV'),
        siteId,
        occurredAt,
        quantity,
        unit,
        media,
        userA,
      ],
    );
  }
  async function reading(
    pointId: string,
    parameterId: string,
    sampledOn: string,
    value: string,
    corrects: string | null = null,
  ) {
    const id = uuidv7();
    await sqlA(
      `INSERT INTO emission_readings (id, tenant_id, number, point_id, parameter_id, sampled_on,
         value, result, corrects_reading_id, correction_reason, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'NO_LIMIT', $8, $9, $10)`,
      [
        id,
        tenantA.tenantId,
        next('KPI-MES'),
        pointId,
        parameterId,
        sampledOn,
        value,
        corrects,
        corrects ? 'DÉMO Erreur de recopie' : null,
        userA,
      ],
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
    const [qhseUser] = await sqlA<{ id: string }>(
      `SELECT id FROM users WHERE email = 'qhse@demo-a.example.test'`,
    );
    userA = qhseUser?.id ?? '';
    app = await createTestApp();
    qhseA = await tokenOf('demo-a', 'qhse@demo-a.example.test');
    qhseB = await tokenOf('demo-b', 'qhse@demo-b.example.test');
    readerS1 = await tokenWith([P.KPI_READ], { type: 'site', id: site.S1 });

    const typeId = uuidv7();
    await sqlA(
      `INSERT INTO waste_types (id, tenant_id, code, labels, hazardous, unit, routes, created_by)
       VALUES ($1, $2, 'KPI_HUILES', $3, true, 'KG', $4, $5)`,
      [
        typeId,
        tenantA.tenantId,
        JSON.stringify({ fr: 'DÉMO Huiles usagées', en: 'DEMO Used oils' }),
        JSON.stringify([{ code: 'DEMO_R1', labels: { fr: 'DÉMO Filière', en: 'DEMO Route' } }]),
        userA,
      ],
    );
    await lot(site.S1, typeId, '120.5', '2025-01-10');
    await lot(site.S1, typeId, '80', '2025-02-03');
    const cancelled = await lot(site.S1, typeId, '50', '2025-02-04');
    await sqlA(
      `UPDATE waste_lots SET status = 'CANCELLED', status_reason = 'DÉMO Erreur de saisie',
         status_changed_at = now() WHERE id = $1`,
      [cancelled],
    );
    await lot(site.S2, typeId, '10', '2025-01-15');

    await spill(site.S1, '2024-12-31T23:30:00Z', '30', 'L', ['SOIL']);
    await spill(site.S1, '2025-02-10T08:00:00Z', '2', 'M3', ['SEA']);
    await spill(site.S1, '2025-02-11T08:00:00Z', '15', 'L', ['SEA', 'FRESHWATER']);
    await spill(site.S2, '2025-02-03T08:00:00Z', '5', 'L', ['SOIL']);

    const parameterId = uuidv7();
    const pointId = uuidv7();
    await sqlA(
      `INSERT INTO emission_parameters (id, tenant_id, code, labels, unit, created_by)
       VALUES ($1, $2, 'KPI_PH', $3, 'pH', $4)`,
      [parameterId, tenantA.tenantId, JSON.stringify({ fr: 'DÉMO pH', en: 'DEMO pH' }), userA],
    );
    await sqlA(
      `INSERT INTO emission_points (id, tenant_id, site_id, code, name, kind, created_by)
       VALUES ($1, $2, $3, 'KPI-P1', 'DÉMO Rejet de test', 'LIQUID', $4)`,
      [pointId, tenantA.tenantId, site.S1, userA],
    );
    await sqlA(
      `INSERT INTO emission_limits (id, tenant_id, point_id, parameter_id, effective_from,
         max_value, origin, created_by)
       VALUES ($1, $2, $3, $4, '2024-01-01', 9, 'DÉMO Origine inventée', $5)`,
      [uuidv7(), tenantA.tenantId, pointId, parameterId, userA],
    );
    await reading(pointId, parameterId, '2025-01-05', '8');
    await reading(pointId, parameterId, '2025-02-05', '10');
    const wrong = await reading(pointId, parameterId, '2025-02-06', '11');
    await reading(pointId, parameterId, '2025-02-06', '8.5', wrong);

    const itemId = uuidv7();
    await sqlA(
      `INSERT INTO consumption_items (id, tenant_id, code, labels, unit, created_by)
       VALUES ($1, $2, 'KPI_EAU', $3, 'm3', $4)`,
      [itemId, tenantA.tenantId, JSON.stringify({ fr: 'DÉMO Eau', en: 'DEMO Water' }), userA],
    );
    for (const [period, quantity] of [
      ['2025-01', '100'],
      ['2025-02', '50.5'],
    ]) {
      await sqlA(
        `INSERT INTO consumptions (id, tenant_id, site_id, period, item_id, quantity, created_by,
           updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $7)`,
        [uuidv7(), tenantA.tenantId, site.S1, period, itemId, quantity, userA],
      );
    }
    for (const period of ['2025-01', '2025-02']) {
      for (const category of ['OWN_STAFF', 'CONTRACTORS']) {
        await sqlA(
          `INSERT INTO worked_hours (id, tenant_id, site_id, period, category, hours, created_by,
             updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $7)`,
          [uuidv7(), tenantA.tenantId, site.S1, period, category, 50_000, userA],
        );
      }
    }
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  it('adds up the waste of one type produced in the period, cancelled lots left out', async () => {
    const total = await define({ source: 'WASTE_PRODUCED', wasteType: 'KPI_HUILES' });
    const result = await resultFor(qhseA, total.id, `from=2025-01&to=2025-02&${s1()}`);
    expect(result).toMatchObject({ numerator: 200.5, value: 200.5, reason: null });
    expect(result.months.map((month) => [month.period, month.value])).toEqual([
      ['2025-01', 120.5],
      ['2025-02', 80],
    ]);
    // A month without any lot is a true zero.
    const march = await resultFor(qhseA, total.id, `from=2025-03&to=2025-03&${s1()}`);
    expect(march).toMatchObject({ value: 0, reason: null });

    // Per 1 000 hours: 200.5 × 1 000 ÷ 200 000.
    const rate = await define(
      { source: 'WASTE_PRODUCED', wasteType: 'KPI_HUILES' },
      { formula: 'RATE', denominator: { source: 'WORKED_HOURS', population: 'ALL' }, factor: 1000 },
    );
    const perHours = await resultFor(qhseA, rate.id, `from=2025-01&to=2025-02&${s1()}`);
    expect(perHours).toMatchObject({ numerator: 200.5, denominator: 200_000, reason: null });
    expect(perHours.value).toBeCloseTo(1.0025, 10);
  });

  it('counts spills by the site calendar and adds up quantities in one unit, never converted', async () => {
    const query = `from=2025-01&to=2025-02&${s1()}`;
    const all = await define({ source: 'SPILLS', media: [] });
    expect(await resultFor(qhseA, all.id, query)).toMatchObject({ value: 3, reason: null });
    const sea = await define({ source: 'SPILLS', media: ['SEA'] });
    expect(await resultFor(qhseA, sea.id, query)).toMatchObject({ value: 2 });
    const litres = await define({ source: 'SPILLED_QUANTITY', unit: 'L', media: [] });
    const inLitres = await resultFor(qhseA, litres.id, query);
    expect(inLitres).toMatchObject({ value: 45 });
    expect(inLitres.months.map((month) => month.value)).toEqual([30, 15]);
    const litresAtSea = await define({ source: 'SPILLED_QUANTITY', unit: 'L', media: ['SEA'] });
    expect(await resultFor(qhseA, litresAtSea.id, query)).toMatchObject({ value: 15 });
    const cubic = await define({ source: 'SPILLED_QUANTITY', unit: 'M3', media: [] });
    expect(await resultFor(qhseA, cubic.id, query)).toMatchObject({ value: 2 });
  });

  it('counts current readings only, and the share of exceedances', async () => {
    const query = `from=2025-01&to=2025-02&${s1()}`;
    const share = await define(
      { source: 'EMISSION_READINGS', parameters: ['KPI_PH'], exceededOnly: true },
      {
        formula: 'PERCENTAGE',
        denominator: { source: 'EMISSION_READINGS', parameters: ['KPI_PH'], exceededOnly: false },
      },
    );
    const result = await resultFor(qhseA, share.id, query);
    // The reading corrected since (11, exceeded) no longer counts: its correction does.
    expect(result).toMatchObject({ numerator: 1, denominator: 3, reason: null });
    expect(result.value).toBeCloseTo(100 / 3, 10);
    expect(result.months.map((month) => [month.numerator, month.denominator])).toEqual([
      [0, 1],
      [1, 2],
    ]);
  });

  it('a consumption not entered is never zero: not computable, with the cells missing', async () => {
    const water = await define({ source: 'CONSUMPTION', item: 'KPI_EAU' });
    expect(await resultFor(qhseA, water.id, `from=2025-01&to=2025-02&${s1()}`)).toMatchObject({
      numerator: 150.5,
      value: 150.5,
      reason: null,
      missingConsumptions: [],
    });
    const withMarch = await resultFor(qhseA, water.id, `from=2025-01&to=2025-03&${s1()}`);
    expect(withMarch).toMatchObject({
      numerator: null,
      value: null,
      reason: 'consumption_missing',
    });
    expect(withMarch.missingConsumptions).toEqual([
      { siteId: site.S1, siteCode: 'DEMO-S1', period: '2025-03', item: 'KPI_EAU' },
    ]);
    expect(withMarch.months.map((month) => [month.period, month.value, month.reason])).toEqual([
      ['2025-01', 100, null],
      ['2025-02', 50.5, null],
      ['2025-03', null, 'consumption_missing'],
    ]);
    // As a denominator too: waste per cubic metre of water, March unknown.
    const intensity = await define(
      { source: 'WASTE_PRODUCED', wasteType: 'KPI_HUILES' },
      { formula: 'PERCENTAGE', denominator: { source: 'CONSUMPTION', item: 'KPI_EAU' } },
    );
    expect(await resultFor(qhseA, intensity.id, `from=2025-01&to=2025-03&${s1()}`)).toMatchObject({
      numerator: 200.5,
      denominator: null,
      reason: 'consumption_missing',
    });
    // S2 has no cell at all: on the whole tenant, the total is unknown.
    const tenantWide = await resultFor(qhseA, water.id, 'from=2025-01&to=2025-02');
    expect(tenantWide.reason).toBe('consumption_missing');
    expect(tenantWide.missingConsumptions.some((cell) => cell.siteId === site.S2)).toBe(true);
  });

  it('scope: a holder of S1 gets environmental measures taken on S1 only', async () => {
    const total = await define({ source: 'WASTE_PRODUCED', wasteType: 'KPI_HUILES' });
    const spills = await define({ source: 'SPILLS', media: [] });
    // The tenant-wide holder sees S2's lot and spill; the holder of S1 does not.
    expect(
      await resultFor(qhseA, total.id, 'from=2025-01&to=2025-02&siteId=' + site.S2),
    ).toMatchObject({ value: 10 });
    const own = await resultFor(readerS1, total.id, 'from=2025-01&to=2025-02');
    expect(own).toMatchObject({ siteIds: [site.S1], value: 200.5 });
    expect(await resultFor(readerS1, spills.id, 'from=2025-01&to=2025-02')).toMatchObject({
      value: 3,
    });
    await as(readerS1)
      .get(`/results?definitionId=${total.id}&from=2025-01&to=2025-02&siteId=${site.S2}`)
      .expect(404);
  });

  it('CC-1: a user of another tenant neither reads nor counts the measures of tenant A', async () => {
    const total = await define({ source: 'WASTE_PRODUCED', wasteType: 'KPI_HUILES' });
    await as(qhseB).get(`/definitions/${total.id}`).expect(404);
    await as(qhseB).get(`/results?definitionId=${total.id}&from=2025-01&to=2025-02`).expect(404);
    await as(qhseB).get(`/records?definitionId=${total.id}&from=2025-01&to=2025-02`).expect(404);
    // Tenant B's own codes are its own: tenant A's KPI_HUILES is unknown there.
    await as(qhseB)
      .post('/definitions', {
        code: 'ENV-B',
        effectiveFrom: '2025-01',
        content: content({ source: 'WASTE_PRODUCED', wasteType: 'KPI_HUILES' }),
      })
      .expect(400)
      .expect((res) => {
        expect(res.body.details).toEqual({ reason: 'unknown_reference', codes: ['KPI_HUILES'] });
      });
  });

  it('CC-2: environmental records are listed only where the caller also reads their domain', async () => {
    const total = await define({ source: 'WASTE_PRODUCED', wasteType: 'KPI_HUILES' });
    const query = `/records?definitionId=${total.id}&from=2025-01&to=2025-02&siteId=${site.S1}`;
    const all = (await as(qhseA).get(query).expect(200)).body as KpiRecordsView;
    // Records behind a quantity: the two lots added up, not the quantity.
    expect(all).toMatchObject({ counted: 2, visibleTotal: 2, hidden: 0 });
    expect(all.items.map((item) => [item.type, item.title, item.date])).toEqual([
      ['WASTE_LOT', '120.5 KG', '2025-01-10'],
      ['WASTE_LOT', '80 KG', '2025-02-03'],
    ]);
    const kpiOnly = (await as(readerS1).get(query).expect(200)).body as KpiRecordsView;
    expect(kpiOnly).toMatchObject({ counted: 2, visibleTotal: 0, hidden: 2, items: [] });
    const withWaste = await tokenWith([P.KPI_READ, P.WASTE_READ], { type: 'site', id: site.S1 });
    expect(((await as(withWaste).get(query).expect(200)).body as KpiRecordsView).hidden).toBe(0);

    const spills = await define({ source: 'SPILLED_QUANTITY', unit: 'L', media: [] });
    const spillRecords = (
      await as(qhseA)
        .get(`/records?definitionId=${spills.id}&from=2025-01&to=2025-02&siteId=${site.S1}`)
        .expect(200)
    ).body as KpiRecordsView;
    expect(spillRecords.items.map((item) => [item.type, item.date])).toEqual([
      ['SPILL', '2024-12-31T23:30:00.000Z'],
      ['SPILL', '2025-02-11T08:00:00.000Z'],
    ]);
    const readings = await define({
      source: 'EMISSION_READINGS',
      parameters: [],
      exceededOnly: true,
    });
    const exceeded = (
      await as(qhseA)
        .get(`/records?definitionId=${readings.id}&from=2025-01&to=2025-02&siteId=${site.S1}`)
        .expect(200)
    ).body as KpiRecordsView;
    expect(exceeded.items.map((item) => [item.type, item.title, item.status])).toEqual([
      ['EMISSION_READING', 'KPI_PH 10 pH', 'EXCEEDED'],
    ]);

    // Consumption cells are entries, not records.
    const water = await define({ source: 'CONSUMPTION', item: 'KPI_EAU' });
    await as(qhseA)
      .get(`/records?definitionId=${water.id}&from=2025-01&to=2025-02`)
      .expect(400)
      .expect((res) => {
        expect(res.body.details).toEqual({ reason: 'not_a_count' });
      });
  });

  it('refuses a definition naming a waste type, parameter or item the tenant does not have', async () => {
    for (const numerator of [
      { source: 'WASTE_PRODUCED', wasteType: 'KPI_INCONNU' },
      { source: 'EMISSION_READINGS', parameters: ['KPI_PH', 'KPI_INCONNU'], exceededOnly: false },
      { source: 'CONSUMPTION', item: 'KPI_INCONNU' },
    ] satisfies KpiDefinitionContent['numerator'][]) {
      await as(qhseA)
        .post('/definitions', {
          code: 'ENV-UNKNOWN',
          effectiveFrom: '2025-01',
          content: content(numerator),
        })
        .expect(400)
        .expect((res) => {
          expect(res.body.details).toEqual({ reason: 'unknown_reference', codes: ['KPI_INCONNU'] });
        });
    }
    // No conversion or emission factor can be written: an unknown option is refused.
    await as(qhseA)
      .post('/definitions', {
        code: 'ENV-FACTOR',
        effectiveFrom: '2025-01',
        content: {
          ...content({ source: 'CONSUMPTION', item: 'KPI_EAU' }),
          numerator: { source: 'CONSUMPTION', item: 'KPI_EAU', emissionFactor: 2.6 },
        },
      })
      .expect(400);
  });
});
