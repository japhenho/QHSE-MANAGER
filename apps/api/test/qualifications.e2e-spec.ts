import {
  addMonths,
  PERMISSIONS,
  type PermissionKey,
  type PersonFitness,
  type PersonQualifications,
  type QualificationTypeView,
  type QualificationView,
  todayIn,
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

/** Always at least one calendar day apart: UTC+14 and UTC-11. */
const EARLY = 'Pacific/Kiritimati';
const LATE = 'Pacific/Pago_Pago';
const {
  QUALIFICATION_READ: READ,
  QUALIFICATION_MANAGE: MANAGE,
  QUALIFICATION_TYPE_MANAGE: MANAGE_TYPES,
  FITNESS_READ,
  FITNESS_MANAGE,
} = PERMISSIONS;
const API = '/api/v1';
const pdf = (tag: string) => Buffer.concat([SAMPLE_FILES.pdf(), Buffer.from(`%${tag}\n`)]);

/**
 * Qualifications and fitness (lot P3-02). Tenant A: C1 ── S1 (UTC+14), S2 (UTC-11);
 * tenant B: CB ── SB. P1 and P3 work on S1, P2 on S2, PB on SB.
 */
describe('Qualifications and fitness (lot P3-02)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let adminA: Account;
  let tokenA: string;
  let tokenB: string;
  const id = {} as Record<'C1' | 'S1' | 'S2' | 'CB' | 'SB' | 'P1' | 'P2' | 'P3' | 'PB', string>;
  const type = {} as Record<'HOT' | 'HEIGHT' | 'B', QualificationTypeView>;
  /** Configures the types of the tenant, nothing else. */
  let typeManager: string;
  /** Reads and grants the qualifications of S1. */
  let managerS1: string;
  /** Reads the qualifications of S1. */
  let readerS1: string;
  /** Reads the qualifications of S1 and the fitness of S2. */
  let readerS1FitnessS2: string;
  /** Reads and records the fitness of S1. */
  let fitnessS1: string;
  /** Reads the fitness of S1. */
  let fitnessReaderS1: string;
  /** Holds nothing. */
  let nobody: string;
  /** Holds every qualification and fitness permission on S2 only. */
  let everythingS2: string;

  const server = () => request(app.getHttpServer());
  const http = (token: string) => {
    const auth = { Authorization: `Bearer ${token}` };
    return {
      get: (url: string) => server().get(`${API}${url}`).set(auth),
      post: (url: string, body: object = {}) => server().post(`${API}${url}`).set(auth).send(body),
      patch: (url: string, body: object) => server().patch(`${API}${url}`).set(auth).send(body),
    };
  };
  const attach = (token: string, url: string, content: Buffer, clientId?: string) => {
    let req = server().post(`${API}${url}`).set('Authorization', `Bearer ${token}`);
    if (clientId) req = req.field('id', clientId);
    return req.attach('file', content, { filename: 'attestation.pdf' });
  };
  const reasonOf = (body: unknown) => (body as { details?: { reason?: string } }).details?.reason;
  const today = (timeZone: string) => todayIn(timeZone, new Date());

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
    return addUser(owner, adminA, `qual-user${String(counter)}`, { permissions, scope });
  }
  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, adminA.tenantId, async () => (await owner.query<T>(sql, values)).rows);
  const auditOf = (resourceId: string) =>
    sqlA<{
      action: string;
      from_status: string | null;
      to_status: string | null;
      metadata: Record<string, unknown> | null;
    }>(
      `SELECT action, from_status, to_status, metadata FROM audit_events
        WHERE resource_id = $1 ORDER BY occurred_at, id`,
      [resourceId],
    );

  function grant(token: string, personId: string, body: object) {
    return http(token).post(`/people/${personId}/qualifications`, body);
  }
  async function granted(personId: string, body: object): Promise<QualificationView> {
    return (await grant(managerS1, personId, body).expect(201)).body as QualificationView;
  }
  const qualificationsOf = async (token: string, personId: string) =>
    (await http(token).get(`/people/${personId}/qualifications`).expect(200))
      .body as PersonQualifications;

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'qual-alpha', { administrator: true });
    const adminB = await seedAccount(owner, 'qual-bravo', { administrator: true });
    app = await createTestApp();
    tokenA = await tokenOf(adminA);
    tokenB = await tokenOf(adminB);
    const company = async (token: string, code: string) =>
      (
        await http(token)
          .post('/companies', { code, name: `DÉMO Entreprise ${code}` })
          .expect(201)
      ).body.id as string;
    const site = async (token: string, companyId: string, code: string, timeZone: string) =>
      (
        await http(token)
          .post('/sites', {
            companyId,
            code,
            name: `DÉMO Site ${code}`,
            countryCode: 'CG',
            timeZone,
            currencyCode: 'XAF',
          })
          .expect(201)
      ).body.id as string;
    const person = async (token: string, siteId: string, employerId: string, name: string) =>
      (
        await http(token)
          .post('/people', { siteId, employerId, lastName: `DÉMO ${name}`, firstName: 'DÉMO' })
          .expect(201)
      ).body.id as string;
    const newType = async (token: string, code: string, months: number | null) =>
      (
        await http(token)
          .post('/qualification-types', {
            code,
            labels: { fr: `DÉMO ${code}`, en: `DEMO ${code}` },
            defaultValidityMonths: months,
          })
          .expect(201)
      ).body as QualificationTypeView;

    id.C1 = await company(tokenA, 'C1');
    id.S1 = await site(tokenA, id.C1, 'S1', EARLY);
    id.S2 = await site(tokenA, id.C1, 'S2', LATE);
    id.CB = await company(tokenB, 'CB');
    id.SB = await site(tokenB, id.CB, 'SB', 'Africa/Brazzaville');
    id.P1 = await person(tokenA, id.S1, id.C1, 'Un');
    id.P2 = await person(tokenA, id.S2, id.C1, 'Deux');
    id.P3 = await person(tokenA, id.S1, id.C1, 'Trois');
    id.PB = await person(tokenB, id.SB, id.CB, 'Bravo');
    type.HOT = await newType(tokenA, 'HOT_WORK', 12);
    type.HEIGHT = await newType(tokenA, 'WORK_AT_HEIGHT', null);
    type.B = await newType(tokenB, 'HOT_WORK', 24);

    const s1 = { type: 'site', id: id.S1 } as const;
    const s2 = { type: 'site', id: id.S2 } as const;
    typeManager = await tokenOf(await accountWith([MANAGE_TYPES]));
    managerS1 = await tokenOf(await accountWith([READ, MANAGE], s1));
    readerS1 = await tokenOf(await accountWith([READ], s1));
    const mixed = await accountWith([READ], s1);
    await grantPermissions(owner, mixed, [FITNESS_READ], s2);
    readerS1FitnessS2 = await tokenOf(mixed);
    fitnessS1 = await tokenOf(await accountWith([FITNESS_READ, FITNESS_MANAGE], s1));
    fitnessReaderS1 = await tokenOf(await accountWith([FITNESS_READ], s1));
    nobody = await tokenOf(await accountWith([]));
    everythingS2 = await tokenOf(
      await accountWith([READ, MANAGE, FITNESS_READ, FITNESS_MANAGE], s2),
    );
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  // ---------------------------------------------------------- access contract

  /** One of each route, on records of tenant A. */
  async function routesOnA(): Promise<EndpointCase[]> {
    const qualification = await granted(id.P1, {
      typeId: type.HOT.id,
      obtainedOn: '2025-01-10',
    });
    const withProof = (
      await attach(
        managerS1,
        `/people/${id.P1}/qualifications/${qualification.id}/proofs`,
        pdf('contract'),
      ).expect(201)
    ).body as QualificationView;
    const q = `${API}/people/${id.P1}/qualifications/${qualification.id}`;
    return [
      {
        method: 'patch',
        url: `${API}/qualification-types/${type.HOT.id}`,
        body: { version: 1, defaultValidityMonths: 6 },
      },
      { method: 'post', url: `${API}/qualification-types/${type.HOT.id}/archive` },
      { method: 'post', url: `${API}/qualification-types/${type.HOT.id}/restore` },
      { method: 'get', url: `${API}/people/${id.P1}/qualifications` },
      {
        method: 'post',
        url: `${API}/people/${id.P1}/qualifications`,
        body: { typeId: type.HOT.id, obtainedOn: '2025-01-10' },
      },
      {
        method: 'post',
        url: `${q}/transitions`,
        body: { action: 'withdraw', version: 1, reason: 'DÉMO motif' },
      },
      { method: 'post', url: `${q}/proofs/${withProof.proof?.id ?? ''}/download-link` },
      { method: 'get', url: `${API}/people/${id.P1}/fitness` },
      {
        method: 'post',
        url: `${API}/people/${id.P1}/fitness`,
        body: { status: 'UNFIT', assessedOn: '2025-01-10' },
      },
    ];
  }

  /** The same route with every identifier replaced by a random one. */
  const unknown = (url: string) =>
    url.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, () => uuidv7());

  /**
   * CC-1 and scope for the multipart upload of a proof, which `EndpointCase` cannot send:
   * the answer of an unknown qualification, whatever the file.
   */
  async function expectProofUploadHidden(routes: EndpointCase[], token: string) {
    const transitions = routes.find((route) => route.url.endsWith('/transitions'));
    const url = (transitions?.url ?? '').replace(API, '').replace('/transitions', '/proofs');
    const hidden = await attach(token, url, pdf('hidden')).expect(404);
    const missing = await attach(token, unknown(url), pdf('hidden')).expect(404);
    expect({ ...hidden.body, requestId: undefined }).toEqual({
      ...missing.body,
      requestId: undefined,
    });
  }

  it('CC-2: qualification routes need qualification, type or fitness permissions', async () => {
    const routes = await routesOnA();
    for (const route of routes) await expectPermissionRequired(app, route, nobody);
    const proofs = (routes.find((route) => route.url.endsWith('/transitions'))?.url ?? '')
      .replace(API, '')
      .replace('/transitions', '/proofs');
    await server().post(`${API}${proofs}`).attach('file', pdf('anonymous'), 'a.pdf').expect(401);
    await attach(nobody, proofs, pdf('nobody')).expect(403);
    await attach(readerS1, proofs, pdf('reader')).expect(403);
    // The referential is open to any session, filtered: empty for whoever holds nothing.
    await server().get(`${API}/qualification-types`).expect(401);
    const none = (await http(nobody).get('/qualification-types').expect(200)).body as {
      items: unknown[];
      canManage: boolean;
    };
    expect(none).toEqual({ items: [], canManage: false });
    await expectPermissionRequired(
      app,
      {
        method: 'post',
        url: `${API}/qualification-types`,
        body: { code: 'X_CODE', labels: { fr: 'x', en: 'x' }, defaultValidityMonths: null },
      },
      nobody,
    );
    // The referential is configured on the whole tenant only.
    await http(managerS1)
      .post('/qualification-types', {
        code: 'SCOPED',
        labels: { fr: 'DÉMO x', en: 'DEMO x' },
        defaultValidityMonths: null,
      })
      .expect(403);
    await http(managerS1).patch(`/qualification-types/${type.HOT.id}`, { version: 1 }).expect(403);
    // Fitness has permissions of its own: a reader of qualifications has none of them.
    await http(readerS1).get(`/people/${id.P1}/fitness`).expect(403);
    await http(fitnessReaderS1)
      .post(`/people/${id.P1}/fitness`, { status: 'UNFIT', assessedOn: '2025-01-10' })
      .expect(403);
    // A type manager reads the referential; a grantor reads it too; nobody else.
    await http(typeManager).get('/qualification-types').expect(200);
    await http(readerS1).get('/qualification-types').expect(200);
    await http(typeManager).get(`/people/${id.P1}/qualifications`).expect(403);
  });

  it('CC-1: a user of another tenant gets the answer of an unknown person or type', async () => {
    const routes = await routesOnA();
    for (const route of routes) {
      await expectInvisibleAcrossTenants(app, route, unknown(route.url), tokenB);
    }
    await expectProofUploadHidden(routes, tokenB);
    const listed = (await http(tokenB).get('/qualification-types?status=all').expect(200)).body as {
      items: QualificationTypeView[];
    };
    expect(listed.items.map((item) => item.id)).toEqual([type.B.id]);
    // Tenant B's type cannot be granted in tenant A.
    await grant(managerS1, id.P1, { typeId: type.B.id, obtainedOn: '2025-01-10' }).expect(404);
  });

  it('scope: a holder of S1 neither sees nor changes the qualifications of a person of S2', async () => {
    const onP2 = (
      await grant(everythingS2, id.P2, { typeId: type.HOT.id, obtainedOn: '2025-01-10' }).expect(
        201,
      )
    ).body as QualificationView;
    const q = `${API}/people/${id.P2}/qualifications/${onP2.id}`;
    const routes: EndpointCase[] = [
      { method: 'get', url: `${API}/people/${id.P2}/qualifications` },
      {
        method: 'post',
        url: `${API}/people/${id.P2}/qualifications`,
        body: { typeId: type.HOT.id, obtainedOn: '2025-01-10' },
      },
      {
        method: 'post',
        url: `${q}/transitions`,
        body: { action: 'withdraw', version: 1, reason: 'DÉMO motif' },
      },
    ];
    for (const route of routes) {
      await expectInvisibleOutsideScope(app, route, unknown(route.url), managerS1);
    }
    for (const route of [
      { method: 'get', url: `${API}/people/${id.P2}/fitness` },
      {
        method: 'post',
        url: `${API}/people/${id.P2}/fitness`,
        body: { status: 'UNFIT', assessedOn: '2025-01-10' },
      },
    ] as EndpointCase[]) {
      await expectInvisibleOutsideScope(app, route, unknown(route.url), fitnessS1);
    }
    await expectProofUploadHidden(routes, managerS1);
    // Reading the fitness of S2 shows nothing of the qualifications of S2.
    await http(readerS1FitnessS2).get(`/people/${id.P2}/qualifications`).expect(404);
    await http(readerS1FitnessS2).get(`/people/${id.P1}/fitness`).expect(404);
    await http(readerS1FitnessS2).get(`/people/${id.P2}/fitness`).expect(200);
  });

  // ------------------------------------------------------------- referential

  it('a type code is unique and immutable; an archived type grants nothing', async () => {
    const created = (
      await http(typeManager)
        .post('/qualification-types', {
          code: 'confined_space',
          labels: { fr: 'DÉMO Espace confiné', en: 'DEMO Confined space' },
          defaultValidityMonths: 36,
        })
        .expect(201)
    ).body as QualificationTypeView;
    expect(created).toMatchObject({ code: 'CONFINED_SPACE', defaultValidityMonths: 36 });
    const twice = await http(typeManager)
      .post('/qualification-types', {
        code: 'CONFINED_SPACE',
        labels: { fr: 'DÉMO x', en: 'DEMO x' },
        defaultValidityMonths: null,
      })
      .expect(409);
    expect(reasonOf(twice.body)).toBe('type_code_taken');
    // The code is not part of a change; a missing language is refused.
    await http(typeManager)
      .patch(`/qualification-types/${created.id}`, { version: 1, code: 'OTHER' })
      .expect(400);
    await http(typeManager)
      .patch(`/qualification-types/${created.id}`, { version: 1, labels: { fr: 'DÉMO x' } })
      .expect(400);
    const changed = (
      await http(typeManager)
        .patch(`/qualification-types/${created.id}`, { version: 1, defaultValidityMonths: null })
        .expect(200)
    ).body as QualificationTypeView;
    expect(changed).toMatchObject({ version: 2, defaultValidityMonths: null });
    const stale = await http(typeManager)
      .patch(`/qualification-types/${created.id}`, { version: 1, defaultValidityMonths: 12 })
      .expect(409);
    expect(reasonOf(stale.body)).toBe('stale_version');

    await http(typeManager).post(`/qualification-types/${created.id}/archive`).expect(200);
    const archived = await grant(managerS1, id.P3, {
      typeId: created.id,
      obtainedOn: '2025-01-10',
    }).expect(409);
    expect(reasonOf(archived.body)).toBe('type_archived');
    const active = (await http(readerS1).get('/qualification-types').expect(200)).body as {
      items: QualificationTypeView[];
      canManage: boolean;
    };
    expect(active.items.map((item) => item.id)).not.toContain(created.id);
    expect(active.canManage).toBe(false);
    await http(typeManager).post(`/qualification-types/${created.id}/restore`).expect(200);
    expect((await auditOf(created.id)).map((row) => row.action)).toEqual([
      'qualification_type.created',
      'qualification_type.updated',
      'qualification_type.archived',
      'qualification_type.restored',
    ]);

    // The database refuses a new code or a deletion, whatever the caller.
    expect(
      await sqlState(() =>
        sqlA(`UPDATE qualification_types SET code = 'OTHER' WHERE id = $1`, [created.id]),
      ),
    ).toBe('23514');
    expect(
      await sqlState(() => sqlA(`DELETE FROM qualification_types WHERE id = $1`, [created.id])),
    ).toBe('23514');
  });

  // ------------------------------------------------------------------ grants

  it('a grant ends with the type by default and is valid on the calendar of the site', async () => {
    const early = today(EARLY);
    const late = today(LATE);
    expect(early > late).toBe(true);

    const hot = await granted(id.P1, { typeId: type.HOT.id, obtainedOn: early });
    expect(hot).toMatchObject({
      obtainedOn: early,
      expiresOn: addMonths(early, 12),
      status: 'ACTIVE',
      state: 'VALID',
      availableActions: ['withdraw'],
      canAttachProof: true,
      proof: null,
    });
    // Today on S1 is still tomorrow on S2: not yet obtained there.
    const future = await grant(everythingS2, id.P2, {
      typeId: type.HOT.id,
      obtainedOn: early,
    }).expect(409);
    expect(reasonOf(future.body)).toBe('future_date');

    // Ending today on S2: valid there to its last day, already over on S1.
    const onLate = (
      await grant(everythingS2, id.P2, {
        typeId: type.HEIGHT.id,
        obtainedOn: '2025-01-10',
        expiresOn: late,
      }).expect(201)
    ).body as QualificationView;
    expect(onLate.state).toBe('VALID');
    const onEarly = await granted(id.P1, {
      typeId: type.HEIGHT.id,
      obtainedOn: '2025-01-10',
      expiresOn: late,
    });
    expect(onEarly.state).toBe('EXPIRED');
    // A type without default validity and no end given: it never ends.
    const open = await granted(id.P3, { typeId: type.HEIGHT.id, obtainedOn: '2025-01-10' });
    expect(open).toMatchObject({ expiresOn: null, state: 'VALID' });
    await grant(managerS1, id.P1, {
      typeId: type.HOT.id,
      obtainedOn: '2025-01-10',
      expiresOn: '2025-01-09',
    }).expect(400);

    const audit = await auditOf(hot.id);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: 'qualification.granted',
      metadata: { typeCode: 'HOT_WORK', obtainedOn: early, expiresOn: addMonths(early, 12) },
    });
  });

  it('a retried grant gives the same qualification; an archived person receives none', async () => {
    const clientId = uuidv7();
    const body = { id: clientId, typeId: type.HOT.id, obtainedOn: '2025-02-01' };
    const first = await granted(id.P3, body);
    const again = await granted(id.P3, body);
    expect(again.id).toBe(first.id);
    expect(await sqlA(`SELECT id FROM qualifications WHERE id = $1`, [clientId])).toHaveLength(1);
    // The same identifier for another person is not a retry.
    await grant(managerS1, id.P1, body).expect(409);

    const archivedId = (
      await http(tokenA)
        .post('/people', {
          siteId: id.S1,
          employerId: id.C1,
          lastName: 'DÉMO Archivé',
          firstName: 'DÉMO',
        })
        .expect(201)
    ).body.id as string;
    await http(tokenA).post(`/people/${archivedId}/archive`).expect(200);
    const refused = await grant(managerS1, archivedId, {
      typeId: type.HOT.id,
      obtainedOn: '2025-02-01',
    }).expect(409);
    expect(reasonOf(refused.body)).toBe('person_archived');
    expect((await qualificationsOf(managerS1, archivedId)).canGrant).toBe(false);
  });

  // --------------------------------------------------------------- withdrawal

  it('withdrawal needs a reason, is audited and ends the validity for good', async () => {
    const q = await granted(id.P3, { typeId: type.HOT.id, obtainedOn: '2025-03-01' });
    const url = `/people/${id.P3}/qualifications/${q.id}/transitions`;
    const noReason = await http(managerS1)
      .post(url, { action: 'withdraw', version: 1 })
      .expect(400);
    expect(reasonOf(noReason.body)).toBe('reason_required');
    const byReader = await http(readerS1)
      .post(url, { action: 'withdraw', version: 1, reason: 'DÉMO motif' })
      .expect(403);
    expect(reasonOf(byReader.body)).toBe('transition_forbidden');
    const stale = await http(managerS1)
      .post(url, { action: 'withdraw', version: 7, reason: 'DÉMO motif' })
      .expect(409);
    expect(reasonOf(stale.body)).toBe('stale_version');

    const withdrawn = (
      await http(managerS1)
        .post(url, { action: 'withdraw', version: 1, reason: '  DÉMO Habilitation suspendue ' })
        .expect(200)
    ).body as QualificationView;
    expect(withdrawn).toMatchObject({
      status: 'WITHDRAWN',
      state: 'WITHDRAWN',
      withdrawalReason: 'DÉMO Habilitation suspendue',
      availableActions: [],
      canAttachProof: false,
      version: 2,
    });
    const again = await http(managerS1)
      .post(url, { action: 'withdraw', version: 2, reason: 'DÉMO motif' })
      .expect(409);
    expect(reasonOf(again.body)).toBe('transition_not_allowed');
    const audit = await auditOf(q.id);
    expect(audit.map((row) => [row.action, row.from_status, row.to_status])).toEqual([
      ['qualification.granted', null, null],
      ['qualification.withdrawn', 'ACTIVE', 'WITHDRAWN'],
    ]);

    // The database keeps what was granted and what was withdrawn.
    expect(
      await sqlState(() =>
        sqlA(
          `UPDATE qualifications SET status = 'ACTIVE', withdrawn_at = NULL,
                withdrawn_by = NULL, withdrawal_reason = NULL WHERE id = $1`,
          [q.id],
        ),
      ),
    ).toBe('23514');
    const active = await granted(id.P3, { typeId: type.HOT.id, obtainedOn: '2025-03-01' });
    expect(
      await sqlState(() =>
        sqlA(`UPDATE qualifications SET expires_on = '2099-01-01' WHERE id = $1`, [active.id]),
      ),
    ).toBe('23514');
    expect(
      await sqlState(() => sqlA(`DELETE FROM qualifications WHERE id = $1`, [active.id])),
    ).toBe('23514');
  });

  // ------------------------------------------------------------------ fitness

  it('a reader of qualifications sees only whether the person is fit today', async () => {
    const before = await qualificationsOf(readerS1, id.P1);
    expect(before.fitToday).toBe(false);
    expect(before.canGrant).toBe(false);
    expect(before.today).toBe(today(EARLY));
    await grant(readerS1, id.P1, { typeId: type.HOT.id, obtainedOn: '2025-01-10' }).expect(403);
    // Granting on S2 does not grant on S1, where the person is only seen.
    const both = await accountWith([READ], { type: 'site', id: id.S1 });
    await grantPermissions(owner, both, [MANAGE], { type: 'site', id: id.S2 });
    const refused = await grant(await tokenOf(both), id.P1, {
      typeId: type.HOT.id,
      obtainedOn: '2025-01-10',
    }).expect(403);
    expect(reasonOf(refused.body)).toBe('outside_scope');

    const recorded = (
      await http(fitnessS1)
        .post(`/people/${id.P1}/fitness`, {
          status: 'FIT_WITH_RESTRICTIONS',
          assessedOn: today(EARLY),
          validUntil: '2099-12-31',
        })
        .expect(201)
    ).body as PersonFitness;
    expect(recorded).toMatchObject({
      fitToday: true,
      current: { status: 'FIT_WITH_RESTRICTIONS', validUntil: '2099-12-31' },
      canRecord: true,
    });
    const after = await qualificationsOf(readerS1, id.P1);
    expect(after.fitToday).toBe(true);
    const serialized = JSON.stringify(after);
    expect(serialized).not.toContain('FIT_WITH_RESTRICTIONS');
    expect(serialized).not.toContain('2099-12-31');
  });

  it('fitness is appended only, under its own permission, and its audit holds no status', async () => {
    const url = `/people/${id.P3}/fitness`;
    const future = await http(fitnessS1)
      .post(url, { status: 'UNFIT', assessedOn: addMonths(today(EARLY), 1) })
      .expect(409);
    expect(reasonOf(future.body)).toBe('future_date');
    await http(fitnessS1).post(url, { status: 'FIT', assessedOn: '2025-01-10' }).expect(400);
    const clientId = uuidv7();
    const fit = (
      await http(fitnessS1)
        .post(url, {
          id: clientId,
          status: 'FIT',
          assessedOn: '2025-01-10',
          validUntil: '2099-01-01',
        })
        .expect(201)
    ).body as PersonFitness;
    expect(fit.fitToday).toBe(true);
    const retried = (
      await http(fitnessS1)
        .post(url, {
          id: clientId,
          status: 'FIT',
          assessedOn: '2025-01-10',
          validUntil: '2099-01-01',
        })
        .expect(201)
    ).body as PersonFitness;
    expect(retried.history).toHaveLength(1);

    const unfit = (
      await http(fitnessS1)
        .post(url, { status: 'UNFIT', assessedOn: today(EARLY) })
        .expect(201)
    ).body as PersonFitness;
    expect(unfit).toMatchObject({
      fitToday: false,
      current: { status: 'UNFIT', validUntil: null },
    });
    expect(unfit.history.map((record) => record.status)).toEqual(['UNFIT', 'FIT']);

    const read = (await http(fitnessReaderS1).get(url).expect(200)).body as PersonFitness;
    expect(read).toMatchObject({ fitToday: false, canRecord: false });
    expect((await qualificationsOf(readerS1, id.P3)).fitToday).toBe(false);

    const audit = await sqlA<{ action: string; metadata: unknown }>(
      `SELECT action, metadata FROM audit_events
        WHERE action = 'fitness.recorded' AND resource_id = $1`,
      [id.P3],
    );
    expect(audit).toHaveLength(2);
    expect(JSON.stringify(audit)).not.toMatch(/UNFIT|"FIT"|2099/);

    expect(
      await sqlState(() =>
        sqlA(`UPDATE person_fitness SET status = 'FIT' WHERE person_id = $1`, [id.P3]),
      ),
    ).toBe('23514');
    expect(
      await sqlState(() => sqlA(`DELETE FROM person_fitness WHERE person_id = $1`, [id.P3])),
    ).toBe('23514');
  });

  // ------------------------------------------------------------------- proofs

  it('a proof is reached only through its qualification, and only while it is active', async () => {
    const q = await granted(id.P1, { typeId: type.HOT.id, obtainedOn: '2025-04-01' });
    const url = `/people/${id.P1}/qualifications/${q.id}/proofs`;
    const proofId = uuidv7();
    const first = (await attach(managerS1, url, pdf('first'), proofId).expect(201))
      .body as QualificationView;
    expect(first.proof).toMatchObject({ id: proofId, file: { mediaType: 'application/pdf' } });
    // A retried upload with the same identifier adds nothing.
    await attach(managerS1, url, pdf('first'), proofId).expect(201);
    // A reader cannot add one.
    await attach(readerS1, url, pdf('reader')).expect(403);
    const second = (await attach(managerS1, url, pdf('second')).expect(201))
      .body as QualificationView;
    expect(second.proof?.id).not.toBe(proofId);
    expect(
      await sqlA(`SELECT id FROM qualification_proofs WHERE qualification_id = $1`, [q.id]),
    ).toHaveLength(2);

    // The earlier proof stays reachable by a reader, through a traced signed link.
    const link = (await http(readerS1).post(`${url}/${proofId}/download-link`).expect(200))
      .body as { url: string };
    app.get(RateLimiter).reset();
    const downloaded = await server()
      .get(new URL(link.url).pathname)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(Buffer.compare(downloaded.body as Buffer, pdf('first'))).toBe(0);
    // Never through `/files`.
    await http(tokenA)
      .get(`/files/${first.proof?.file.id ?? ''}`)
      .expect(404);
    const files = (await http(tokenA).get('/files').expect(200)).body as {
      items: { id: string }[];
    };
    expect(files.items.map((file) => file.id)).not.toContain(first.proof?.file.id);
    expect((await auditOf(q.id)).map((row) => row.action)).toEqual([
      'qualification.granted',
      'qualification.proof_added',
      'qualification.proof_added',
      'qualification.proof_download_link_issued',
    ]);

    await http(managerS1)
      .post(`/people/${id.P1}/qualifications/${q.id}/transitions`, {
        action: 'withdraw',
        version: 1,
        reason: 'DÉMO motif',
      })
      .expect(200);
    const late = await attach(managerS1, url, pdf('late')).expect(409);
    expect(reasonOf(late.body)).toBe('withdrawn');
  });
});
