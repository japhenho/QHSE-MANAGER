import {
  addDays,
  type EmissionParameterList,
  type EmissionParameterView,
  type EmissionPointFormOptions,
  type EmissionPointHistoryEntry,
  type EmissionPointView,
  type EmissionReadingFormOptions,
  type EmissionReadingSummary,
  type EmissionReadingView,
  type EquipmentCategoryView,
  type EquipmentView,
  type Paginated,
  PERMISSIONS,
  type PermissionKey,
  utcToZonedLocal,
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
import { SAMPLE_FILES } from './support/sample-files.js';
import { asTenant, sqlState } from './support/tenants.js';

const P = PERMISSIONS;
const {
  EMISSION_READ: READ,
  EMISSION_RECORD: RECORD,
  EMISSION_MANAGE: MANAGE,
  EMISSION_PARAMETER_MANAGE: PARAMETER_MANAGE,
} = P;
const API = '/api/v1';
const ZONE = 'Africa/Brazzaville';
const CHECK_VIOLATION = '23514';
const labels = (text: string) => ({ fr: `DÉMO ${text}`, en: `DEMO ${text}` });
const pdf = (tag: string) => Buffer.concat([SAMPLE_FILES.pdf(), Buffer.from(`%${tag}\n`)]);

interface ReadingFields {
  id?: string;
  pointId: string;
  parameterId: string;
  sampledOn: string;
  value: string;
  method?: string;
  laboratory?: string;
  equipmentId?: string;
  notes?: string;
  correctsReadingId?: string;
  correctionReason?: string;
}

/**
 * Emissions and discharges (lot P4-08). Every parameter, unit, limit and origin here is
 * invented: no legal limit value nor emission factor (D-18). Tenant A: C1 ── S1, S2;
 * tenant B: CB ── SB.
 */
describe('Emissions (lot P4-08)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let adminA: Account;
  let tokenA: string;
  let tokenB: string;
  const id = {} as Record<'C1' | 'S1' | 'S2' | 'CB' | 'SB', string>;
  const parameter = {} as Record<'PH' | 'OIL' | 'B', EmissionParameterView>;
  const category = {} as Record<'INSTRUMENT' | 'PUMP', EquipmentCategoryView>;
  /** Reads, records and manages the emissions of S1. */
  let managerS1: string;
  /** Reads and records the emissions of S1. */
  let recorderS1: string;
  /** Reads the emissions of S1. */
  let readerS1: string;
  /** Holds nothing. */
  let nobody: string;
  /** Reads, records and manages the emissions of S2 only. */
  let managerS2: string;
  /** Configures the parameters on the whole tenant, and nothing else. */
  let parameterManager: string;
  let capaManagerAccount: Account;
  let capaManager: string;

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
    return addUser(owner, adminA, `emission-user${String(counter)}`, { permissions, scope });
  }
  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, adminA.tenantId, async () => (await owner.query<T>(sql, values)).rows);

  let pointCounter = 0;
  async function point(
    token = managerS1,
    siteId = id.S1,
    body: Record<string, unknown> = {},
  ): Promise<EmissionPointView> {
    pointCounter += 1;
    return (
      await http(token)
        .post('/emission-points', {
          siteId,
          code: `REJ_${String(pointCounter)}`,
          name: `DÉMO Rejet ${String(pointCounter)}`,
          kind: 'LIQUID',
          ...body,
        })
        .expect(201)
    ).body as EmissionPointView;
  }
  const addLimit = (token: string, pointId: string, body: Record<string, unknown>) =>
    http(token).post(`/emission-points/${pointId}/limits`, {
      parameterId: parameter.OIL.id,
      origin: 'DÉMO Valeur interne (exemple)',
      ...body,
    });
  function record(token: string, fields: ReadingFields, file?: { content: Buffer; name: string }) {
    let req = server().post(`${API}/emission-readings`).set('Authorization', `Bearer ${token}`);
    for (const [name, value] of Object.entries(fields)) {
      if (value !== undefined) req = req.field(name, value);
    }
    return file ? req.attach('file', file.content, { filename: file.name }) : req;
  }
  async function recorded(
    token: string,
    fields: ReadingFields,
    file?: { content: Buffer; name: string },
  ): Promise<EmissionReadingView> {
    return (await record(token, fields, file).expect(201)).body as EmissionReadingView;
  }
  const readingOf = async (token: string, readingId: string) =>
    (await http(token).get(`/emission-readings/${readingId}`).expect(200))
      .body as EmissionReadingView;
  const pointOf = async (token: string, pointId: string) =>
    (await http(token).get(`/emission-points/${pointId}`).expect(200)).body as EmissionPointView;
  /** The day of a site (every site here is in the same zone). */
  const today = () => utcToZonedLocal(new Date(), ZONE).slice(0, 10);
  async function instrument(siteId = id.S1, categoryId = category.INSTRUMENT.id) {
    return (
      await http(tokenA)
        .post('/equipment', {
          siteId,
          categoryId,
          name: 'DÉMO Analyseur',
          criticality: 'IMPORTANT',
        })
        .expect(201)
    ).body as EquipmentView;
  }
  function calibrate(equipmentId: string, performedOn: string, asFoundDeviation = '0.1') {
    return server()
      .post(`${API}/equipment/${equipmentId}/calibrations`)
      .set('Authorization', `Bearer ${tokenA}`)
      .field('performedOn', performedOn)
      .field('performedBy', 'DÉMO Laboratoire')
      .field('quantity', 'Concentration')
      .field('unit', 'mg/L')
      .field('tolerance', '0.5')
      .field('asFoundDeviation', asFoundDeviation)
      .field('intervalMonths', '12')
      .expect(201);
  }

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'emissions-alpha', { administrator: true });
    const adminB = await seedAccount(owner, 'emissions-bravo', { administrator: true });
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
    const newParameter = async (token: string, code: string, unit: string) =>
      (
        await http(token)
          .post('/emission-parameters', { code, labels: labels(code), unit })
          .expect(201)
      ).body as EmissionParameterView;
    const newCategory = async (code: string, measuringInstrument: boolean) =>
      (
        await http(tokenA)
          .post('/equipment-categories', {
            code,
            labels: labels(code),
            measuringInstrument,
          })
          .expect(201)
      ).body as EquipmentCategoryView;

    id.C1 = await company(tokenA, 'C1');
    id.S1 = await site(tokenA, id.C1, 'S1');
    id.S2 = await site(tokenA, id.C1, 'S2');
    id.CB = await company(tokenB, 'CB');
    id.SB = await site(tokenB, id.CB, 'SB');
    parameter.PH = await newParameter(tokenA, 'DEMO_PH', 'unité pH');
    parameter.OIL = await newParameter(tokenA, 'DEMO_OIL', 'mg/L');
    parameter.B = await newParameter(tokenB, 'DEMO_OIL', 'mg/L');
    category.INSTRUMENT = await newCategory('ANALYSER', true);
    category.PUMP = await newCategory('PUMP', false);

    const s1 = { type: 'site', id: id.S1 } as const;
    const s2 = { type: 'site', id: id.S2 } as const;
    managerS1 = await tokenOf(await accountWith([READ, RECORD, MANAGE], s1));
    recorderS1 = await tokenOf(await accountWith([READ, RECORD], s1));
    readerS1 = await tokenOf(await accountWith([READ], s1));
    nobody = await tokenOf(await accountWith([]));
    managerS2 = await tokenOf(await accountWith([READ, RECORD, MANAGE], s2));
    parameterManager = await tokenOf(await accountWith([PARAMETER_MANAGE]));
    capaManagerAccount = await accountWith([P.CAPA_READ, P.CAPA_MANAGE, READ], s1);
    capaManager = await tokenOf(capaManagerAccount);
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  // ---------------------------------------------------------- access contract

  /** One point of each route of tenant A, with a limit and a reading carrying a report. */
  async function routesOnA(siteId = id.S1): Promise<EndpointCase[]> {
    const token = siteId === id.S1 ? managerS1 : managerS2;
    const created = await point(token, siteId);
    await addLimit(token, created.id, { effectiveFrom: today(), maxValue: '10' }).expect(201);
    const reading = await recorded(
      token,
      { pointId: created.id, parameterId: parameter.OIL.id, sampledOn: today(), value: '4' },
      { content: pdf(`routes-${siteId}`), name: 'rapport.pdf' },
    );
    const p = `${API}/emission-points/${created.id}`;
    const r = `${API}/emission-readings/${reading.id}`;
    return [
      { method: 'get', url: p },
      { method: 'get', url: `${p}/history` },
      { method: 'patch', url: p, body: { version: created.version, name: 'DÉMO x' } },
      { method: 'post', url: `${p}/archive` },
      { method: 'post', url: `${p}/restore` },
      {
        method: 'post',
        url: `${p}/limits`,
        body: {
          parameterId: parameter.PH.id,
          effectiveFrom: today(),
          minValue: '6',
          origin: 'DÉMO x',
        },
      },
      { method: 'get', url: `${API}/emission-readings/options?pointId=${created.id}` },
      { method: 'get', url: r },
      { method: 'post', url: `${r}/report/download-link` },
    ];
  }
  const parameterRoutes = (): EndpointCase[] => [
    {
      method: 'patch',
      url: `${API}/emission-parameters/${parameter.PH.id}`,
      body: { version: parameter.PH.version, labels: labels('x') },
    },
    { method: 'post', url: `${API}/emission-parameters/${parameter.PH.id}/archive` },
    { method: 'post', url: `${API}/emission-parameters/${parameter.PH.id}/restore` },
  ];

  /** The same route with every identifier replaced by a random one. */
  const unknown = (url: string) =>
    url.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, () => uuidv7());

  it('CC-2: emission routes need emission permissions', async () => {
    const routes = await routesOnA();
    const lists: EndpointCase[] = [
      { method: 'get', url: `${API}/emission-points` },
      { method: 'get', url: `${API}/emission-points/options` },
      { method: 'get', url: `${API}/emission-readings` },
      {
        method: 'post',
        url: `${API}/emission-points`,
        body: { siteId: id.S1, code: 'X_CODE', name: 'DÉMO x', kind: 'AIR' },
      },
      {
        method: 'post',
        url: `${API}/emission-parameters`,
        body: { code: 'X_CODE', labels: labels('x'), unit: 'mg/L' },
      },
    ];
    for (const entry of [...routes, ...parameterRoutes(), ...lists]) {
      await expectPermissionRequired(app, entry, nobody);
    }
    const created = await point();
    const fields = {
      pointId: created.id,
      parameterId: parameter.OIL.id,
      sampledOn: today(),
      value: '1',
    };
    await server().post(`${API}/emission-readings`).field('pointId', created.id).expect(401);
    await record(nobody, fields).expect(403);
    // The parameters are open to any session, filtered: empty for whoever holds nothing.
    await server().get(`${API}/emission-parameters`).expect(401);
    expect((await http(nobody).get('/emission-parameters').expect(200)).body).toEqual({
      items: [],
      canManage: false,
    });
    const read = (await http(readerS1).get('/emission-parameters').expect(200))
      .body as EmissionParameterList;
    expect(read.canManage).toBe(false);
    expect(read.items.map((entry) => entry.code)).toEqual(['DEMO_OIL', 'DEMO_PH']);
    // Parameters are configured on the whole tenant only.
    await http(managerS1)
      .post('/emission-parameters', { code: 'SCOPED', labels: labels('x'), unit: 'mg/L' })
      .expect(403);
    // A parameter manager configures them and sees no point.
    expect(
      (
        (await http(parameterManager).get('/emission-parameters').expect(200))
          .body as EmissionParameterList
      ).canManage,
    ).toBe(true);
    await http(parameterManager).get('/emission-points').expect(403);
    // A reader records nothing and changes nothing.
    await http(readerS1).get('/emission-points/options').expect(403);
    await http(readerS1).get(`/emission-readings/options?pointId=${created.id}`).expect(403);
    await record(readerS1, fields).expect(403);
    await http(readerS1)
      .patch(`/emission-points/${created.id}`, { version: created.version, name: 'DÉMO x' })
      .expect(403);
    expect(await pointOf(readerS1, created.id)).toMatchObject({
      canManage: false,
      canRecord: false,
    });
    // A recorder records and sets no limit.
    expect(await pointOf(recorderS1, created.id)).toMatchObject({
      canManage: false,
      canRecord: true,
    });
    await recorded(recorderS1, fields);
    await addLimit(recorderS1, created.id, { effectiveFrom: today(), maxValue: '1' }).expect(403);
    // Seen on S1 but managed or recorded on S2 only: outside the scope of the role.
    const mixed = await accountWith([READ], { type: 'site', id: id.S1 });
    await grantPermissions(owner, mixed, [MANAGE, RECORD], { type: 'site', id: id.S2 });
    const mixedToken = await tokenOf(mixed);
    const refused = await http(mixedToken)
      .patch(`/emission-points/${created.id}`, { version: created.version, name: 'DÉMO x' })
      .expect(403);
    expect(reasonOf(refused.body)).toBe('outside_scope');
    expect(reasonOf((await record(mixedToken, fields).expect(403)).body)).toBe('outside_scope');
  });

  it('CC-1: a user of another tenant gets the answer of an unknown emission record', async () => {
    const routes = await routesOnA();
    for (const entry of [...routes, ...parameterRoutes()]) {
      await expectInvisibleAcrossTenants(app, entry, unknown(entry.url), tokenB);
    }
    const created = await point();
    const foreign = await record(tokenB, {
      pointId: created.id,
      parameterId: parameter.B.id,
      sampledOn: today(),
      value: '1',
    }).expect(404);
    const missing = await record(tokenB, {
      pointId: uuidv7(),
      parameterId: parameter.B.id,
      sampledOn: today(),
      value: '1',
    }).expect(404);
    expect({ ...foreign.body, requestId: undefined }).toEqual({
      ...missing.body,
      requestId: undefined,
    });
    // A parameter of tenant B is unknown on a point of tenant A.
    await record(managerS1, {
      pointId: created.id,
      parameterId: parameter.B.id,
      sampledOn: today(),
      value: '1',
    }).expect(404);
    await addLimit(managerS1, created.id, {
      parameterId: parameter.B.id,
      effectiveFrom: today(),
      maxValue: '1',
    }).expect(404);
    for (const list of ['/emission-points', '/emission-readings']) {
      expect((await http(tokenB).get(list).expect(200)).body).toMatchObject({
        items: [],
        total: 0,
      });
    }
    expect(
      (
        (await http(tokenB).get('/emission-parameters').expect(200)).body as EmissionParameterList
      ).items.map((entry) => entry.id),
    ).toEqual([parameter.B.id]);
    // A site of tenant A is unknown in tenant B, and the other way round.
    const body = { code: 'X_CODE', name: 'DÉMO x', kind: 'AIR' };
    await http(tokenB)
      .post('/emission-points', { ...body, siteId: id.S1 })
      .expect(404);
    await http(tokenA)
      .post('/emission-points', { ...body, siteId: id.SB })
      .expect(404);
  });

  it('scope: a holder of S1 neither sees nor changes the emissions of S2', async () => {
    // The lists first, while S2 holds only what this test records there.
    const onS2 = await point(managerS2, id.S2);
    await record(managerS1, {
      pointId: onS2.id,
      parameterId: parameter.OIL.id,
      sampledOn: today(),
      value: '1',
    }).expect(404);
    await http(managerS1)
      .post('/emission-points', { siteId: id.S2, code: 'X_CODE', name: 'DÉMO x', kind: 'AIR' })
      .expect(404);
    const onS1 = await point();
    await expectListLimitedToScope(app, `${API}/emission-points?pageSize=100`, managerS2, {
      visibleIds: [onS2.id],
      hiddenIds: [onS1.id],
    });
    const s1Reading = await recorded(managerS1, {
      pointId: onS1.id,
      parameterId: parameter.OIL.id,
      sampledOn: today(),
      value: '1',
    });
    const s2Reading = await recorded(managerS2, {
      pointId: onS2.id,
      parameterId: parameter.OIL.id,
      sampledOn: today(),
      value: '1',
    });
    await expectListLimitedToScope(app, `${API}/emission-readings?pageSize=100`, managerS2, {
      visibleIds: [s2Reading.id],
      hiddenIds: [s1Reading.id],
    });
    const options = (await http(managerS2).get('/emission-points/options').expect(200))
      .body as EmissionPointFormOptions;
    expect(options.sites.map((entry) => entry.id)).toEqual([id.S2]);
    const routes = await routesOnA(id.S2);
    for (const entry of routes) {
      await expectInvisibleOutsideScope(app, entry, unknown(entry.url), managerS1);
    }
  });

  // ------------------------------------------------------------ configuration

  it('a parameter code is unique; code and unit never change; an archived parameter takes nothing', async () => {
    const created = (
      await http(parameterManager)
        .post('/emission-parameters', { code: 'DEMO_NOX', labels: labels('NOx'), unit: 'mg/Nm3' })
        .expect(201)
    ).body as EmissionParameterView;
    const taken = await http(parameterManager)
      .post('/emission-parameters', { code: 'DEMO_NOX', labels: labels('x'), unit: 'mg/L' })
      .expect(409);
    expect(reasonOf(taken.body)).toBe('parameter_code_taken');
    // Only the labels change; the version is checked.
    const renamed = (
      await http(parameterManager)
        .patch(`/emission-parameters/${created.id}`, {
          version: created.version,
          labels: labels('Oxydes (exemple)'),
        })
        .expect(200)
    ).body as EmissionParameterView;
    expect(renamed).toMatchObject({ unit: 'mg/Nm3', labels: labels('Oxydes (exemple)') });
    await http(parameterManager)
      .patch(`/emission-parameters/${created.id}`, { version: created.version, unit: 'g' })
      .expect(400);
    expect(
      reasonOf(
        (
          await http(parameterManager)
            .patch(`/emission-parameters/${created.id}`, {
              version: created.version,
              labels: labels('x'),
            })
            .expect(409)
        ).body,
      ),
    ).toBe('stale_version');
    expect(
      await sqlState(() =>
        sqlA(`UPDATE emission_parameters SET unit = 'g' WHERE id = $1`, [created.id]),
      ),
    ).toBe(CHECK_VIOLATION);
    expect(
      await sqlState(() => sqlA('DELETE FROM emission_parameters WHERE id = $1', [created.id])),
    ).toBe(CHECK_VIOLATION);
    // Archived: no limit, no reading.
    await http(parameterManager).post(`/emission-parameters/${created.id}/archive`).expect(200);
    const target = await point();
    expect(
      reasonOf(
        (
          await addLimit(managerS1, target.id, {
            parameterId: created.id,
            effectiveFrom: today(),
            maxValue: '1',
          }).expect(409)
        ).body,
      ),
    ).toBe('parameter_archived');
    expect(
      reasonOf(
        (
          await record(managerS1, {
            pointId: target.id,
            parameterId: created.id,
            sampledOn: today(),
            value: '1',
          }).expect(409)
        ).body,
      ),
    ).toBe('parameter_archived');
    await http(parameterManager).post(`/emission-parameters/${created.id}/restore`).expect(200);
  });

  it('a point code is unique on its site; site and code never change; an archived point takes nothing', async () => {
    const created = await point(managerS1, id.S1, { code: 'CHEMINEE_A', kind: 'AIR' });
    expect(created).toMatchObject({
      code: 'CHEMINEE_A',
      kind: 'AIR',
      site: { id: id.S1, timeZone: ZONE },
      limits: [],
      readings: [],
      canManage: true,
      canRecord: true,
    });
    const taken = await http(managerS1)
      .post('/emission-points', { siteId: id.S1, code: 'CHEMINEE_A', name: 'DÉMO x', kind: 'AIR' })
      .expect(409);
    expect(reasonOf(taken.body)).toBe('point_code_taken');
    // The same code on another site is another point.
    await point(managerS2, id.S2, { code: 'CHEMINEE_A' });
    const edited = (
      await http(managerS1)
        .patch(`/emission-points/${created.id}`, {
          version: created.version,
          name: 'DÉMO Cheminée chaudière',
          description: 'DÉMO Point de prélèvement en sortie',
        })
        .expect(200)
    ).body as EmissionPointView;
    expect(edited).toMatchObject({ name: 'DÉMO Cheminée chaudière', version: created.version + 1 });
    await http(managerS1)
      .patch(`/emission-points/${created.id}`, { version: edited.version, code: 'OTHER' })
      .expect(400);
    expect(
      await sqlState(() =>
        sqlA(`UPDATE emission_points SET code = 'OTHER' WHERE id = $1`, [created.id]),
      ),
    ).toBe(CHECK_VIOLATION);
    expect(
      await sqlState(() =>
        sqlA('UPDATE emission_points SET site_id = $2 WHERE id = $1', [created.id, id.S2]),
      ),
    ).toBe(CHECK_VIOLATION);
    expect(
      await sqlState(() => sqlA('DELETE FROM emission_points WHERE id = $1', [created.id])),
    ).toBe(CHECK_VIOLATION);
    const archived = (
      await http(managerS1).post(`/emission-points/${created.id}/archive`).expect(200)
    ).body as EmissionPointView;
    expect(archived.archivedAt).not.toBeNull();
    expect(
      reasonOf(
        (
          await addLimit(managerS1, created.id, { effectiveFrom: today(), maxValue: '1' }).expect(
            409,
          )
        ).body,
      ),
    ).toBe('point_archived');
    expect(
      reasonOf(
        (
          await record(managerS1, {
            pointId: created.id,
            parameterId: parameter.OIL.id,
            sampledOn: today(),
            value: '1',
          }).expect(409)
        ).body,
      ),
    ).toBe('point_archived');
    // Archived points leave the default list.
    const listed = (await http(managerS1).get('/emission-points?pageSize=100').expect(200))
      .body as Paginated<{ id: string }>;
    expect(listed.items.map((entry) => entry.id)).not.toContain(created.id);
    await http(managerS1).post(`/emission-points/${created.id}/restore`).expect(200);
    const history = (await http(readerS1).get(`/emission-points/${created.id}/history`).expect(200))
      .body as EmissionPointHistoryEntry[];
    expect(history.map((entry) => entry.action)).toEqual([
      'emission_point.created',
      'emission_point.updated',
      'emission_point.archived',
      'emission_point.restored',
    ]);
  });

  it('a limit is dated, carries its origin, has a bound and is recorded once per day', async () => {
    const created = await point();
    const from = addDays(today(), -30);
    const limited = (
      await addLimit(managerS1, created.id, { effectiveFrom: from, maxValue: '10.5' }).expect(201)
    ).body as EmissionPointView;
    expect(limited.limits).toEqual([
      expect.objectContaining({
        parameter: expect.objectContaining({ id: parameter.OIL.id }),
        effectiveFrom: from,
        minValue: null,
        maxValue: '10.5',
        origin: 'DÉMO Valeur interne (exemple)',
        inForce: true,
      }),
    ]);
    const taken = await addLimit(managerS1, created.id, {
      effectiveFrom: from,
      maxValue: '9',
    }).expect(409);
    expect(reasonOf(taken.body)).toBe('limit_date_taken');
    for (const wrong of [
      { effectiveFrom: today() },
      { effectiveFrom: today(), minValue: '5', maxValue: '4' },
      { effectiveFrom: today(), maxValue: '1.1234567' },
      { effectiveFrom: today(), maxValue: '1', origin: ' ' },
    ]) {
      await addLimit(managerS1, created.id, wrong).expect(400);
    }
    // A range: minimum and maximum, for a parameter of its own.
    const ranged = (
      await addLimit(managerS1, created.id, {
        parameterId: parameter.PH.id,
        effectiveFrom: from,
        minValue: '6',
        maxValue: '9',
      }).expect(201)
    ).body as EmissionPointView;
    expect(ranged.limits).toHaveLength(2);
    const [limit] = await sqlA<{ id: string }>(
      'SELECT id FROM emission_limits WHERE point_id = $1 LIMIT 1',
      [created.id],
    );
    expect(
      await sqlState(() =>
        sqlA('UPDATE emission_limits SET max_value = 99 WHERE id = $1', [limit?.id]),
      ),
    ).toBe(CHECK_VIOLATION);
    expect(
      await sqlState(() => sqlA('DELETE FROM emission_limits WHERE id = $1', [limit?.id])),
    ).toBe(CHECK_VIOLATION);
  });

  // ---------------------------------------------------------------- readings

  it('a reading is compared with the limit in force on its day; a new limit changes no past exceedance', async () => {
    const created = await point();
    const day = (offset: number) => addDays(today(), offset);
    await addLimit(managerS1, created.id, { effectiveFrom: day(-30), maxValue: '10' }).expect(201);
    const reading = (sampledOn: string, value: string) =>
      recorded(recorderS1, {
        pointId: created.id,
        parameterId: parameter.OIL.id,
        sampledOn,
        value,
        method: 'DÉMO Méthode interne',
        laboratory: 'DÉMO Laboratoire',
      });
    const before = await reading(day(-40), '50');
    expect(before).toMatchObject({ result: 'NO_LIMIT', limit: null, actionable: false });
    const exceeded = await reading(day(-5), '10.000001');
    expect(exceeded).toMatchObject({
      number: expect.stringMatching(/^MES-\d{4}$/),
      value: '10.000001',
      result: 'EXCEEDED',
      limit: { effectiveFrom: day(-30), minValue: null, maxValue: '10' },
      limitOrigin: 'DÉMO Valeur interne (exemple)',
      actionable: true,
      canCorrect: true,
    });
    // The bound itself is within the limit.
    expect((await reading(day(-5), '10')).result).toBe('WITHIN');
    // A higher limit from an earlier day: the past exceedance stays as it was recorded.
    await addLimit(managerS1, created.id, { effectiveFrom: day(-10), maxValue: '20' }).expect(201);
    expect(await readingOf(readerS1, exceeded.id)).toMatchObject({
      result: 'EXCEEDED',
      limit: { maxValue: '10' },
    });
    expect((await reading(day(-5), '12')).result).toBe('WITHIN');
    // A minimum: below it is exceeded too.
    await addLimit(managerS1, created.id, {
      parameterId: parameter.PH.id,
      effectiveFrom: day(-30),
      minValue: '6',
      maxValue: '9',
    }).expect(201);
    const low = await recorded(recorderS1, {
      pointId: created.id,
      parameterId: parameter.PH.id,
      sampledOn: day(-1),
      value: '5.9',
    });
    expect(low).toMatchObject({ result: 'EXCEEDED', limit: { minValue: '6', maxValue: '9' } });
    // Whatever the client sends, the database decides the result.
    expect(
      await sqlState(() =>
        sqlA(`UPDATE emission_readings SET result = 'WITHIN' WHERE id = $1`, [exceeded.id]),
      ),
    ).toBe(CHECK_VIOLATION);
    expect(
      await sqlState(() => sqlA('DELETE FROM emission_readings WHERE id = $1', [exceeded.id])),
    ).toBe(CHECK_VIOLATION);
    // The list filters exceedances.
    const listed = (
      await http(readerS1)
        .get(`/emission-readings?pointId=${created.id}&result=EXCEEDED&pageSize=100`)
        .expect(200)
    ).body as Paginated<EmissionReadingSummary>;
    expect(listed.items.map((entry) => entry.id).sort()).toEqual([exceeded.id, low.id].sort());
    // Never in the future, never an unparsable value.
    const future = await record(recorderS1, {
      pointId: created.id,
      parameterId: parameter.OIL.id,
      sampledOn: day(2),
      value: '1',
    }).expect(400);
    expect(reasonOf(future.body)).toBe('future_date');
    for (const value of ['abc', '1.1234567', '']) {
      await record(recorderS1, {
        pointId: created.id,
        parameterId: parameter.OIL.id,
        sampledOn: today(),
        value,
      }).expect(400);
    }
    // A retried reading gives the same reading back.
    const clientId = uuidv7();
    const fields = {
      id: clientId,
      pointId: created.id,
      parameterId: parameter.OIL.id,
      sampledOn: today(),
      value: '3',
    };
    const first = await recorded(recorderS1, fields);
    expect((await recorded(recorderS1, fields)).number).toBe(first.number);
    const reused = await record(recorderS1, { ...fields, value: '4' }).expect(409);
    expect(reasonOf(reused.body)).toBe('id_taken');
  });

  it('the instrument state on the sampling day is kept, and a reading by an instrument not calibrated is flagged', async () => {
    const created = await point();
    const calibrated = await instrument();
    await calibrate(calibrated.id, addDays(today(), -30));
    const never = await instrument();
    const sample = (equipmentId: string, sampledOn = addDays(today(), -5)) => ({
      pointId: created.id,
      parameterId: parameter.OIL.id,
      sampledOn,
      value: '1',
      equipmentId,
    });
    const options = (
      await http(recorderS1).get(`/emission-readings/options?pointId=${created.id}`).expect(200)
    ).body as EmissionReadingFormOptions;
    expect(options.instruments.map((entry) => entry.id)).toEqual(
      expect.arrayContaining([calibrated.id, never.id]),
    );
    const good = await recorded(recorderS1, sample(calibrated.id));
    expect(good).toMatchObject({
      instrument: { id: calibrated.id },
      instrumentState: 'CALIBRATED',
      instrumentFlagged: false,
      instrumentStateNow: 'CALIBRATED',
    });
    // Sampled before the calibration: the state of that day.
    const early = await recorded(recorderS1, sample(calibrated.id, addDays(today(), -40)));
    expect(early).toMatchObject({ instrumentState: 'NEVER_CALIBRATED', instrumentFlagged: true });
    const flagged = await recorded(recorderS1, sample(never.id));
    expect(flagged).toMatchObject({ instrumentState: 'NEVER_CALIBRATED', instrumentFlagged: true });
    const listed = (
      await http(readerS1)
        .get(`/emission-readings?pointId=${created.id}&flagged=true&pageSize=100`)
        .expect(200)
    ).body as Paginated<EmissionReadingSummary>;
    expect(listed.items.map((entry) => entry.id).sort()).toEqual([early.id, flagged.id].sort());
    // Found out of tolerance afterwards: the reading keeps the state of its day, the detail
    // says that day is now to review, and the reading is flagged.
    await calibrate(calibrated.id, today(), '0.9');
    expect(await readingOf(readerS1, good.id)).toMatchObject({
      instrumentState: 'CALIBRATED',
      instrumentStateNow: 'UNDER_REVIEW',
      instrumentFlagged: true,
    });
    // Only a measuring instrument of the site of the point.
    const pump = await instrument(id.S1, category.PUMP.id);
    const elsewhere = await instrument(id.S2);
    for (const equipment of [pump, elsewhere]) {
      expect(reasonOf((await record(recorderS1, sample(equipment.id)).expect(409)).body)).toBe(
        'instrument_unknown',
      );
    }
    expect(
      await sqlState(() =>
        sqlA(
          `INSERT INTO emission_readings (id, tenant_id, number, point_id, parameter_id,
             sampled_on, value, equipment_id, result, created_by)
           VALUES ($1, $2, 'MES-9999', $3, $4, $5, 1, $6, 'NO_LIMIT', $7)`,
          [
            uuidv7(),
            adminA.tenantId,
            created.id,
            parameter.OIL.id,
            today(),
            elsewhere.id,
            adminA.userId,
          ],
        ),
      ),
    ).toBe(CHECK_VIOLATION);
  });

  it('a correction is a new reading with its reason, once per reading, of the same parameter', async () => {
    const created = await point();
    await addLimit(managerS1, created.id, {
      effectiveFrom: addDays(today(), -30),
      maxValue: '10',
    }).expect(201);
    const wrong = await recorded(recorderS1, {
      pointId: created.id,
      parameterId: parameter.OIL.id,
      sampledOn: addDays(today(), -2),
      value: '100',
    });
    expect(wrong.result).toBe('EXCEEDED');
    const base = {
      pointId: created.id,
      parameterId: parameter.OIL.id,
      sampledOn: addDays(today(), -2),
      value: '1.00',
      correctsReadingId: wrong.id,
    };
    // A correction carries a reason, and only a correction does.
    await record(recorderS1, base).expect(400);
    await record(recorderS1, {
      pointId: created.id,
      parameterId: parameter.OIL.id,
      sampledOn: today(),
      value: '1',
      correctionReason: 'DÉMO x',
    }).expect(400);
    const mismatch = await record(recorderS1, {
      ...base,
      parameterId: parameter.PH.id,
      correctionReason: 'DÉMO Erreur d’unité',
    }).expect(409);
    expect(reasonOf(mismatch.body)).toBe('correction_mismatch');
    const fixed = await recorded(recorderS1, {
      ...base,
      correctionReason: 'DÉMO Erreur de saisie',
    });
    expect(fixed).toMatchObject({
      value: '1',
      result: 'WITHIN',
      corrects: { id: wrong.id, number: wrong.number },
      correctionReason: 'DÉMO Erreur de saisie',
    });
    expect(await readingOf(readerS1, wrong.id)).toMatchObject({
      correctedBy: { id: fixed.id },
      canCorrect: false,
      actionable: false,
    });
    const twice = await record(recorderS1, {
      ...base,
      correctionReason: 'DÉMO Encore',
    }).expect(409);
    expect(reasonOf(twice.body)).toBe('not_correctable');
    // A corrected reading leaves the list unless asked for.
    const ids = async (query: string) =>
      (
        (await http(readerS1).get(`/emission-readings?pointId=${created.id}${query}`).expect(200))
          .body as Paginated<EmissionReadingSummary>
      ).items.map((entry) => entry.id);
    expect(await ids('')).toEqual([fixed.id]);
    expect((await ids('&includeCorrected=true')).sort()).toEqual([fixed.id, wrong.id].sort());
    const history = (await http(readerS1).get(`/emission-points/${created.id}/history`).expect(200))
      .body as EmissionPointHistoryEntry[];
    expect(history.at(-1)).toMatchObject({
      action: 'emission_point.reading_recorded',
      reference: fixed.number,
      reason: 'DÉMO Erreur de saisie',
    });
  });

  it('a laboratory report is kept with its reading, downloaded by a signed link, and out of /files', async () => {
    const created = await point();
    const reading = await recorded(
      recorderS1,
      {
        pointId: created.id,
        parameterId: parameter.OIL.id,
        sampledOn: today(),
        value: '2',
      },
      { content: pdf('report'), name: 'rapport-labo.pdf' },
    );
    expect(reading.report).toMatchObject({
      name: 'rapport-labo.pdf',
      mediaType: 'application/pdf',
    });
    const link = (
      await http(readerS1).post(`/emission-readings/${reading.id}/report/download-link`).expect(200)
    ).body as { url: string };
    expect(link.url).toContain('/files/');
    const listed = (await http(tokenA).get('/files?pageSize=100').expect(200)).body as Paginated<{
      originalName: string;
    }>;
    expect(listed.items.map((entry) => entry.originalName)).not.toContain('rapport-labo.pdf');
    // Without a report there is no link.
    const bare = await recorded(recorderS1, {
      pointId: created.id,
      parameterId: parameter.OIL.id,
      sampledOn: today(),
      value: '2',
    });
    await http(readerS1).post(`/emission-readings/${bare.id}/report/download-link`).expect(404);
    const events = await sqlA<{ action: string }>(
      `SELECT action FROM audit_events WHERE resource_id = $1 ORDER BY occurred_at, id`,
      [created.id],
    );
    expect(events.map((entry) => entry.action)).toEqual([
      'emission_point.created',
      'emission_point.reading_recorded',
      'emission_point.report_link_issued',
      'emission_point.reading_recorded',
    ]);
  });

  it('an exceedance not corrected is the source of a corrective action', async () => {
    const created = await point();
    await addLimit(managerS1, created.id, {
      effectiveFrom: addDays(today(), -30),
      maxValue: '10',
    }).expect(201);
    const sample = (value: string) => ({
      pointId: created.id,
      parameterId: parameter.OIL.id,
      sampledOn: addDays(today(), -1),
      value,
    });
    const exceeded = await recorded(recorderS1, sample('15'));
    const within = await recorded(recorderS1, sample('5'));
    const action = (sourceId: string, title = 'DÉMO Contrôler le séparateur') =>
      http(capaManager).post('/capa', {
        source: { type: 'EMISSION_READING', id: sourceId },
        type: 'CORRECTIVE',
        priority: 'HIGH',
        title,
        ownerId: capaManagerAccount.userId,
        dueDate: addDays(today(), 10),
      });
    const createdAction = (await action(exceeded.id).expect(201)).body as {
      siteId: string;
      source: { type: string; reference: string };
    };
    expect(createdAction).toMatchObject({
      siteId: id.S1,
      source: { type: 'EMISSION_READING', reference: exceeded.number },
    });
    // A reading within its limit is no source.
    await action(within.id).expect(404);
    // Corrected, it takes no new action.
    await recorded(recorderS1, {
      ...sample('9'),
      correctsReadingId: exceeded.id,
      correctionReason: 'DÉMO Dilution mal reportée',
    });
    expect(reasonOf((await action(exceeded.id, 'DÉMO Trop tard').expect(409)).body)).toBe(
      'source_closed',
    );
    // An exceedance of another site is unknown to whoever acts on S1.
    const onS2 = await point(managerS2, id.S2);
    await addLimit(managerS2, onS2.id, {
      effectiveFrom: addDays(today(), -30),
      maxValue: '1',
    }).expect(201);
    const elsewhere = await recorded(managerS2, {
      pointId: onS2.id,
      parameterId: parameter.OIL.id,
      sampledOn: today(),
      value: '2',
    });
    await action(elsewhere.id).expect(404);
  });
});
