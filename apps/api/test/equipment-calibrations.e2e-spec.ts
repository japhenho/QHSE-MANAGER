import {
  addDays,
  addMonths,
  type EquipmentCalibrationDueItem,
  type EquipmentCalibrationsView,
  type EquipmentCategoryView,
  type EquipmentChecksView,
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
  expectPermissionRequired,
} from './support/endpoint-contract.js';
import { SAMPLE_FILES } from './support/sample-files.js';
import { asTenant, sqlState } from './support/tenants.js';

const P = PERMISSIONS;
const READ = P.EQUIPMENT_READ;
const MANAGE = P.EQUIPMENT_MANAGE;
const CALIBRATE = P.EQUIPMENT_CALIBRATE;
const API = '/api/v1';
const pdf = (tag: string) => Buffer.concat([SAMPLE_FILES.pdf(), Buffer.from(`%${tag}\n`)]);

interface CalibrationFields {
  id?: string;
  performedOn: string;
  performedBy?: string;
  quantity?: string;
  unit?: string;
  rangeMin?: string;
  rangeMax?: string;
  tolerance?: string;
  asFoundDeviation: string;
  asLeftDeviation?: string;
  intervalMonths?: number;
  observations?: string;
  correctsCalibrationId?: string;
  correctionReason?: string;
}

/** Calibrations of measuring instruments (lot P4-03). Tenant A: C1 ── S1, S2; B: CB ── SB. */
describe('Equipment calibrations (lot P4-03)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let adminA: Account;
  let tokenA: string;
  let tokenB: string;
  const id = {} as Record<'C1' | 'S1' | 'S2' | 'CB' | 'SB', string>;
  const category = {} as Record<'INSTRUMENT' | 'PUMP' | 'B', EquipmentCategoryView>;
  /** Reads, manages and calibrates the equipment of S1. */
  let managerS1: string;
  /** Reads and calibrates the equipment of S1. */
  let calibratorS1: string;
  /** Reads the equipment of S1. */
  let readerS1: string;
  /** Holds nothing. */
  let nobody: string;
  /** Reads, manages and calibrates the equipment of S2 only. */
  let managerS2: string;

  const server = () => request(app.getHttpServer());
  const http = (token: string) => {
    const auth = { Authorization: `Bearer ${token}` };
    return {
      get: (url: string) => server().get(`${API}${url}`).set(auth),
      post: (url: string, body: object = {}) => server().post(`${API}${url}`).set(auth).send(body),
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
    return addUser(owner, adminA, `calibration-user${String(counter)}`, { permissions, scope });
  }
  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, adminA.tenantId, async () => (await owner.query<T>(sql, values)).rows);

  async function registered(
    token: string,
    siteId = id.S1,
    categoryId = category.INSTRUMENT.id,
  ): Promise<EquipmentView> {
    return (
      await http(token)
        .post('/equipment', {
          siteId,
          categoryId,
          name: 'DÉMO Manomètre',
          criticality: 'IMPORTANT',
        })
        .expect(201)
    ).body as EquipmentView;
  }
  const calibrationsOf = async (token: string, equipmentId: string) =>
    (await http(token).get(`/equipment/${equipmentId}/calibrations`).expect(200))
      .body as EquipmentCalibrationsView;
  function record(
    token: string,
    equipmentId: string,
    fields: CalibrationFields,
    file?: { content: Buffer; name: string },
  ) {
    const all: Record<string, string | number | undefined> = {
      performedBy: 'DÉMO Laboratoire',
      quantity: 'Pression',
      unit: 'bar',
      tolerance: '0.5',
      intervalMonths: 12,
      ...fields,
    };
    let req = server()
      .post(`${API}/equipment/${equipmentId}/calibrations`)
      .set('Authorization', `Bearer ${token}`);
    for (const [name, value] of Object.entries(all)) {
      if (value !== undefined) req = req.field(name, String(value));
    }
    return file ? req.attach('file', file.content, { filename: file.name }) : req;
  }
  /** An instrument of a site, and the day of that site. */
  async function instrument(siteId = id.S1) {
    const token = siteId === id.S1 ? managerS1 : managerS2;
    const equipment = await registered(token, siteId);
    const { today } = await calibrationsOf(token, equipment.id);
    return { equipment, today, token };
  }

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'calibrations-alpha', { administrator: true });
    const adminB = await seedAccount(owner, 'calibrations-bravo', { administrator: true });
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
    id.CB = await company(tokenB, 'CB');
    id.SB = await site(tokenB, id.CB, 'SB');
    category.INSTRUMENT = await newCategory(tokenA, 'GAUGE', true);
    category.PUMP = await newCategory(tokenA, 'FIRE_PUMP', false);
    category.B = await newCategory(tokenB, 'GAUGE', true);

    const s1 = { type: 'site', id: id.S1 } as const;
    const s2 = { type: 'site', id: id.S2 } as const;
    managerS1 = await tokenOf(await accountWith([READ, MANAGE, CALIBRATE], s1));
    calibratorS1 = await tokenOf(await accountWith([READ, CALIBRATE], s1));
    readerS1 = await tokenOf(await accountWith([READ], s1));
    nobody = await tokenOf(await accountWith([]));
    managerS2 = await tokenOf(await accountWith([READ, MANAGE, CALIBRATE], s2));
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  // ---------------------------------------------------------- access contract

  /** One of each route about one instrument, with a calibration and its report. */
  async function routesOn(siteId: string): Promise<EndpointCase[]> {
    const { equipment, today, token } = await instrument(siteId);
    const view = (
      await record(
        token,
        equipment.id,
        { performedOn: today, asFoundDeviation: '0.1' },
        { content: pdf(`routes-${siteId}`), name: 'rapport.pdf' },
      ).expect(201)
    ).body as EquipmentCalibrationsView;
    const [calibration] = view.calibrations;
    if (!calibration) throw new Error('calibration');
    const e = `${API}/equipment/${equipment.id}`;
    return [
      { method: 'get', url: `${e}/calibrations` },
      {
        method: 'post',
        url: `${e}/calibrations`,
        body: {
          performedOn: today,
          performedBy: 'DÉMO x',
          quantity: 'Pression',
          unit: 'bar',
          tolerance: '0.5',
          asFoundDeviation: '0',
          intervalMonths: 12,
        },
      },
      { method: 'post', url: `${e}/calibrations/${calibration.id}/report/download-link` },
    ];
  }

  /** The same route with every identifier replaced by a random one. */
  const unknown = (url: string) =>
    url.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, () => uuidv7());

  it('CC-2: calibration routes need equipment read or calibrate permissions', async () => {
    const routes = await routesOn(id.S1);
    const lists: EndpointCase[] = [{ method: 'get', url: `${API}/equipment-calibrations/due` }];
    for (const route of [...routes, ...lists]) await expectPermissionRequired(app, route, nobody);

    // A reader sees the calibrations and records none; a calibrator records them.
    const { equipment, today } = await instrument();
    expect(await calibrationsOf(readerS1, equipment.id)).toMatchObject({
      instrument: true,
      canRecord: false,
    });
    await record(readerS1, equipment.id, { performedOn: today, asFoundDeviation: '0' }).expect(403);
    expect(await calibrationsOf(calibratorS1, equipment.id)).toMatchObject({ canRecord: true });
    await record(calibratorS1, equipment.id, {
      performedOn: today,
      asFoundDeviation: '0',
    }).expect(201);
    // Seen on S1 but calibrated on S2 only: outside the scope of the role.
    const mixed = await accountWith([READ], { type: 'site', id: id.S1 });
    await grantPermissions(owner, mixed, [CALIBRATE], { type: 'site', id: id.S2 });
    const refused = await record(await tokenOf(mixed), equipment.id, {
      performedOn: today,
      asFoundDeviation: '0',
    }).expect(403);
    expect(reasonOf(refused.body)).toBe('outside_scope');
  });

  it('CC-1: a user of another tenant gets the answer of an unknown instrument or calibration', async () => {
    const routes = await routesOn(id.S1);
    for (const route of routes) {
      await expectInvisibleAcrossTenants(app, route, unknown(route.url), tokenB);
    }
    const due = (await http(tokenB).get('/equipment-calibrations/due').expect(200))
      .body as Paginated<EquipmentCalibrationDueItem>;
    expect(due).toMatchObject({ items: [], total: 0 });
  });

  it('scope: a holder of S1 neither sees nor calibrates the instruments of S2', async () => {
    const routes = await routesOn(id.S2);
    for (const route of routes) {
      await expectInvisibleOutsideScope(app, route, unknown(route.url), managerS1);
    }
    // The due list of S1 never shows an instrument of S2, nor counts it.
    const onS2 = await instrument(id.S2);
    const onS1 = await instrument();
    const dueS1 = (await http(managerS1).get('/equipment-calibrations/due?pageSize=100'))
      .body as Paginated<EquipmentCalibrationDueItem>;
    const listed = dueS1.items.map((item) => item.equipment.id);
    expect(listed).toContain(onS1.equipment.id);
    expect(listed).not.toContain(onS2.equipment.id);
    expect(dueS1.items.every((item) => item.equipment.site.id === id.S1)).toBe(true);
    expect(dueS1.total).toBe(dueS1.items.length);
  });

  // ---------------------------------------------------------------- results

  it('the server computes the result from the deviations; the instrument is unavailable until calibrated within tolerance', async () => {
    const { equipment, today } = await instrument();
    const availability = async () =>
      (
        (await http(readerS1).get(`/equipment/${equipment.id}/checks`).expect(200))
          .body as EquipmentChecksView
      ).availability;
    expect(await calibrationsOf(readerS1, equipment.id)).toMatchObject({
      state: 'NEVER_CALIBRATED',
      dueOn: null,
      dueState: 'NEVER_CALIBRATED',
      calibrations: [],
    });
    expect(await availability()).toEqual({ available: false, reasons: ['calibration_missing'] });

    // Found within tolerance, bound included.
    const first = addDays(today, -60);
    const within = (
      await record(calibratorS1, equipment.id, {
        performedOn: first,
        rangeMin: '0',
        rangeMax: '10',
        tolerance: '0.25',
        asFoundDeviation: '-0.25',
        intervalMonths: 6,
      }).expect(201)
    ).body as EquipmentCalibrationsView;
    expect(within).toMatchObject({ state: 'CALIBRATED', dueOn: addMonths(first, 6) });
    expect(within.calibrations[0]).toMatchObject({
      reference: `${equipment.number}-CAL1`,
      result: 'WITHIN_TOLERANCE',
      rangeMin: '0',
      rangeMax: '10',
      tolerance: '0.25',
      asFoundDeviation: '-0.25',
      asLeftDeviation: null,
      dueOn: addMonths(first, 6),
    });
    expect(within.calibrations[0]).not.toHaveProperty('reviewFrom');
    expect(await availability()).toEqual({ available: true, reasons: [] });

    // Found out, adjusted back within: the readings since the first one are to review.
    const second = addDays(today, -30);
    const adjusted = (
      await record(calibratorS1, equipment.id, {
        performedOn: second,
        tolerance: '0.25',
        asFoundDeviation: '0.4',
        asLeftDeviation: '0.05',
      }).expect(201)
    ).body as EquipmentCalibrationsView;
    expect(adjusted.calibrations[0]).toMatchObject({ result: 'ADJUSTED', reviewFrom: first });
    expect(await availability()).toEqual({ available: true, reasons: [] });

    // Found out and left out: unavailable, whatever its due day.
    const out = (
      await record(calibratorS1, equipment.id, {
        performedOn: today,
        tolerance: '0.25',
        asFoundDeviation: '0.3',
        asLeftDeviation: '0.26',
        observations: 'DÉMO Capteur à remplacer',
      }).expect(201)
    ).body as EquipmentCalibrationsView;
    const [last] = out.calibrations;
    if (!last) throw new Error('calibration');
    expect(last).toMatchObject({ result: 'OUT_OF_TOLERANCE', reviewFrom: second });
    expect(out).toMatchObject({ state: 'OUT_OF_TOLERANCE', dueState: 'OUT_OF_TOLERANCE' });
    expect(await availability()).toEqual({ available: false, reasons: ['out_of_tolerance'] });

    // A correction replaces it, with a reason: the instrument is calibrated again.
    const corrected = (
      await record(calibratorS1, equipment.id, {
        performedOn: today,
        tolerance: '0.25',
        asFoundDeviation: '0.3',
        asLeftDeviation: '0.02',
        correctsCalibrationId: last.id,
        correctionReason: 'DÉMO Écart après ajustement mal saisi',
      }).expect(201)
    ).body as EquipmentCalibrationsView;
    expect(corrected.calibrations.find((item) => item.id === last.id)).toMatchObject({
      correctedBy: { reference: `${equipment.number}-CAL4` },
    });
    expect(corrected.calibrations[0]).toMatchObject({
      result: 'ADJUSTED',
      corrects: { id: last.id },
    });
    expect(corrected).toMatchObject({ state: 'CALIBRATED', dueOn: addMonths(today, 12) });
    expect(await availability()).toEqual({ available: true, reasons: [] });
    // A calibration is corrected once.
    expect(
      reasonOf(
        (
          await record(calibratorS1, equipment.id, {
            performedOn: today,
            asFoundDeviation: '0',
            correctsCalibrationId: last.id,
            correctionReason: 'DÉMO Encore',
          }).expect(409)
        ).body,
      ),
    ).toBe('not_correctable');
    // Neither in the future, nor with a zero tolerance.
    expect(
      reasonOf(
        (
          await record(calibratorS1, equipment.id, {
            performedOn: addDays(today, 1),
            asFoundDeviation: '0',
          }).expect(409)
        ).body,
      ),
    ).toBe('date_in_future');
    await record(calibratorS1, equipment.id, {
      performedOn: today,
      tolerance: '0',
      asFoundDeviation: '0',
    }).expect(400);

    // The database computes the result and the due day, whatever is written; it never
    // changes nor deletes a calibration, and keeps the calibration in force itself.
    const [written] = await sqlA<{ result: string; due_on: string }>(
      `INSERT INTO equipment_calibrations
         (id, tenant_id, equipment_id, rank, performed_on, performed_by, quantity, unit,
          tolerance, as_found_deviation, result, interval_months, due_on, created_by)
       VALUES ($1, $2, $3, 99, $4, 'DÉMO x', 'Pression', 'bar', 0.25, 1, 'WITHIN_TOLERANCE',
               12, '2000-01-01', $5)
       RETURNING result, to_char(due_on, 'YYYY-MM-DD') AS due_on`,
      [uuidv7(), adminA.tenantId, equipment.id, today, adminA.userId],
    );
    expect(written).toEqual({ result: 'OUT_OF_TOLERANCE', due_on: addMonths(today, 12) });
    expect(await availability()).toEqual({ available: false, reasons: ['out_of_tolerance'] });
    expect(
      await sqlState(() =>
        sqlA(`UPDATE equipment_calibrations SET result = 'ADJUSTED' WHERE equipment_id = $1`, [
          equipment.id,
        ]),
      ),
    ).toBe('23514');
    expect(
      await sqlState(() =>
        sqlA(`DELETE FROM equipment_calibrations WHERE equipment_id = $1`, [equipment.id]),
      ),
    ).toBe('23514');
    await sqlA(`UPDATE equipment SET calibration_result = NULL WHERE id = $1`, [equipment.id]);
    const [kept] = await sqlA<{ calibration_result: string }>(
      'SELECT calibration_result FROM equipment WHERE id = $1',
      [equipment.id],
    );
    expect(kept?.calibration_result).toBe('OUT_OF_TOLERANCE');

    const history = (await http(readerS1).get(`/equipment/${equipment.id}/history`).expect(200))
      .body as { action: string; reason: string | null }[];
    expect(history.map((entry) => entry.action)).toEqual([
      'equipment.created',
      'equipment.calibration_recorded',
      'equipment.calibration_recorded',
      'equipment.calibration_recorded',
      'equipment.calibration_recorded',
    ]);
    expect(history[4]?.reason).toBe('DÉMO Écart après ajustement mal saisi');
  });

  it('only a measuring instrument still in use is calibrated', async () => {
    const pump = await registered(managerS1, id.S1, category.PUMP.id);
    const view = await calibrationsOf(managerS1, pump.id);
    expect(view).toMatchObject({ instrument: false, state: null, canRecord: false });
    const { today } = view;
    expect(
      reasonOf(
        (
          await record(managerS1, pump.id, { performedOn: today, asFoundDeviation: '0' }).expect(
            409,
          )
        ).body,
      ),
    ).toBe('not_measuring_instrument');
    expect(
      await sqlState(() =>
        sqlA(
          `INSERT INTO equipment_calibrations
             (id, tenant_id, equipment_id, rank, performed_on, performed_by, quantity, unit,
              tolerance, as_found_deviation, result, interval_months, due_on, created_by)
           VALUES ($1, $2, $3, 1, $4, 'DÉMO x', 'Pression', 'bar', 1, 0, 'WITHIN_TOLERANCE',
                   12, $4, $5)`,
          [uuidv7(), adminA.tenantId, pump.id, today, adminA.userId],
        ),
      ),
    ).toBe('23514');
    // A pump needs no calibration to be available.
    const checks = (await http(managerS1).get(`/equipment/${pump.id}/checks`).expect(200))
      .body as EquipmentChecksView;
    expect(checks.availability).toEqual({ available: true, reasons: [] });

    const { equipment } = await instrument();
    await http(managerS1)
      .post(`/equipment/${equipment.id}/transitions`, {
        action: 'decommission',
        version: equipment.version,
        reason: 'DÉMO Réformé',
      })
      .expect(200);
    expect(await calibrationsOf(managerS1, equipment.id)).toMatchObject({ canRecord: false });
    expect(
      reasonOf(
        (
          await record(managerS1, equipment.id, {
            performedOn: today,
            asFoundDeviation: '0',
          }).expect(409)
        ).body,
      ),
    ).toBe('decommissioned');
    const due = (await http(managerS1).get('/equipment-calibrations/due?pageSize=100'))
      .body as Paginated<EquipmentCalibrationDueItem>;
    expect(due.items.map((item) => item.equipment.id)).not.toContain(equipment.id);
  });

  // -------------------------------------------------------------- report file

  it('a report goes with its calibration: replayed by its identifier, read by a link, outside /files', async () => {
    const { equipment, today } = await instrument();
    const clientId = uuidv7();
    const fields: CalibrationFields = { id: clientId, performedOn: today, asFoundDeviation: '0' };
    const report = { content: pdf('report'), name: 'rapport-etalonnage.pdf' };
    const first = (await record(calibratorS1, equipment.id, fields, report).expect(201))
      .body as EquipmentCalibrationsView;
    expect(first.calibrations[0]).toMatchObject({
      id: clientId,
      report: { name: 'rapport-etalonnage.pdf', mediaType: 'application/pdf' },
    });
    // The same request again: the same calibration, nothing twice.
    const again = (await record(calibratorS1, equipment.id, fields, report).expect(201))
      .body as EquipmentCalibrationsView;
    expect(again.calibrations.map((item) => item.id)).toEqual([clientId]);
    expect(
      reasonOf(
        (
          await record(calibratorS1, equipment.id, fields, {
            content: pdf('other'),
            name: 'autre.pdf',
          }).expect(409)
        ).body,
      ),
    ).toBe('id_taken');
    const [row] = await sqlA<{ report_file_id: string }>(
      'SELECT report_file_id FROM equipment_calibrations WHERE id = $1',
      [clientId],
    );
    if (!row) throw new Error('row');
    const link = (
      await http(readerS1)
        .post(`/equipment/${equipment.id}/calibrations/${clientId}/report/download-link`)
        .expect(200)
    ).body as { url: string };
    expect(link.url).toContain('http');
    await http(tokenA).get(`/files/${row.report_file_id}`).expect(404);
    const plain = (
      await record(calibratorS1, equipment.id, { performedOn: today, asFoundDeviation: '0' })
    ).body as EquipmentCalibrationsView;
    const withoutReport = plain.calibrations.find((item) => item.id !== clientId);
    if (!withoutReport) throw new Error('calibration');
    await http(readerS1)
      .post(`/equipment/${equipment.id}/calibrations/${withoutReport.id}/report/download-link`)
      .expect(404);
    const history = (await http(readerS1).get(`/equipment/${equipment.id}/history`).expect(200))
      .body as { action: string }[];
    expect(history.map((entry) => entry.action)).toContain(
      'equipment.calibration_report_link_issued',
    );
  });

  // ---------------------------------------------------------------- due list

  it('the due list shows instruments never calibrated, out of tolerance, overdue or due within 30 days', async () => {
    const never = await instrument();
    const overdue = await instrument();
    const today = overdue.today;
    await record(calibratorS1, overdue.equipment.id, {
      performedOn: addDays(addMonths(today, -12), -5),
      asFoundDeviation: '0',
    }).expect(201);
    const soon = await instrument();
    await record(calibratorS1, soon.equipment.id, {
      performedOn: addDays(addMonths(today, -12), 20),
      asFoundDeviation: '0',
    }).expect(201);
    const later = await instrument();
    await record(calibratorS1, later.equipment.id, {
      performedOn: today,
      asFoundDeviation: '0',
    }).expect(201);
    const out = await instrument();
    await record(calibratorS1, out.equipment.id, {
      performedOn: today,
      asFoundDeviation: '9',
    }).expect(201);
    const pump = await registered(managerS1, id.S1, category.PUMP.id);

    const list = async (query: string) =>
      new Map(
        (
          (await http(readerS1).get(`/equipment-calibrations/due?pageSize=100${query}`).expect(200))
            .body as Paginated<EquipmentCalibrationDueItem>
        ).items.map((item) => [item.equipment.id, item.dueState]),
      );
    const soonList = await list('');
    expect(soonList.get(never.equipment.id)).toBe('NEVER_CALIBRATED');
    expect(soonList.get(overdue.equipment.id)).toBe('OVERDUE');
    expect(soonList.get(soon.equipment.id)).toBe('DUE_SOON');
    expect(soonList.get(out.equipment.id)).toBe('OUT_OF_TOLERANCE');
    expect(soonList.has(later.equipment.id)).toBe(false);
    expect(soonList.has(pump.id)).toBe(false);
    const overdueList = await list('&state=overdue');
    expect(overdueList.has(overdue.equipment.id)).toBe(true);
    expect(overdueList.has(never.equipment.id)).toBe(true);
    expect(overdueList.has(soon.equipment.id)).toBe(false);
    const onS2 = await list(`&siteId=${id.S2}`);
    expect(onS2.size).toBe(0);
  });
});
