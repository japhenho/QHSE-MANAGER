import {
  addDays,
  addMonths,
  type EquipmentCheckDueItem,
  type EquipmentChecksView,
  type EquipmentCheckTypeList,
  type EquipmentCheckTypeView,
  type EquipmentCategoryView,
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
const CHECK = P.EQUIPMENT_CHECK;
const MANAGE_TYPES = P.EQUIPMENT_CHECK_TYPE_MANAGE;
const API = '/api/v1';
const pdf = (tag: string) => Buffer.concat([SAMPLE_FILES.pdf(), Buffer.from(`%${tag}\n`)]);

interface CheckFields {
  id?: string;
  planId: string;
  performedOn: string;
  performedBy?: string;
  result: 'CONFORMING' | 'RESERVATIONS' | 'NONCONFORMING';
  observations?: string;
  correctsCheckId?: string;
  correctionReason?: string;
}

/** Periodic checks of equipment (lot P4-02). Tenant A: C1 ── S1, S2; tenant B: CB ── SB. */
describe('Equipment checks (lot P4-02)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let adminA: Account;
  let tokenA: string;
  let tokenB: string;
  const id = {} as Record<'C1' | 'S1' | 'S2' | 'CB' | 'SB', string>;
  const category = {} as Record<'A' | 'B', EquipmentCategoryView>;
  const type = {} as Record<'VISUAL' | 'OVERHAUL' | 'B', EquipmentCheckTypeView>;
  /** Configures the types of check, nothing else. */
  let typeManager: string;
  /** Reads, manages and checks the equipment of S1. */
  let managerS1: string;
  /** Reads and checks the equipment of S1. */
  let checkerS1: string;
  /** Reads the equipment of S1. */
  let readerS1: string;
  /** Holds nothing. */
  let nobody: string;
  /** Reads, manages and checks the equipment of S2 only. */
  let managerS2: string;
  let capaManager: string;
  let capaManagerAccount: Account;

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
    return addUser(owner, adminA, `checks-user${String(counter)}`, { permissions, scope });
  }
  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, adminA.tenantId, async () => (await owner.query<T>(sql, values)).rows);

  async function registered(token: string, siteId = id.S1): Promise<EquipmentView> {
    return (
      await http(token)
        .post('/equipment', {
          siteId,
          categoryId: category.A.id,
          name: 'DÉMO Pompe incendie',
          criticality: 'CRITICAL',
        })
        .expect(201)
    ).body as EquipmentView;
  }
  const checksOf = async (token: string, equipmentId: string) =>
    (await http(token).get(`/equipment/${equipmentId}/checks`).expect(200))
      .body as EquipmentChecksView;
  const plan = (
    token: string,
    equipmentId: string,
    body: Partial<{ checkTypeId: string; intervalMonths: number; mandatory: boolean }> & {
      firstDueOn: string;
    },
  ) =>
    http(token).post(`/equipment/${equipmentId}/check-plans`, {
      checkTypeId: type.VISUAL.id,
      mandatory: true,
      ...body,
    });
  function record(
    token: string,
    equipmentId: string,
    fields: CheckFields,
    file?: { content: Buffer; name: string },
  ) {
    let req = server()
      .post(`${API}/equipment/${equipmentId}/checks`)
      .set('Authorization', `Bearer ${token}`)
      .field('planId', fields.planId)
      .field('performedOn', fields.performedOn)
      .field('performedBy', fields.performedBy ?? 'DÉMO Organisme de contrôle')
      .field('result', fields.result);
    if (fields.id) req = req.field('id', fields.id);
    if (fields.observations) req = req.field('observations', fields.observations);
    if (fields.correctsCheckId) req = req.field('correctsCheckId', fields.correctsCheckId);
    if (fields.correctionReason) req = req.field('correctionReason', fields.correctionReason);
    return file ? req.attach('file', file.content, { filename: file.name }) : req;
  }
  /** Equipment of S1 with a mandatory visual check plan, first due on `firstDueOn`. */
  async function planned(firstDueOn: (today: string) => string, siteId = id.S1) {
    const token = siteId === id.S1 ? managerS1 : managerS2;
    const equipment = await registered(token, siteId);
    const { today } = await checksOf(token, equipment.id);
    const view = (await plan(token, equipment.id, { firstDueOn: firstDueOn(today) }).expect(201))
      .body as EquipmentChecksView;
    const [first] = view.plans;
    if (!first) throw new Error('plan');
    return { equipment, today, plan: first, view };
  }

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'checks-alpha', { administrator: true });
    const adminB = await seedAccount(owner, 'checks-bravo', { administrator: true });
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
    const newCategory = async (token: string) =>
      (
        await http(token)
          .post('/equipment-categories', {
            code: 'FIRE_PUMP',
            labels: { fr: 'DÉMO Pompe', en: 'DEMO Pump' },
            measuringInstrument: false,
          })
          .expect(201)
      ).body as EquipmentCategoryView;
    const newType = async (token: string, code: string, intervalMonths: number) =>
      (
        await http(token)
          .post('/equipment-check-types', {
            code,
            labels: { fr: `DÉMO ${code}`, en: `DEMO ${code}` },
            kind: 'INSPECTION',
            intervalMonths,
          })
          .expect(201)
      ).body as EquipmentCheckTypeView;

    id.C1 = await company(tokenA, 'C1');
    id.S1 = await site(tokenA, id.C1, 'S1');
    id.S2 = await site(tokenA, id.C1, 'S2');
    id.CB = await company(tokenB, 'CB');
    id.SB = await site(tokenB, id.CB, 'SB');
    category.A = await newCategory(tokenA);
    category.B = await newCategory(tokenB);
    type.VISUAL = await newType(tokenA, 'VISUAL', 6);
    type.OVERHAUL = await newType(tokenA, 'OVERHAUL', 12);
    type.B = await newType(tokenB, 'VISUAL', 6);

    const s1 = { type: 'site', id: id.S1 } as const;
    const s2 = { type: 'site', id: id.S2 } as const;
    typeManager = await tokenOf(await accountWith([MANAGE_TYPES]));
    managerS1 = await tokenOf(await accountWith([READ, MANAGE, CHECK], s1));
    checkerS1 = await tokenOf(await accountWith([READ, CHECK], s1));
    readerS1 = await tokenOf(await accountWith([READ], s1));
    nobody = await tokenOf(await accountWith([]));
    managerS2 = await tokenOf(await accountWith([READ, MANAGE, CHECK], s2));
    capaManagerAccount = await accountWith([P.CAPA_READ, P.CAPA_MANAGE, READ], s1);
    capaManager = await tokenOf(capaManagerAccount);
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  // ---------------------------------------------------------- access contract

  /** One of each route about one record, on records of tenant A. */
  async function routesOnA(): Promise<EndpointCase[]> {
    const { equipment, today, plan: p } = await planned((day) => day);
    const view = (
      await record(
        managerS1,
        equipment.id,
        { planId: p.id, performedOn: today, result: 'CONFORMING' },
        { content: pdf('routes'), name: 'rapport.pdf' },
      ).expect(201)
    ).body as EquipmentChecksView;
    const [check] = view.checks;
    if (!check) throw new Error('check');
    const e = `${API}/equipment/${equipment.id}`;
    const t = `${API}/equipment-check-types/${type.OVERHAUL.id}`;
    return [
      {
        method: 'patch',
        url: t,
        body: { version: type.OVERHAUL.version, intervalMonths: 24 },
      },
      { method: 'post', url: `${t}/archive` },
      { method: 'post', url: `${t}/restore` },
      { method: 'get', url: `${e}/checks` },
      {
        method: 'post',
        url: `${e}/check-plans`,
        body: { checkTypeId: type.OVERHAUL.id, mandatory: false, firstDueOn: today },
      },
      {
        method: 'patch',
        url: `${e}/check-plans/${p.id}`,
        body: { version: p.version, mandatory: false },
      },
      {
        method: 'post',
        url: `${e}/check-plans/${p.id}/end`,
        body: { version: p.version, reason: 'DÉMO x' },
      },
      {
        method: 'post',
        url: `${e}/checks`,
        body: { planId: p.id, performedOn: today, performedBy: 'DÉMO x', result: 'CONFORMING' },
      },
      { method: 'post', url: `${e}/checks/${check.id}/report/download-link` },
    ];
  }

  /** The same route with every identifier replaced by a random one. */
  const unknown = (url: string) =>
    url.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, () => uuidv7());

  it('CC-2: check routes need equipment or check type permissions', async () => {
    const routes = await routesOnA();
    const lists: EndpointCase[] = [
      { method: 'get', url: `${API}/equipment-checks/due` },
      {
        method: 'post',
        url: `${API}/equipment-check-types`,
        body: { code: 'X_CODE', labels: { fr: 'x', en: 'x' }, kind: 'TEST', intervalMonths: 1 },
      },
    ];
    for (const route of [...routes, ...lists]) await expectPermissionRequired(app, route, nobody);
    // The types are open to any session, filtered: empty for whoever holds nothing.
    await server().get(`${API}/equipment-check-types`).expect(401);
    expect((await http(nobody).get('/equipment-check-types').expect(200)).body).toEqual({
      items: [],
      canManage: false,
    });
    const read = (await http(checkerS1).get('/equipment-check-types').expect(200))
      .body as EquipmentCheckTypeList;
    expect(read.canManage).toBe(false);
    expect(read.items.map((entry) => entry.code)).toEqual(['OVERHAUL', 'VISUAL']);
    // Types are configured on the whole tenant only.
    await http(managerS1)
      .post('/equipment-check-types', {
        code: 'SCOPED',
        labels: { fr: 'DÉMO x', en: 'DEMO x' },
        kind: 'TEST',
        intervalMonths: 1,
      })
      .expect(403);
    await http(typeManager).get('/equipment-checks/due').expect(403);

    // A reader plans nothing and records nothing; a checker records but does not plan.
    const { equipment, today, plan: p } = await planned((day) => day);
    const readerView = await checksOf(readerS1, equipment.id);
    expect(readerView).toMatchObject({ canPlan: false, canRecord: false, checkTypes: [] });
    await plan(readerS1, equipment.id, { checkTypeId: type.OVERHAUL.id, firstDueOn: today }).expect(
      403,
    );
    await record(readerS1, equipment.id, {
      planId: p.id,
      performedOn: today,
      result: 'CONFORMING',
    }).expect(403);
    const checkerView = await checksOf(checkerS1, equipment.id);
    expect(checkerView).toMatchObject({ canPlan: false, canRecord: true, checkTypes: [] });
    await plan(checkerS1, equipment.id, {
      checkTypeId: type.OVERHAUL.id,
      firstDueOn: today,
    }).expect(403);
    await record(checkerS1, equipment.id, {
      planId: p.id,
      performedOn: today,
      result: 'CONFORMING',
    }).expect(201);
    // Seen on S1 but checked on S2 only: outside the scope of the role.
    const mixed = await accountWith([READ], { type: 'site', id: id.S1 });
    await grantPermissions(owner, mixed, [CHECK], { type: 'site', id: id.S2 });
    const refused = await record(await tokenOf(mixed), equipment.id, {
      planId: p.id,
      performedOn: today,
      result: 'CONFORMING',
    }).expect(403);
    expect(reasonOf(refused.body)).toBe('outside_scope');
  });

  it('CC-1: a user of another tenant gets the answer of an unknown equipment, plan, check or type', async () => {
    const routes = await routesOnA();
    for (const route of routes) {
      await expectInvisibleAcrossTenants(app, route, unknown(route.url), tokenB);
    }
    const listed = (await http(tokenB).get('/equipment-check-types?status=all').expect(200))
      .body as EquipmentCheckTypeList;
    expect(listed.items.map((entry) => entry.id)).toEqual([type.B.id]);
    const due = (await http(tokenB).get('/equipment-checks/due').expect(200))
      .body as Paginated<EquipmentCheckDueItem>;
    expect(due).toMatchObject({ items: [], total: 0 });
    // A type of tenant A is unknown to the equipment of tenant B, and the other way round.
    const equipmentB = (
      await http(tokenB)
        .post('/equipment', {
          siteId: id.SB,
          categoryId: category.B.id,
          name: 'DÉMO x',
          criticality: 'STANDARD',
        })
        .expect(201)
    ).body as EquipmentView;
    await plan(tokenB, equipmentB.id, {
      checkTypeId: type.VISUAL.id,
      firstDueOn: '2026-01-01',
    }).expect(404);
    const onA = await registered(managerS1);
    await plan(managerS1, onA.id, { checkTypeId: type.B.id, firstDueOn: '2026-01-01' }).expect(404);
  });

  it('scope: a holder of S1 neither sees nor changes the checks of S2', async () => {
    const onS2 = await planned((day) => addDays(day, -1), id.S2);
    const view = (
      await record(managerS2, onS2.equipment.id, {
        planId: onS2.plan.id,
        performedOn: onS2.today,
        result: 'CONFORMING',
      }).expect(201)
    ).body as EquipmentChecksView;
    const [check] = view.checks;
    const [p] = view.plans;
    if (!check || !p) throw new Error('check');
    const e = `${API}/equipment/${onS2.equipment.id}`;
    const routes: EndpointCase[] = [
      { method: 'get', url: `${e}/checks` },
      {
        method: 'post',
        url: `${e}/check-plans`,
        body: { checkTypeId: type.OVERHAUL.id, mandatory: false, firstDueOn: onS2.today },
      },
      {
        method: 'patch',
        url: `${e}/check-plans/${p.id}`,
        body: { version: p.version, mandatory: false },
      },
      {
        method: 'post',
        url: `${e}/check-plans/${p.id}/end`,
        body: { version: p.version, reason: 'DÉMO x' },
      },
      {
        method: 'post',
        url: `${e}/checks`,
        body: {
          planId: p.id,
          performedOn: onS2.today,
          performedBy: 'DÉMO x',
          result: 'CONFORMING',
        },
      },
      { method: 'post', url: `${e}/checks/${check.id}/report/download-link` },
    ];
    for (const route of routes) {
      await expectInvisibleOutsideScope(app, route, unknown(route.url), managerS1);
    }
    // The due list of S1 never shows a plan of S2, nor counts it.
    const overdueS2 = await planned((day) => addDays(day, -3), id.S2);
    const overdueS1 = await planned((day) => addDays(day, -3));
    const dueS1 = (await http(managerS1).get('/equipment-checks/due?state=overdue&pageSize=100'))
      .body as Paginated<EquipmentCheckDueItem>;
    const plansS1 = dueS1.items.map((item) => item.planId);
    expect(plansS1).toContain(overdueS1.plan.id);
    expect(plansS1).not.toContain(overdueS2.plan.id);
    expect(dueS1.items.every((item) => item.equipment.site.id === id.S1)).toBe(true);
    expect(dueS1.total).toBe(dueS1.items.length);
  });

  // ------------------------------------------------------------- check types

  it('a type code is unique; code and kind never change; an archived type is planned no more', async () => {
    const body = {
      code: 'LOAD_TEST',
      labels: { fr: 'DÉMO Épreuve de charge', en: 'DEMO Load test' },
      kind: 'TEST',
      intervalMonths: 12,
    };
    const created = (await http(typeManager).post('/equipment-check-types', body).expect(201))
      .body as EquipmentCheckTypeView;
    expect(created).toMatchObject({ code: 'LOAD_TEST', kind: 'TEST', intervalMonths: 12 });
    expect(
      reasonOf((await http(typeManager).post('/equipment-check-types', body).expect(409)).body),
    ).toBe('check_type_code_taken');
    const updated = (
      await http(typeManager)
        .patch(`/equipment-check-types/${created.id}`, { version: 1, intervalMonths: 24 })
        .expect(200)
    ).body as EquipmentCheckTypeView;
    expect(updated).toMatchObject({ intervalMonths: 24, version: 2 });
    expect(
      reasonOf(
        (
          await http(typeManager)
            .patch(`/equipment-check-types/${created.id}`, { version: 1, intervalMonths: 3 })
            .expect(409)
        ).body,
      ),
    ).toBe('stale_version');
    for (const sql of [
      `UPDATE equipment_check_types SET code = 'OTHER' WHERE id = $1`,
      `UPDATE equipment_check_types SET kind = 'MAINTENANCE' WHERE id = $1`,
      `DELETE FROM equipment_check_types WHERE id = $1`,
    ]) {
      expect(await sqlState(() => sqlA(sql, [created.id]))).toBe('23514');
    }
    // A new plan takes the usual interval of its type unless told otherwise.
    const equipment = await registered(managerS1);
    const view = (
      await plan(managerS1, equipment.id, {
        checkTypeId: created.id,
        firstDueOn: '2027-01-15',
      }).expect(201)
    ).body as EquipmentChecksView;
    expect(view.plans[0]).toMatchObject({ intervalMonths: 24, nextDueOn: '2027-01-15' });

    await http(typeManager).post(`/equipment-check-types/${created.id}/archive`).expect(200);
    const other = await registered(managerS1);
    expect(
      reasonOf(
        (
          await plan(managerS1, other.id, {
            checkTypeId: created.id,
            firstDueOn: '2027-01-15',
          }).expect(409)
        ).body,
      ),
    ).toBe('check_type_archived');
    expect(
      (await checksOf(managerS1, other.id)).checkTypes.map((entry) => entry.code),
    ).not.toContain('LOAD_TEST');
    await http(typeManager).post(`/equipment-check-types/${created.id}/restore`).expect(200);
  });

  // ------------------------------------------------------- plans and checks

  it('a check moves the next due day by the interval; corrected, it no longer counts', async () => {
    const { equipment, today, plan: p, view } = await planned((day) => addDays(day, -10));
    // Overdue and mandatory: not available.
    expect(p).toMatchObject({ nextDueOn: addDays(today, -10), dueState: 'OVERDUE' });
    expect(view.availability).toEqual({ available: false, reasons: ['check_overdue'] });
    // One active plan per type.
    expect(
      reasonOf((await plan(managerS1, equipment.id, { firstDueOn: today }).expect(409)).body),
    ).toBe('plan_exists');

    // Not in the future; observations unless conforming.
    expect(
      reasonOf(
        (
          await record(checkerS1, equipment.id, {
            planId: p.id,
            performedOn: addDays(today, 1),
            result: 'CONFORMING',
          }).expect(409)
        ).body,
      ),
    ).toBe('date_in_future');
    await record(checkerS1, equipment.id, {
      planId: p.id,
      performedOn: today,
      result: 'NONCONFORMING',
    }).expect(400);

    const performedOn = addDays(today, -2);
    const failed = (
      await record(checkerS1, equipment.id, {
        planId: p.id,
        performedOn,
        result: 'NONCONFORMING',
        observations: 'DÉMO Fuite au presse-étoupe',
      }).expect(201)
    ).body as EquipmentChecksView;
    const [bad] = failed.checks;
    if (!bad) throw new Error('check');
    expect(bad).toMatchObject({
      reference: `${equipment.number}-1`,
      result: 'NONCONFORMING',
      actionable: true,
      corrects: null,
      correctedBy: null,
      report: null,
    });
    expect(failed.plans[0]).toMatchObject({
      nextDueOn: addMonths(performedOn, 6),
      lastResult: 'NONCONFORMING',
      dueState: 'UP_TO_DATE',
    });
    expect(failed.availability).toEqual({ available: false, reasons: ['nonconforming'] });

    // A check is never changed nor deleted (trigger), it is corrected.
    for (const sql of [
      `UPDATE equipment_checks SET result = 'CONFORMING' WHERE id = $1`,
      `DELETE FROM equipment_checks WHERE id = $1`,
    ]) {
      expect(await sqlState(() => sqlA(sql, [bad.id]))).toBe('23514');
    }
    const corrected = (
      await record(checkerS1, equipment.id, {
        planId: p.id,
        performedOn,
        result: 'RESERVATIONS',
        observations: 'DÉMO Suintement léger, à surveiller',
        correctsCheckId: bad.id,
        correctionReason: 'DÉMO Erreur de saisie du résultat',
      }).expect(201)
    ).body as EquipmentChecksView;
    const [fix, old] = corrected.checks;
    expect(fix).toMatchObject({
      reference: `${equipment.number}-2`,
      corrects: { id: bad.id, reference: `${equipment.number}-1` },
      correctionReason: 'DÉMO Erreur de saisie du résultat',
      actionable: true,
    });
    expect(old).toMatchObject({
      id: bad.id,
      correctedBy: { reference: `${equipment.number}-2` },
      actionable: false,
    });
    // Reservations leave the equipment available.
    expect(corrected.plans[0]).toMatchObject({ lastResult: 'RESERVATIONS' });
    expect(corrected.availability).toEqual({ available: true, reasons: [] });
    // A check is corrected once.
    expect(
      reasonOf(
        (
          await record(checkerS1, equipment.id, {
            planId: p.id,
            performedOn,
            result: 'CONFORMING',
            correctsCheckId: bad.id,
            correctionReason: 'DÉMO Encore',
          }).expect(409)
        ).body,
      ),
    ).toBe('not_correctable');

    // A plan is changed with its version, then ended with a reason; it records no more.
    const changed = (
      await http(managerS1)
        .patch(`/equipment/${equipment.id}/check-plans/${p.id}`, {
          version: p.version,
          intervalMonths: 3,
        })
        .expect(200)
    ).body as EquipmentChecksView;
    expect(changed.plans[0]).toMatchObject({
      intervalMonths: 3,
      nextDueOn: addMonths(performedOn, 3),
      version: p.version + 1,
    });
    await http(managerS1)
      .patch(`/equipment/${equipment.id}/check-plans/${p.id}`, {
        version: p.version,
        mandatory: false,
      })
      .expect(409);
    const ended = (
      await http(managerS1)
        .post(`/equipment/${equipment.id}/check-plans/${p.id}/end`, {
          version: p.version + 1,
          reason: 'DÉMO Remplacé par un contrat de maintenance',
        })
        .expect(200)
    ).body as EquipmentChecksView;
    expect(ended.plans[0]).toMatchObject({
      endReason: 'DÉMO Remplacé par un contrat de maintenance',
    });
    expect(
      reasonOf(
        (
          await record(checkerS1, equipment.id, {
            planId: p.id,
            performedOn: today,
            result: 'CONFORMING',
          }).expect(409)
        ).body,
      ),
    ).toBe('plan_ended');
    expect(
      await sqlState(() =>
        sqlA(`UPDATE equipment_check_plans SET mandatory = false WHERE id = $1`, [p.id]),
      ),
    ).toBe('23514');
    // A new plan of the same type may start again.
    await plan(managerS1, equipment.id, { firstDueOn: addDays(today, 90) }).expect(201);

    const history = (await http(readerS1).get(`/equipment/${equipment.id}/history`).expect(200))
      .body as { action: string; reason: string | null }[];
    expect(history.map((entry) => entry.action)).toEqual([
      'equipment.created',
      'equipment.check_plan_added',
      'equipment.check_recorded',
      'equipment.check_recorded',
      'equipment.check_plan_updated',
      'equipment.check_plan_ended',
      'equipment.check_plan_added',
    ]);
    expect(history[3]?.reason).toBe('DÉMO Erreur de saisie du résultat');
    expect(history[5]?.reason).toBe('DÉMO Remplacé par un contrat de maintenance');
  });

  it('decommissioned equipment is planned and checked no more', async () => {
    const { equipment, today, plan: p } = await planned((day) => day);
    await http(managerS1)
      .post(`/equipment/${equipment.id}/transitions`, {
        action: 'decommission',
        version: equipment.version,
        reason: 'DÉMO Réformée',
      })
      .expect(200);
    const view = await checksOf(managerS1, equipment.id);
    expect(view).toMatchObject({
      canPlan: false,
      canRecord: false,
      availability: { available: false, reasons: ['not_in_service'] },
    });
    expect(
      reasonOf(
        (
          await record(managerS1, equipment.id, {
            planId: p.id,
            performedOn: today,
            result: 'CONFORMING',
          }).expect(409)
        ).body,
      ),
    ).toBe('decommissioned');
    expect(
      reasonOf(
        (
          await plan(managerS1, equipment.id, {
            checkTypeId: type.OVERHAUL.id,
            firstDueOn: today,
          }).expect(409)
        ).body,
      ),
    ).toBe('decommissioned');
    // Out of the due list.
    const due = (await http(managerS1).get('/equipment-checks/due?pageSize=100'))
      .body as Paginated<EquipmentCheckDueItem>;
    expect(due.items.map((item) => item.planId)).not.toContain(p.id);
  });

  // -------------------------------------------------------------- report file

  it('a report goes with its check: replayed by its identifier, read by a link, outside /files', async () => {
    const { equipment, today, plan: p } = await planned((day) => day);
    const clientId = uuidv7();
    const fields: CheckFields = {
      id: clientId,
      planId: p.id,
      performedOn: today,
      result: 'CONFORMING',
    };
    const report = { content: pdf('report'), name: 'rapport-controle.pdf' };
    const first = (await record(checkerS1, equipment.id, fields, report).expect(201))
      .body as EquipmentChecksView;
    expect(first.checks).toHaveLength(1);
    expect(first.checks[0]).toMatchObject({
      id: clientId,
      report: { name: 'rapport-controle.pdf', mediaType: 'application/pdf' },
    });
    // The same request again: the same check, nothing twice.
    const again = (await record(checkerS1, equipment.id, fields, report).expect(201))
      .body as EquipmentChecksView;
    expect(again.checks.map((check) => check.id)).toEqual([clientId]);
    // The same identifier with another file: taken.
    expect(
      reasonOf(
        (
          await record(checkerS1, equipment.id, fields, {
            content: pdf('other'),
            name: 'autre.pdf',
          }).expect(409)
        ).body,
      ),
    ).toBe('id_taken');
    const [row] = await sqlA<{ report_file_id: string }>(
      'SELECT report_file_id FROM equipment_checks WHERE id = $1',
      [clientId],
    );
    if (!row) throw new Error('row');
    const link = (
      await http(readerS1)
        .post(`/equipment/${equipment.id}/checks/${clientId}/report/download-link`)
        .expect(200)
    ).body as { url: string };
    expect(link.url).toContain('http');
    await http(tokenA).get(`/files/${row.report_file_id}`).expect(404);
    // A check without a report has no link.
    const plain = (
      await record(checkerS1, equipment.id, {
        planId: p.id,
        performedOn: today,
        result: 'CONFORMING',
      }).expect(201)
    ).body as EquipmentChecksView;
    const withoutReport = plain.checks.find((check) => check.id !== clientId);
    if (!withoutReport) throw new Error('check');
    await http(readerS1)
      .post(`/equipment/${equipment.id}/checks/${withoutReport.id}/report/download-link`)
      .expect(404);
    const history = (await http(readerS1).get(`/equipment/${equipment.id}/history`).expect(200))
      .body as { action: string }[];
    expect(history.map((entry) => entry.action)).toContain('equipment.check_report_link_issued');
  });

  // ---------------------------------------------------------------- due list

  it('the due list shows overdue checks, or those due within 30 days, mandatory or all', async () => {
    const overdue = await planned((day) => addDays(day, -5));
    const soon = await planned((day) => addDays(day, 20));
    const later = await planned((day) => addDays(day, 60));
    const optional = await registered(managerS1);
    const optionalView = (
      await plan(managerS1, optional.id, {
        mandatory: false,
        firstDueOn: overdue.today,
      }).expect(201)
    ).body as EquipmentChecksView;
    // Not mandatory: no unavailability for being due.
    expect(optionalView.availability.available).toBe(true);
    const optionalPlan = optionalView.plans[0]?.id;

    const list = async (query: string) =>
      (
        (await http(readerS1).get(`/equipment-checks/due?pageSize=100&${query}`).expect(200))
          .body as Paginated<EquipmentCheckDueItem>
      ).items;
    const overdueItems = await list('state=overdue');
    const overdueIds = overdueItems.map((item) => item.planId);
    expect(overdueIds).toContain(overdue.plan.id);
    expect(overdueIds).not.toContain(soon.plan.id);
    expect(overdueItems.find((item) => item.planId === overdue.plan.id)).toMatchObject({
      dueState: 'OVERDUE',
      mandatory: true,
      equipment: { id: overdue.equipment.id, number: overdue.equipment.number },
      checkType: { code: 'VISUAL' },
    });
    const soonIds = (await list('state=soon')).map((item) => item.planId);
    expect(soonIds).toEqual(expect.arrayContaining([overdue.plan.id, soon.plan.id]));
    expect(soonIds).not.toContain(later.plan.id);
    expect(soonIds).toContain(optionalPlan);
    expect((await list('state=soon&mandatoryOnly=true')).map((item) => item.planId)).not.toContain(
      optionalPlan,
    );
    expect(
      (await list(`state=soon&siteId=${id.S2}`)).every((item) => item.equipment.site.id === id.S2),
    ).toBe(true);
    // Once checked, the plan leaves the list.
    await record(checkerS1, overdue.equipment.id, {
      planId: overdue.plan.id,
      performedOn: overdue.today,
      result: 'CONFORMING',
    }).expect(201);
    expect((await list('state=soon')).map((item) => item.planId)).not.toContain(overdue.plan.id);
  });

  // ------------------------------------------------------------- CAPA source

  it('a non-conforming check in force is the source of a corrective action', async () => {
    const { equipment, today, plan: p } = await planned((day) => day);
    const view = (
      await record(checkerS1, equipment.id, {
        planId: p.id,
        performedOn: today,
        result: 'NONCONFORMING',
        observations: 'DÉMO Alarme inopérante',
      }).expect(201)
    ).body as EquipmentChecksView;
    const [bad] = view.checks;
    if (!bad) throw new Error('check');
    const action = (source: string, title: string) =>
      http(capaManager).post('/capa', {
        source: { type: 'EQUIPMENT_CHECK', id: source },
        type: 'CORRECTIVE',
        priority: 'HIGH',
        title,
        ownerId: capaManagerAccount.userId,
        dueDate: addDays(today, 10),
      });
    const created = (await action(bad.id, 'DÉMO Remplacer l’alarme').expect(201)).body as {
      siteId: string;
      source: { type: string; reference: string };
    };
    expect(created).toMatchObject({
      siteId: id.S1,
      source: { type: 'EQUIPMENT_CHECK', reference: bad.reference },
    });
    // Corrected to conforming: settled.
    const fixed = (
      await record(checkerS1, equipment.id, {
        planId: p.id,
        performedOn: today,
        result: 'CONFORMING',
        correctsCheckId: bad.id,
        correctionReason: 'DÉMO Mauvais équipement saisi',
      }).expect(201)
    ).body as EquipmentChecksView;
    expect(reasonOf((await action(bad.id, 'DÉMO Trop tard').expect(409)).body)).toBe(
      'source_closed',
    );
    const good = fixed.checks.find((check) => check.id !== bad.id);
    if (!good) throw new Error('check');
    expect(reasonOf((await action(good.id, 'DÉMO Inutile').expect(409)).body)).toBe(
      'source_closed',
    );
    // Outside the scope or another tenant: the answer of an unknown check.
    const onS2 = await planned((day) => day, id.S2);
    const s2View = (
      await record(managerS2, onS2.equipment.id, {
        planId: onS2.plan.id,
        performedOn: onS2.today,
        result: 'NONCONFORMING',
        observations: 'DÉMO x',
      }).expect(201)
    ).body as EquipmentChecksView;
    const s2Check = s2View.checks[0]?.id;
    if (!s2Check) throw new Error('check');
    await action(s2Check, 'DÉMO Hors périmètre').expect(404);
    await action(uuidv7(), 'DÉMO Inconnu').expect(404);
  });
});
