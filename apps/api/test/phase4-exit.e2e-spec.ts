import { PERMISSIONS, type PermissionKey, todayIn } from '@qhse/shared';
import type pg from 'pg';
import request from 'supertest';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { uuidv7 } from '../src/tenancy/index.js';
import { createTestApp, type TestApp } from './create-test-app.js';
import { type Account, addUser, FakeClock, openSession, seedAccount } from './support/auth.js';
import { createOwnerClient, resetDatabase } from './support/db.js';
import { SAMPLE_FILES } from './support/sample-files.js';
import { asTenant } from './support/tenants.js';

const ZONE = 'Africa/Brazzaville';
const SITE = { countryCode: 'CG', timeZone: ZONE, currencyCode: 'XAF' };
const P = PERMISSIONS;
const DAY = 86_400;
const labels = (text: string) => ({ fr: `DÉMO ${text}`, en: `DEMO ${text}` });
const pdf = (tag: string) => Buffer.concat([SAMPLE_FILES.pdf(), Buffer.from(`%${tag}\n`)]);

/** Every permission of the equipment and environment modules, on one site. */
const PHASE4: readonly PermissionKey[] = [
  P.EQUIPMENT_READ,
  P.EQUIPMENT_MANAGE,
  P.EQUIPMENT_CHECK,
  P.EQUIPMENT_CALIBRATE,
  P.WASTE_READ,
  P.WASTE_MANAGE,
  P.EMISSION_READ,
  P.EMISSION_RECORD,
  P.EMISSION_MANAGE,
  P.CAPA_READ,
  P.CAPA_MANAGE,
];

interface Availability {
  available: boolean;
  reasons: string[];
}
interface Equipment {
  id: string;
  number: string;
  label: string;
  status: string;
  version: number;
}
interface ChecksView {
  today: string;
  availability: Availability;
  plans: { id: string; version: number; nextDueOn: string; lastResult: string | null }[];
}
interface Manifest {
  id: string;
  status: string;
  version: number;
  blockers: string[];
  availableActions: string[];
  receiptFiles: { id: string }[];
}
interface Reading {
  id: string;
  number: string;
  result: string;
  actionable: boolean;
  limit: { maxValue: string | null } | null;
}

function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * Exit criterion of Phase 4 (lot P4-11), through the real login and the real HTTP routes,
 * on a fake server clock. A critical pump becomes unavailable once its mandatory check is
 * overdue, then because its check is non-conforming, without that state ever being written,
 * and available again after a conforming check; a measuring instrument is unavailable until
 * calibrated within tolerance. Its label leads to it for an authorised user only. A waste
 * manifest is removed only by a qualified collector and closed only once received with its
 * receipt file. A reading above the limit in force on its day is flagged and becomes the
 * source of an action. Everything produced is then replayed by a user of another tenant and
 * by a user of another site of the same tenant, both holding every permission: they reach
 * nothing.
 *
 * Tenant A: company C1 ── sites S1 (where everything happens) and S2.
 * Tenant B: CB ── SB.
 */
describe('Phase 4 exit (lot P4-11)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let clock: FakeClock;
  let adminA: Account;
  const id = {} as Record<'C1' | 'S1' | 'S2' | 'CB' | 'SB', string>;

  /** Accounts by their first token: requests send the account's latest one. */
  const accounts = new Map<string, Account>();
  const latest = new Map<string, string>();
  const current = (token: string) => latest.get(token) ?? token;
  /** Moves the server clock; access tokens do not outlive it, so every session is reopened. */
  async function advance(seconds: number): Promise<void> {
    clock.advance(seconds);
    app.get(RateLimiter).reset();
    for (const [first, account] of accounts) {
      latest.set(first, (await openSession(app, account)).accessToken);
    }
  }
  const server = () => request(app.getHttpServer());
  const http = (token: string) => {
    const auth = { Authorization: `Bearer ${current(token)}` };
    return {
      get: (url: string) => server().get(`/api/v1${url}`).set(auth),
      post: (url: string, body: object = {}) => server().post(`/api/v1${url}`).set(auth).send(body),
      put: (url: string, body: object) => server().put(`/api/v1${url}`).set(auth).send(body),
      patch: (url: string, body: object) => server().patch(`/api/v1${url}`).set(auth).send(body),
    };
  };
  const multipart = (token: string, url: string, fields: Record<string, string>, file?: Buffer) => {
    let req = server()
      .post(`/api/v1${url}`)
      .set('Authorization', `Bearer ${current(token)}`);
    for (const [name, value] of Object.entries(fields)) req = req.field(name, value);
    return file ? req.attach('file', file, { filename: 'justificatif.pdf' }) : req;
  };
  async function tokenOf(account: Account): Promise<string> {
    app.get(RateLimiter).reset();
    const token = (await openSession(app, account)).accessToken;
    accounts.set(token, account);
    return token;
  }
  let counter = 0;
  async function accountWith(
    permissions: readonly PermissionKey[],
    scope?: { type: 'site'; id: string },
  ): Promise<{ token: string; account: Account }> {
    counter += 1;
    const account = await addUser(owner, adminA, `exit4-${String(counter)}`, {
      permissions,
      scope,
    });
    return { token: await tokenOf(account), account };
  }
  const today = () => todayIn(ZONE, clock.now());
  const reasonOf = (body: unknown) => (body as { details?: { reason?: string } }).details?.reason;
  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, adminA.tenantId, async () => (await owner.query<T>(sql, values)).rows);

  let admin: string;
  let adminB: string;
  /** People of S1, each with only what their part needs. */
  let technician: string;
  let wasteManager: string;
  let environment: string;
  let capaManager: { token: string; account: Account };
  /** Every permission of the phase, on S2 only. */
  let outsiderS2: string;

  const ref = {} as Record<'pump' | 'gauge' | 'checkType' | 'wasteType' | 'parameter', string>;
  let collector: { id: string; version: number };

  /** What the scenario produced, replayed at the end. */
  const done = {} as {
    pump: Equipment;
    gauge: Equipment;
    lotId: string;
    manifest: Manifest;
    pointId: string;
    exceeded: Reading;
  };

  const checksOf = async (token: string, equipmentId: string) =>
    (await http(token).get(`/equipment/${equipmentId}/checks`).expect(200)).body as ChecksView;
  const availabilityOf = async (equipmentId: string) =>
    (await checksOf(technician, equipmentId)).availability;
  const manifestOf = async (manifestId: string) =>
    (await http(wasteManager).get(`/waste-manifests/${manifestId}`).expect(200)).body as Manifest;
  const moveManifest = (manifest: Manifest, action: string) =>
    http(wasteManager).post(`/waste-manifests/${manifest.id}/transitions`, {
      action,
      version: manifest.version,
    });

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'exit4-alpha', { administrator: true });
    const accountB = await seedAccount(owner, 'exit4-bravo', { administrator: true });
    clock = new FakeClock();
    app = await createTestApp({}, { clock });
    admin = await tokenOf(adminA);
    adminB = await tokenOf(accountB);

    const company = async (token: string, code: string) =>
      (
        await http(token)
          .post('/companies', { code, name: `DÉMO ${code}` })
          .expect(201)
      ).body.id as string;
    const site = async (token: string, companyId: string, code: string) =>
      (
        await http(token)
          .post('/sites', { companyId, code, name: `DÉMO ${code}`, ...SITE })
          .expect(201)
      ).body.id as string;
    id.C1 = await company(admin, 'C1');
    id.S1 = await site(admin, id.C1, 'S1');
    id.S2 = await site(admin, id.C1, 'S2');
    id.CB = await company(adminB, 'CB');
    id.SB = await site(adminB, id.CB, 'SB');

    // Reference data of tenant A: data of the tenant, never constants of the code.
    const category = async (code: string, measuringInstrument: boolean) =>
      (
        await http(admin)
          .post('/equipment-categories', { code, labels: labels(code), measuringInstrument })
          .expect(201)
      ).body.id as string;
    ref.pump = await category('FIRE_PUMP', false);
    ref.gauge = await category('GAUGE', true);
    ref.checkType = (
      await http(admin)
        .post('/equipment-check-types', {
          code: 'VISUAL',
          labels: labels('Contrôle visuel'),
          kind: 'INSPECTION',
          intervalMonths: 6,
        })
        .expect(201)
    ).body.id as string;
    ref.wasteType = (
      await http(admin)
        .post('/waste-types', {
          code: 'DEMO_RAGS',
          labels: labels('Chiffons souillés'),
          hazardous: true,
          unit: 'KG',
          routes: [{ code: 'DEMO_ROUTE_A', labels: labels('Filière A (exemple)') }],
        })
        .expect(201)
    ).body.id as string;
    ref.parameter = (
      await http(admin)
        .post('/emission-parameters', {
          code: 'DEMO_OIL',
          labels: labels('Hydrocarbures (exemple)'),
          unit: 'mg/L',
        })
        .expect(201)
    ).body.id as string;
    // A collector not qualified yet.
    collector = (await http(admin).post('/contractors', { name: 'DÉMO Collecteur' }).expect(201))
      .body as { id: string; version: number };

    const s1 = { type: 'site', id: id.S1 } as const;
    technician = (
      await accountWith(
        [P.EQUIPMENT_READ, P.EQUIPMENT_MANAGE, P.EQUIPMENT_CHECK, P.EQUIPMENT_CALIBRATE],
        s1,
      )
    ).token;
    wasteManager = (await accountWith([P.WASTE_READ, P.WASTE_MANAGE], s1)).token;
    environment = (await accountWith([P.EMISSION_READ, P.EMISSION_RECORD, P.EMISSION_MANAGE], s1))
      .token;
    capaManager = await accountWith([P.CAPA_READ, P.CAPA_MANAGE, P.EMISSION_READ], s1);
    outsiderS2 = (await accountWith(PHASE4, { type: 'site', id: id.S2 })).token;
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  it('a critical pump is unavailable once its mandatory check is overdue or non-conforming, never written, until a conforming check', async () => {
    const pump = (
      await http(technician)
        .post('/equipment', {
          siteId: id.S1,
          categoryId: ref.pump,
          name: 'DÉMO Pompe incendie',
          criticality: 'CRITICAL',
        })
        .expect(201)
    ).body as Equipment;
    const planned = (
      await http(technician)
        .post(`/equipment/${pump.id}/check-plans`, {
          checkTypeId: ref.checkType,
          mandatory: true,
          firstDueOn: addDays(today(), 1),
        })
        .expect(201)
    ).body as ChecksView;
    const plan = planned.plans[0];
    if (!plan) throw new Error('plan');
    expect(planned.availability).toEqual({ available: true, reasons: [] });

    // Two days later on the server clock, the check is overdue: unavailable.
    await advance(2 * DAY);
    expect(await availabilityOf(pump.id)).toEqual({
      available: false,
      reasons: ['check_overdue'],
    });
    // Nothing was written: the state is derived on the day of the site.
    const stored = async () =>
      (
        await sqlA<{ status: string; version: number }>(
          `SELECT status::text, version FROM equipment WHERE id = $1`,
          [pump.id],
        )
      )[0];
    expect(await stored()).toEqual({ status: 'IN_SERVICE', version: pump.version });

    const check = (result: string) =>
      multipart(technician, `/equipment/${pump.id}/checks`, {
        planId: plan.id,
        performedOn: today(),
        performedBy: 'DÉMO Organisme de contrôle',
        result,
        ...(result === 'CONFORMING' ? {} : { observations: 'DÉMO Garniture qui fuit' }),
      }).expect(201);
    // A non-conforming check: still unavailable, for another reason.
    const failed = (await check('NONCONFORMING')).body as ChecksView;
    expect(failed.availability).toEqual({ available: false, reasons: ['nonconforming'] });
    expect(failed.plans[0]).toMatchObject({
      lastResult: 'NONCONFORMING',
      nextDueOn: expect.any(String) as string,
    });
    // A conforming check makes it available again.
    const passed = (await check('CONFORMING')).body as ChecksView;
    expect(passed.availability).toEqual({ available: true, reasons: [] });
    expect(await stored()).toEqual({ status: 'IN_SERVICE', version: pump.version });
    done.pump = (await http(technician).get(`/equipment/${pump.id}`).expect(200)).body as Equipment;
  });

  it('a measuring instrument is unavailable until calibrated within tolerance', async () => {
    const gauge = (
      await http(technician)
        .post('/equipment', {
          siteId: id.S1,
          categoryId: ref.gauge,
          name: 'DÉMO Manomètre',
          criticality: 'IMPORTANT',
        })
        .expect(201)
    ).body as Equipment;
    expect(await availabilityOf(gauge.id)).toEqual({
      available: false,
      reasons: ['calibration_missing'],
    });
    const calibrate = (asFoundDeviation: string) =>
      multipart(technician, `/equipment/${gauge.id}/calibrations`, {
        performedOn: today(),
        performedBy: 'DÉMO Laboratoire',
        quantity: 'Pression',
        unit: 'bar',
        tolerance: '0.5',
        asFoundDeviation,
        intervalMonths: '12',
      }).expect(201);
    await calibrate('0.9');
    expect(await availabilityOf(gauge.id)).toEqual({
      available: false,
      reasons: ['out_of_tolerance'],
    });
    await calibrate('0.5');
    expect(await availabilityOf(gauge.id)).toEqual({ available: true, reasons: [] });
    done.gauge = gauge;
  });

  it('a label leads to its equipment for an authorised user, and answers like an unknown one elsewhere', async () => {
    const { pump } = done;
    expect(pump).toBeDefined();
    expect(pump.label).not.toContain(pump.number);
    expect(
      (await http(technician).get(`/equipment-labels/${pump.label}`).expect(200)).body,
    ).toEqual({ equipmentId: pump.id });
    const unknown = await http(technician)
      .get(`/equipment-labels/${pump.label.slice(1)}${pump.label.startsWith('A') ? 'B' : 'A'}`)
      .expect(404);
    for (const token of [adminB, outsiderS2]) {
      const response = await http(token).get(`/equipment-labels/${pump.label}`).expect(404);
      // The same answer as an unknown label, request identifier aside.
      expect({ ...response.body, requestId: undefined }).toEqual({
        ...unknown.body,
        requestId: undefined,
      });
    }
  });

  it('a waste manifest is removed only by a qualified collector, and closed only once received with its receipt file', async () => {
    const lot = (
      await http(wasteManager)
        .post('/waste-lots', {
          siteId: id.S1,
          typeId: ref.wasteType,
          quantity: '12.5',
          producedOn: today(),
          storageLocation: 'DÉMO Aire de stockage',
        })
        .expect(201)
    ).body as { id: string };
    const draft = (
      await http(wasteManager)
        .post('/waste-manifests', {
          siteId: id.S1,
          typeId: ref.wasteType,
          collectorId: collector.id,
          carrier: 'DÉMO Transporteur',
          destination: 'DÉMO Installation de traitement',
          plannedRouteCode: 'DEMO_ROUTE_A',
        })
        .expect(201)
    ).body as Manifest;
    let manifest = (
      await http(wasteManager)
        .put(`/waste-manifests/${draft.id}/lots`, { version: draft.version, lotIds: [lot.id] })
        .expect(200)
    ).body as Manifest;
    expect(manifest.blockers).toEqual(['collector_not_cleared']);
    expect(reasonOf((await moveManifest(manifest, 'remove').expect(409)).body)).toBe(
      'collector_not_cleared',
    );

    // Qualified by the person whose role allows it, the collector may take the waste.
    await http(admin)
      .post(`/contractors/${collector.id}/transitions`, {
        action: 'qualify',
        version: collector.version,
      })
      .expect(200);
    manifest = await manifestOf(manifest.id);
    expect(manifest.blockers).toEqual([]);
    manifest = (await moveManifest(manifest, 'remove').expect(200)).body as Manifest;
    expect(manifest).toMatchObject({ status: 'REMOVED', blockers: ['receipt_missing'] });
    expect(reasonOf((await moveManifest(manifest, 'receive').expect(409)).body)).toBe(
      'receipt_missing',
    );

    manifest = (
      await http(wasteManager)
        .put(`/waste-manifests/${manifest.id}/receipt`, {
          version: manifest.version,
          receivedOn: today(),
          receivedQuantity: '12.5',
          actualRouteCode: 'DEMO_ROUTE_A',
        })
        .expect(200)
    ).body as Manifest;
    manifest = (await moveManifest(manifest, 'receive').expect(200)).body as Manifest;
    expect(manifest).toMatchObject({ status: 'RECEIVED', blockers: ['receipt_file_required'] });
    expect(reasonOf((await moveManifest(manifest, 'close').expect(409)).body)).toBe(
      'receipt_file_required',
    );
    manifest = (
      await multipart(
        wasteManager,
        `/waste-manifests/${manifest.id}/receipt-files`,
        {},
        pdf('r'),
      ).expect(201)
    ).body as Manifest;
    manifest = (await moveManifest(manifest, 'close').expect(200)).body as Manifest;
    expect(manifest.status).toBe('CLOSED');
    done.lotId = lot.id;
    done.manifest = manifest;
  });

  it('a reading above the limit in force on its day is flagged and becomes the source of an action', async () => {
    const point = (
      await http(environment)
        .post('/emission-points', {
          siteId: id.S1,
          code: 'REJ_1',
          name: 'DÉMO Rejet du séparateur',
          kind: 'LIQUID',
        })
        .expect(201)
    ).body as { id: string };
    const limit = (effectiveFrom: string, maxValue: string) =>
      http(environment)
        .post(`/emission-points/${point.id}/limits`, {
          parameterId: ref.parameter,
          origin: 'DÉMO Valeur interne (exemple)',
          effectiveFrom,
          maxValue,
        })
        .expect(201);
    await limit(addDays(today(), -30), '10');
    const reading = async (value: string) =>
      (
        await multipart(environment, '/emission-readings', {
          pointId: point.id,
          parameterId: ref.parameter,
          sampledOn: addDays(today(), -1),
          value,
        }).expect(201)
      ).body as Reading;
    const exceeded = await reading('12');
    expect(exceeded).toMatchObject({
      result: 'EXCEEDED',
      actionable: true,
      limit: { maxValue: '10' },
    });
    const within = await reading('5');
    expect(within).toMatchObject({ result: 'WITHIN', actionable: false });

    // A limit raised afterwards from an earlier day changes no past exceedance.
    await limit(addDays(today(), -10), '20');
    expect(
      (await http(environment).get(`/emission-readings/${exceeded.id}`).expect(200)).body,
    ).toMatchObject({ result: 'EXCEEDED', limit: { maxValue: '10' } });

    const action = (sourceId: string) =>
      http(capaManager.token).post('/capa', {
        source: { type: 'EMISSION_READING', id: sourceId },
        type: 'CORRECTIVE',
        priority: 'HIGH',
        title: 'DÉMO Contrôler le séparateur',
        ownerId: capaManager.account.userId,
        dueDate: addDays(today(), 10),
      });
    expect((await action(exceeded.id).expect(201)).body).toMatchObject({
      siteId: id.S1,
      source: { type: 'EMISSION_READING', reference: exceeded.number },
    });
    // A reading within its limit is no source.
    await action(within.id).expect(404);
    done.pointId = point.id;
    done.exceeded = exceeded;
  });

  /** Every route about what the scenario produced, replayed by `token`. */
  function replay(token: string) {
    const { pump, gauge, lotId, manifest, pointId, exceeded } = done;
    const api = http(token);
    const version = { version: 99 };
    const fileId = manifest.receiptFiles[0]?.id ?? uuidv7();
    return [
      ['GET equipment', api.get(`/equipment/${pump.id}`)],
      ['GET equipment history', api.get(`/equipment/${pump.id}/history`)],
      ['PATCH equipment', api.patch(`/equipment/${pump.id}`, { ...version, name: 'DÉMO x' })],
      [
        'take out of service',
        api.post(`/equipment/${pump.id}/transitions`, {
          action: 'take_out_of_service',
          ...version,
          reason: 'DÉMO rejeu',
        }),
      ],
      ['regenerate label', api.post(`/equipment/${pump.id}/label`, { ...version, reason: 'x' })],
      ['GET label', api.get(`/equipment-labels/${pump.label}`)],
      ['GET checks', api.get(`/equipment/${pump.id}/checks`)],
      ['GET calibrations', api.get(`/equipment/${gauge.id}/calibrations`)],
      ['GET waste lot', api.get(`/waste-lots/${lotId}`)],
      ['GET manifest', api.get(`/waste-manifests/${manifest.id}`)],
      ['GET manifest history', api.get(`/waste-manifests/${manifest.id}/history`)],
      ['GET manifest pdf', api.get(`/waste-manifests/${manifest.id}/pdf`)],
      [
        'reopen manifest',
        api.post(`/waste-manifests/${manifest.id}/transitions`, { action: 'cancel', ...version }),
      ],
      [
        'receipt download link',
        api.post(`/waste-manifests/${manifest.id}/receipt-files/${fileId}/download-link`),
      ],
      ['GET emission point', api.get(`/emission-points/${pointId}`)],
      [
        'add limit',
        api.post(`/emission-points/${pointId}/limits`, {
          parameterId: uuidv7(),
          origin: 'DÉMO rejeu',
          effectiveFrom: today(),
          maxValue: '1',
        }),
      ],
      ['GET reading', api.get(`/emission-readings/${exceeded.id}`)],
      [
        'action from the reading',
        api.post('/capa', {
          source: { type: 'EMISSION_READING', id: exceeded.id },
          type: 'CORRECTIVE',
          priority: 'HIGH',
          title: 'DÉMO rejeu',
          ownerId: uuidv7(),
          dueDate: addDays(today(), 10),
        }),
      ],
    ] as const;
  }

  async function expectNothingReached(token: string): Promise<void> {
    for (const [label, call] of replay(token)) {
      const response = await call;
      expect([label, response.status, (response.body as { code?: string }).code]).toEqual([
        label,
        404,
        'NOT_FOUND',
      ]);
    }
    const lists = await Promise.all(
      [
        '/equipment?pageSize=100',
        '/equipment-checks/due',
        '/waste-lots?pageSize=100',
        '/waste-manifests?pageSize=100',
        '/emission-points',
        '/emission-readings?pageSize=100',
        '/capa?pageSize=100',
      ].map(async (url) => JSON.stringify((await http(token).get(url).expect(200)).body)),
    );
    const { pump, gauge, lotId, manifest, pointId, exceeded } = done;
    for (const record of [pump.id, gauge.id, lotId, manifest.id, pointId, exceeded.id]) {
      expect(lists.some((list) => list.includes(record))).toBe(false);
    }
  }

  it('replayed by a user of another tenant holding every permission, reaches nothing', async () => {
    expect(done.exceeded).toBeDefined();
    await expectNothingReached(adminB);
  });

  it('replayed by a user of another site of the same tenant holding every permission, reaches nothing', async () => {
    expect(done.exceeded).toBeDefined();
    await expectNothingReached(outsiderS2);
  });

  it('left nothing changed by the refused replays', async () => {
    const rows = await sqlA<{ equipment: string; label: string; manifest: string; limits: string }>(
      `SELECT (SELECT status::text FROM equipment WHERE id = $1) AS equipment,
              (SELECT label FROM equipment WHERE id = $1) AS label,
              (SELECT status::text FROM waste_manifests WHERE id = $2) AS manifest,
              (SELECT count(*) FROM emission_limits WHERE point_id = $3)::text AS limits`,
      [done.pump.id, done.manifest.id, done.pointId],
    );
    expect(rows).toEqual([
      { equipment: 'IN_SERVICE', label: done.pump.label, manifest: 'CLOSED', limits: '2' },
    ]);
  });
});
