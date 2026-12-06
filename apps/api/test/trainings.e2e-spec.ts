import {
  addMonths,
  PERMISSIONS,
  type PermissionKey,
  type PersonQualifications,
  type QualificationTypeView,
  todayIn,
  type TrainingCourseList,
  type TrainingCourseView,
  type TrainingSessionSummary,
  type TrainingSessionView,
} from '@qhse/shared';
import type pg from 'pg';
import request from 'supertest';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { PDF_LABELS } from '../src/pdf/pdf-labels.js';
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
import { pdfText } from './support/pdf-text.js';
import { asTenant, sqlState } from './support/tenants.js';

/** Always at least one calendar day apart: UTC+14 and UTC-11. */
const EARLY = 'Pacific/Kiritimati';
const LATE = 'Pacific/Pago_Pago';
const {
  TRAINING_READ: READ,
  TRAINING_MANAGE: MANAGE,
  TRAINING_VALIDATE: VALIDATE,
  TRAINING_COURSE_MANAGE: MANAGE_COURSES,
  QUALIFICATION_READ,
} = PERMISSIONS;
const API = '/api/v1';
const PAST = { startsOn: '2025-03-10', endsOn: '2025-03-11' };

/**
 * Trainings (lot P3-03). Tenant A: C1 ── S1 (UTC+14), S2 (UTC-11); tenant B: CB ── SB.
 * P1, P3, P4 work on S1, P2 on S2, PB on SB.
 */
describe('Trainings (lot P3-03)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let adminA: Account;
  let tokenA: string;
  let tokenB: string;
  const id = {} as Record<
    'C1' | 'S1' | 'S2' | 'CB' | 'SB' | 'P1' | 'P2' | 'P3' | 'P4' | 'PB',
    string
  >;
  const type = {} as Record<'HOT' | 'HEIGHT', QualificationTypeView>;
  const course = {} as Record<'HOT' | 'AWARE' | 'B', TrainingCourseView>;
  /** Configures the catalogue, nothing else. */
  let courseManager: string;
  /** Reads, manages and validates the sessions of S1. */
  let managerS1: string;
  /** Reads and manages the sessions of S1, never validates. */
  let plannerS1: string;
  /** Reads the sessions of S1. */
  let readerS1: string;
  /** Reads the qualifications of S1. */
  let qualificationReaderS1: string;
  /** Holds nothing. */
  let nobody: string;
  /** Holds every training permission on S2 only. */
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
    return addUser(owner, adminA, `training-user${String(counter)}`, { permissions, scope });
  }
  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, adminA.tenantId, async () => (await owner.query<T>(sql, values)).rows);
  const auditOf = (resourceId: string) =>
    sqlA<{
      action: string;
      from_status: string | null;
      to_status: string | null;
      reason: string | null;
      metadata: Record<string, unknown> | null;
    }>(
      `SELECT action, from_status, to_status, reason, metadata FROM audit_events
        WHERE resource_id = $1 ORDER BY occurred_at, id`,
      [resourceId],
    );

  async function planned(
    token: string,
    body: Partial<{ courseId: string; siteId: string; startsOn: string; endsOn: string }> = {},
  ): Promise<TrainingSessionView> {
    return (
      await http(token)
        .post('/training-sessions', {
          courseId: course.HOT.id,
          siteId: id.S1,
          ...PAST,
          trainer: 'DÉMO Formateur',
          ...body,
        })
        .expect(201)
    ).body as TrainingSessionView;
  }
  async function registered(
    token: string,
    session: TrainingSessionView,
    personId: string,
  ): Promise<TrainingSessionView> {
    return (
      await http(token)
        .post(`/training-sessions/${session.id}/participants`, { personId })
        .expect(201)
    ).body as TrainingSessionView;
  }
  const participantOf = (session: TrainingSessionView, personId: string) => {
    const participant = session.participants.find((item) => item.person.id === personId);
    if (!participant) throw new Error(`no participant ${personId}`);
    return participant;
  };
  async function recorded(
    token: string,
    session: TrainingSessionView,
    personId: string,
    attendance: 'PRESENT' | 'ABSENT' | null,
    result: 'PASSED' | 'FAILED' | null,
  ): Promise<TrainingSessionView> {
    const participant = participantOf(session, personId);
    return (
      await http(token)
        .patch(`/training-sessions/${session.id}/participants/${participant.id}`, {
          version: participant.version,
          attendance,
          result,
        })
        .expect(200)
    ).body as TrainingSessionView;
  }
  const transition = (token: string, session: TrainingSessionView, body: object) =>
    http(token).post(`/training-sessions/${session.id}/transitions`, {
      version: session.version,
      ...body,
    });

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'train-alpha', { administrator: true });
    const adminB = await seedAccount(owner, 'train-bravo', { administrator: true });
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
    const newCourse = async (
      token: string,
      code: string,
      qualificationTypeId: string | null,
      validityMonths: number | null,
    ) =>
      (
        await http(token)
          .post('/training-courses', {
            code,
            labels: { fr: `DÉMO ${code}`, en: `DEMO ${code}` },
            qualificationTypeId,
            validityMonths,
          })
          .expect(201)
      ).body as TrainingCourseView;

    id.C1 = await company(tokenA, 'C1');
    id.S1 = await site(tokenA, id.C1, 'S1', EARLY);
    id.S2 = await site(tokenA, id.C1, 'S2', LATE);
    id.CB = await company(tokenB, 'CB');
    id.SB = await site(tokenB, id.CB, 'SB', 'Africa/Brazzaville');
    id.P1 = await person(tokenA, id.S1, id.C1, 'Un');
    id.P2 = await person(tokenA, id.S2, id.C1, 'Deux');
    id.P3 = await person(tokenA, id.S1, id.C1, 'Trois');
    id.P4 = await person(tokenA, id.S1, id.C1, 'Quatre');
    id.PB = await person(tokenB, id.SB, id.CB, 'Bravo');
    type.HOT = await newType(tokenA, 'HOT_WORK', 12);
    type.HEIGHT = await newType(tokenA, 'WORK_AT_HEIGHT', null);
    course.HOT = await newCourse(tokenA, 'HOT_WORK_BASIC', type.HOT.id, 24);
    course.AWARE = await newCourse(tokenA, 'SITE_INDUCTION', null, null);
    course.B = await newCourse(tokenB, 'HOT_WORK_BASIC', null, null);

    const s1 = { type: 'site', id: id.S1 } as const;
    const s2 = { type: 'site', id: id.S2 } as const;
    courseManager = await tokenOf(await accountWith([MANAGE_COURSES]));
    managerS1 = await tokenOf(await accountWith([READ, MANAGE, VALIDATE], s1));
    plannerS1 = await tokenOf(await accountWith([READ, MANAGE], s1));
    readerS1 = await tokenOf(await accountWith([READ], s1));
    qualificationReaderS1 = await tokenOf(await accountWith([QUALIFICATION_READ], s1));
    nobody = await tokenOf(await accountWith([]));
    everythingS2 = await tokenOf(await accountWith([READ, MANAGE, VALIDATE], s2));
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  // ---------------------------------------------------------- access contract

  /** One of each route about one record, on records of tenant A. */
  async function routesOnA(): Promise<EndpointCase[]> {
    let session = await planned(managerS1);
    session = await registered(managerS1, session, id.P1);
    session = await recorded(managerS1, session, id.P1, 'PRESENT', 'PASSED');
    const participant = participantOf(session, id.P1);
    const s = `${API}/training-sessions/${session.id}`;
    return [
      {
        method: 'patch',
        url: `${API}/training-courses/${course.AWARE.id}`,
        body: { version: 1, labels: { fr: 'DÉMO x', en: 'DEMO x' } },
      },
      { method: 'post', url: `${API}/training-courses/${course.AWARE.id}/archive` },
      { method: 'post', url: `${API}/training-courses/${course.AWARE.id}/restore` },
      { method: 'get', url: s },
      { method: 'patch', url: s, body: { version: session.version, trainer: 'DÉMO Autre' } },
      {
        method: 'post',
        url: `${s}/transitions`,
        body: { action: 'cancel', version: session.version, reason: 'DÉMO motif' },
      },
      { method: 'post', url: `${s}/participants`, body: { personId: id.P3 } },
      {
        method: 'patch',
        url: `${s}/participants/${participant.id}`,
        body: { version: participant.version, attendance: 'ABSENT', result: null },
      },
      {
        method: 'post',
        url: `${s}/participants/${participant.id}/remove`,
        body: { version: participant.version },
      },
      { method: 'get', url: `${s}/participants/${participant.id}/attestation` },
    ];
  }

  /** The same route with every identifier replaced by a random one. */
  const unknown = (url: string) =>
    url.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, () => uuidv7());

  it('CC-2: training routes need training or course permissions', async () => {
    const routes = await routesOnA();
    const lists: EndpointCase[] = [
      { method: 'get', url: `${API}/training-sessions` },
      { method: 'get', url: `${API}/training-sessions/options` },
      {
        method: 'post',
        url: `${API}/training-sessions`,
        body: { courseId: course.HOT.id, siteId: id.S1, ...PAST, trainer: 'DÉMO x' },
      },
      {
        method: 'post',
        url: `${API}/training-courses`,
        body: {
          code: 'X_CODE',
          labels: { fr: 'x', en: 'x' },
          qualificationTypeId: null,
          validityMonths: null,
        },
      },
    ];
    for (const route of [...routes, ...lists]) await expectPermissionRequired(app, route, nobody);
    // The catalogue is open to any session, filtered: empty for whoever holds nothing.
    await server().get(`${API}/training-courses`).expect(401);
    expect((await http(nobody).get('/training-courses').expect(200)).body).toEqual({
      items: [],
      canManage: false,
    });
    expect(
      ((await http(readerS1).get('/training-courses').expect(200)).body as TrainingCourseList)
        .canManage,
    ).toBe(false);
    // The catalogue is configured on the whole tenant only.
    await http(managerS1)
      .post('/training-courses', {
        code: 'SCOPED',
        labels: { fr: 'DÉMO x', en: 'DEMO x' },
        qualificationTypeId: null,
        validityMonths: null,
      })
      .expect(403);
    // A course manager configures the catalogue and sees no session.
    await http(courseManager).get('/training-courses').expect(200);
    await http(courseManager).get('/training-sessions').expect(403);
    // A reader plans nothing and changes nothing.
    const session = await planned(managerS1);
    await http(readerS1).get('/training-sessions/options').expect(403);
    await http(readerS1)
      .patch(`/training-sessions/${session.id}`, { version: session.version, trainer: 'x' })
      .expect(403);
    // Seen on S1 but managed on S2 only: outside the scope of the role.
    const mixed = await accountWith([READ], { type: 'site', id: id.S1 });
    await grantPermissions(owner, mixed, [MANAGE], { type: 'site', id: id.S2 });
    const edit = await http(await tokenOf(mixed))
      .patch(`/training-sessions/${session.id}`, { version: session.version, trainer: 'x' })
      .expect(403);
    expect(reasonOf(edit.body)).toBe('outside_scope');
    expect(
      reasonOf(
        (
          await transition(readerS1, session, { action: 'cancel', reason: 'DÉMO motif' }).expect(
            403,
          )
        ).body,
      ),
    ).toBe('transition_forbidden');
  });

  it('CC-1: a user of another tenant gets the answer of an unknown session or course', async () => {
    const routes = await routesOnA();
    for (const route of routes) {
      await expectInvisibleAcrossTenants(app, route, unknown(route.url), tokenB);
    }
    const listed = (await http(tokenB).get('/training-courses?status=all').expect(200))
      .body as TrainingCourseList;
    expect(listed.items.map((item) => item.id)).toEqual([course.B.id]);
    const sessions = (await http(tokenB).get('/training-sessions').expect(200)).body as {
      items: TrainingSessionSummary[];
      total: number;
    };
    expect(sessions).toMatchObject({ items: [], total: 0 });
    // Tenant A's site, course and type are unknown in tenant B, and the other way round.
    await http(tokenB)
      .post('/training-sessions', {
        courseId: course.B.id,
        siteId: id.S1,
        ...PAST,
        trainer: 'DÉMO x',
      })
      .expect(404);
    await http(managerS1)
      .post('/training-sessions', {
        courseId: course.B.id,
        siteId: id.S1,
        ...PAST,
        trainer: 'DÉMO x',
      })
      .expect(404);
    await http(tokenB)
      .post('/training-courses', {
        code: 'FOREIGN_TYPE',
        labels: { fr: 'DÉMO x', en: 'DEMO x' },
        qualificationTypeId: type.HOT.id,
        validityMonths: null,
      })
      .expect(404);
    const mine = await planned(managerS1);
    await http(managerS1)
      .post(`/training-sessions/${mine.id}/participants`, { personId: id.PB })
      .expect(404);
  });

  it('scope: a holder of S1 neither sees nor changes the sessions of S2', async () => {
    let onS2 = await planned(everythingS2, { siteId: id.S2 });
    onS2 = await registered(everythingS2, onS2, id.P2);
    const participant = participantOf(onS2, id.P2);
    const s = `${API}/training-sessions/${onS2.id}`;
    const routes: EndpointCase[] = [
      { method: 'get', url: s },
      { method: 'patch', url: s, body: { version: onS2.version, trainer: 'DÉMO x' } },
      {
        method: 'post',
        url: `${s}/transitions`,
        body: { action: 'cancel', version: onS2.version, reason: 'DÉMO motif' },
      },
      { method: 'post', url: `${s}/participants`, body: { personId: id.P2 } },
      {
        method: 'patch',
        url: `${s}/participants/${participant.id}`,
        body: { version: participant.version, attendance: 'ABSENT', result: null },
      },
      {
        method: 'post',
        url: `${s}/participants/${participant.id}/remove`,
        body: { version: participant.version },
      },
      { method: 'get', url: `${s}/participants/${participant.id}/attestation` },
    ];
    for (const route of routes) {
      await expectInvisibleOutsideScope(app, route, unknown(route.url), managerS1);
    }
    const onS1 = await planned(managerS1);
    await expectListLimitedToScope(app, `${API}/training-sessions?pageSize=100`, everythingS2, {
      visibleIds: [onS2.id],
      hiddenIds: [onS1.id],
    });
    // Planning on S2, or registering a person of S2 on S1: unknown.
    await http(managerS1)
      .post('/training-sessions', {
        courseId: course.HOT.id,
        siteId: id.S2,
        ...PAST,
        trainer: 'DÉMO x',
      })
      .expect(404);
    await http(managerS1)
      .post(`/training-sessions/${onS1.id}/participants`, { personId: id.P2 })
      .expect(404);
    const options = (await http(managerS1).get('/training-sessions/options').expect(200)).body as {
      sites: { id: string }[];
    };
    expect(options.sites.map((item) => item.id)).toEqual([id.S1]);
    // The candidates of a session are the active people of its site only.
    expect(onS1.candidates.map((candidate) => candidate.id).sort()).toEqual(
      [id.P1, id.P3, id.P4].sort(),
    );
  });

  // -------------------------------------------------------------- catalogue

  it('a course code is unique and immutable; an archived course is not planned', async () => {
    const body = {
      code: 'CONFINED_SPACE',
      labels: { fr: 'DÉMO Espace confiné', en: 'DEMO Confined space' },
      qualificationTypeId: type.HEIGHT.id,
      validityMonths: null,
    };
    const created = (await http(courseManager).post('/training-courses', body).expect(201))
      .body as TrainingCourseView;
    expect(created.qualificationType).toMatchObject({ id: type.HEIGHT.id, code: 'WORK_AT_HEIGHT' });
    expect(
      reasonOf((await http(courseManager).post('/training-courses', body).expect(409)).body),
    ).toBe('course_code_taken');
    // A validity without a delivered qualification is refused.
    await http(courseManager)
      .post('/training-courses', {
        ...body,
        code: 'NO_TYPE',
        qualificationTypeId: null,
        validityMonths: 6,
      })
      .expect(400);
    // Removing the delivered type clears its validity.
    const withValidity = (
      await http(courseManager)
        .patch(`/training-courses/${created.id}`, { version: 1, validityMonths: 36 })
        .expect(200)
    ).body as TrainingCourseView;
    const withoutType = (
      await http(courseManager)
        .patch(`/training-courses/${created.id}`, {
          version: withValidity.version,
          qualificationTypeId: null,
        })
        .expect(200)
    ).body as TrainingCourseView;
    expect(withoutType).toMatchObject({ qualificationType: null, validityMonths: null });
    // The code never changes, and a course is never deleted (trigger).
    expect(
      await sqlState(() =>
        sqlA(`UPDATE training_courses SET code = 'OTHER' WHERE id = $1`, [created.id]),
      ),
    ).toBe('23514');
    expect(
      await sqlState(() => sqlA(`DELETE FROM training_courses WHERE id = $1`, [created.id])),
    ).toBe('23514');
    // An archived course is not planned; an archived type is not delivered.
    await http(courseManager).post(`/training-courses/${created.id}/archive`).expect(200);
    expect(
      reasonOf(
        (
          await http(managerS1)
            .post('/training-sessions', {
              courseId: created.id,
              siteId: id.S1,
              ...PAST,
              trainer: 'DÉMO x',
            })
            .expect(409)
        ).body,
      ),
    ).toBe('course_archived');
    const archivedType = (
      await http(tokenA)
        .post('/qualification-types', {
          code: 'OLD_TYPE',
          labels: { fr: 'DÉMO x', en: 'DEMO x' },
          defaultValidityMonths: null,
        })
        .expect(201)
    ).body as QualificationTypeView;
    await http(tokenA).post(`/qualification-types/${archivedType.id}/archive`).expect(200);
    expect(
      reasonOf(
        (
          await http(courseManager)
            .post('/training-courses', {
              ...body,
              code: 'OLD_COURSE',
              qualificationTypeId: archivedType.id,
            })
            .expect(409)
        ).body,
      ),
    ).toBe('type_archived');
    // The catalogue's changes are audited.
    expect((await auditOf(created.id)).map((event) => event.action)).toEqual([
      'training_course.created',
      'training_course.updated',
      'training_course.updated',
      'training_course.archived',
    ]);
  });

  // ------------------------------------------------------------- validation

  it('validation delivers the qualification to those present and passed only, referencing the session', async () => {
    let session = await planned(managerS1);
    for (const person of [id.P1, id.P3, id.P4]) {
      session = await registered(managerS1, session, person);
    }
    expect(session.blockers).toEqual(['attendance_missing']);
    expect(session.availableActions).toEqual(['cancel']);
    expect(
      reasonOf((await transition(managerS1, session, { action: 'validate' }).expect(409)).body),
    ).toBe('attendance_missing');
    session = await recorded(managerS1, session, id.P1, 'PRESENT', 'PASSED');
    session = await recorded(managerS1, session, id.P3, 'PRESENT', null);
    session = await recorded(managerS1, session, id.P4, 'ABSENT', null);
    expect(session.blockers).toEqual(['result_missing']);
    session = await recorded(managerS1, session, id.P3, 'PRESENT', 'FAILED');
    expect(session.blockers).toEqual([]);
    expect(session.availableActions.sort()).toEqual(['cancel', 'validate']);
    // An absent person has no result.
    const absent = participantOf(session, id.P4);
    await http(managerS1)
      .patch(`/training-sessions/${session.id}/participants/${absent.id}`, {
        version: absent.version,
        attendance: 'ABSENT',
        result: 'FAILED',
      })
      .expect(400);
    // A planner without the validation permission does not validate.
    expect(
      reasonOf((await transition(plannerS1, session, { action: 'validate' }).expect(403)).body),
    ).toBe('transition_forbidden');

    const validated = (await transition(managerS1, session, { action: 'validate' }).expect(200))
      .body as TrainingSessionView;
    expect(validated).toMatchObject({ status: 'VALIDATED', availableActions: [], canEdit: false });
    const passed = participantOf(validated, id.P1);
    expect(passed.qualificationId).not.toBeNull();
    expect(participantOf(validated, id.P3).qualificationId).toBeNull();
    expect(participantOf(validated, id.P4).qualificationId).toBeNull();

    // P1 holds the qualification, obtained on the last day, valid for the course's months.
    const p1 = (
      await http(qualificationReaderS1).get(`/people/${id.P1}/qualifications`).expect(200)
    ).body as PersonQualifications;
    const delivered = p1.items.find((item) => item.id === passed.qualificationId);
    expect(delivered).toMatchObject({
      type: { id: type.HOT.id },
      obtainedOn: PAST.endsOn,
      expiresOn: addMonths(PAST.endsOn, 24),
      trainingSessionId: session.id,
      state: 'VALID',
    });
    for (const person of [id.P3, id.P4]) {
      const items = (
        (await http(qualificationReaderS1).get(`/people/${person}/qualifications`).expect(200))
          .body as PersonQualifications
      ).items;
      expect(items.filter((item) => item.trainingSessionId === session.id)).toEqual([]);
    }
    // Audited: the session's transition, the delivered qualification with its session.
    const events = await auditOf(session.id);
    expect(events.at(-1)).toMatchObject({
      action: 'training_session.validated',
      from_status: 'PLANNED',
      to_status: 'VALIDATED',
      metadata: { delivered: 1, participants: 3 },
    });
    const grant = await auditOf(passed.qualificationId ?? '');
    expect(grant[0]).toMatchObject({
      action: 'qualification.granted',
      metadata: { trainingSessionId: session.id, sessionNumber: session.number },
    });
  });

  it('a session is validated once over on the calendar of its site', async () => {
    // Today on S1 (UTC+14) is always later than today on S2 (UTC-11).
    const todayS1 = today(EARLY);
    let session = await planned(managerS1, { startsOn: todayS1, endsOn: todayS1 });
    session = await registered(managerS1, session, id.P1);
    session = await recorded(managerS1, session, id.P1, 'ABSENT', null);
    expect(session.blockers).toEqual([]);
    // The same day is still to come on S2.
    let later = await planned(everythingS2, { siteId: id.S2, startsOn: todayS1, endsOn: todayS1 });
    later = await registered(everythingS2, later, id.P2);
    later = await recorded(everythingS2, later, id.P2, 'ABSENT', null);
    expect(later.blockers).toEqual(['not_ended']);
    expect(
      reasonOf((await transition(everythingS2, later, { action: 'validate' }).expect(409)).body),
    ).toBe('not_ended');
    // Without anyone present and passed, the validation delivers nothing.
    const validated = (await transition(managerS1, session, { action: 'validate' }).expect(200))
      .body as TrainingSessionView;
    expect(validated.participants.every((item) => item.qualificationId === null)).toBe(true);
  });

  it('a validated or cancelled session changes no more', async () => {
    let session = await planned(managerS1);
    session = await registered(managerS1, session, id.P1);
    session = await recorded(managerS1, session, id.P1, 'PRESENT', 'PASSED');
    // A cancellation needs a reason.
    expect(
      reasonOf((await transition(managerS1, session, { action: 'cancel' }).expect(400)).body),
    ).toBe('reason_required');
    const cancelled = (
      await transition(managerS1, session, { action: 'cancel', reason: 'DÉMO météo' }).expect(200)
    ).body as TrainingSessionView;
    expect(cancelled).toMatchObject({
      status: 'CANCELLED',
      cancellationReason: 'DÉMO météo',
      availableActions: [],
    });
    // Nothing changes it through the API any more.
    const participant = participantOf(cancelled, id.P1);
    for (const res of [
      await http(managerS1)
        .patch(`/training-sessions/${session.id}`, { version: cancelled.version, trainer: 'x' })
        .expect(409),
      await http(managerS1)
        .post(`/training-sessions/${session.id}/participants`, { personId: id.P3 })
        .expect(409),
      await http(managerS1)
        .patch(`/training-sessions/${session.id}/participants/${participant.id}`, {
          version: participant.version,
          attendance: 'ABSENT',
          result: null,
        })
        .expect(409),
    ]) {
      expect(reasonOf(res.body)).toBe('not_editable');
    }
    expect(
      reasonOf((await transition(managerS1, cancelled, { action: 'validate' }).expect(409)).body),
    ).toBe('transition_not_allowed');
    // Nor directly in the database.
    expect(
      await sqlState(() =>
        sqlA(`UPDATE training_sessions SET trainer = 'x' WHERE id = $1`, [session.id]),
      ),
    ).toBe('23514');
    expect(
      await sqlState(() =>
        sqlA(
          `UPDATE training_participants SET attendance = 'ABSENT', result = NULL WHERE id = $1`,
          [participant.id],
        ),
      ),
    ).toBe('23514');
    expect(
      await sqlState(() => sqlA(`DELETE FROM training_sessions WHERE id = $1`, [session.id])),
    ).toBe('23514');
    expect(
      await sqlState(() =>
        sqlA(`DELETE FROM training_participants WHERE id = $1`, [participant.id]),
      ),
    ).toBe('23514');
    // A session is not validated in the database while an attendance is missing.
    let open = await planned(managerS1);
    open = await registered(managerS1, open, id.P3);
    expect(
      await sqlState(() =>
        sqlA(
          `UPDATE training_sessions SET status = 'VALIDATED', validated_at = now(),
           validated_by = created_by WHERE id = $1`,
          [open.id],
        ),
      ),
    ).toBe('23514');
    expect((await auditOf(session.id)).at(-1)).toMatchObject({
      action: 'training_session.cancelled',
      from_status: 'PLANNED',
      to_status: 'CANCELLED',
      reason: 'DÉMO météo',
    });
  });

  // ----------------------------------------------------------- participants

  it('registers people of the site once, removes them and registers them again', async () => {
    let session = await planned(managerS1);
    const clientId = uuidv7();
    const first = await http(managerS1)
      .post(`/training-sessions/${session.id}/participants`, { id: clientId, personId: id.P1 })
      .expect(201);
    // Retried with the same identifier: the same registration, once.
    const again = await http(managerS1)
      .post(`/training-sessions/${session.id}/participants`, { id: clientId, personId: id.P1 })
      .expect(201);
    expect((again.body as TrainingSessionView).participants).toHaveLength(1);
    session = first.body as TrainingSessionView;
    expect(
      reasonOf(
        (
          await http(managerS1)
            .post(`/training-sessions/${session.id}/participants`, { personId: id.P1 })
            .expect(409)
        ).body,
      ),
    ).toBe('participant_taken');
    session = await recorded(managerS1, session, id.P1, 'PRESENT', 'PASSED');
    const participant = participantOf(session, id.P1);
    // A stale version is refused.
    expect(
      reasonOf(
        (
          await http(managerS1)
            .post(`/training-sessions/${session.id}/participants/${participant.id}/remove`, {
              version: participant.version - 1,
            })
            .expect(409)
        ).body,
      ),
    ).toBe('stale_version');
    session = (
      await http(managerS1)
        .post(`/training-sessions/${session.id}/participants/${participant.id}/remove`, {
          version: participant.version,
        })
        .expect(200)
    ).body as TrainingSessionView;
    expect(session.participants).toEqual([]);
    expect(session.candidates.map((candidate) => candidate.id)).toContain(id.P1);
    // Registered again: the same row, cleared.
    session = await registered(managerS1, session, id.P1);
    expect(participantOf(session, id.P1)).toMatchObject({
      id: participant.id,
      attendance: null,
      result: null,
    });
    // An archived person is not registered.
    const archived = (
      await http(tokenA)
        .post('/people', {
          siteId: id.S1,
          employerId: id.C1,
          lastName: 'DÉMO Archivé',
          firstName: 'DÉMO',
        })
        .expect(201)
    ).body as { id: string };
    await http(tokenA).post(`/people/${archived.id}/archive`).expect(200);
    expect(
      reasonOf(
        (
          await http(managerS1)
            .post(`/training-sessions/${session.id}/participants`, { personId: archived.id })
            .expect(409)
        ).body,
      ),
    ).toBe('person_archived');
    expect((await auditOf(session.id)).map((event) => event.action)).toEqual([
      'training_session.created',
      'training_session.participant_added',
      'training_session.participant_recorded',
      'training_session.participant_removed',
      'training_session.participant_added',
    ]);
  });

  // ---------------------------------------------------------- attestation

  it('prints the attestation of a participant who passed a validated session, audited', async () => {
    let session = await planned(managerS1, { courseId: course.HOT.id });
    session = await registered(managerS1, session, id.P1);
    session = await registered(managerS1, session, id.P3);
    session = await recorded(managerS1, session, id.P1, 'PRESENT', 'PASSED');
    session = await recorded(managerS1, session, id.P3, 'PRESENT', 'FAILED');
    const passed = participantOf(session, id.P1);
    const failed = participantOf(session, id.P3);
    const url = (participantId: string, locale = 'fr') =>
      `/training-sessions/${session.id}/participants/${participantId}/attestation?locale=${locale}`;
    // Not before the validation.
    expect(reasonOf((await http(readerS1).get(url(passed.id)).expect(409)).body)).toBe(
      'not_attested',
    );
    session = (await transition(managerS1, session, { action: 'validate' }).expect(200))
      .body as TrainingSessionView;
    expect(participantOf(session, id.P1).canDownloadAttestation).toBe(true);
    expect(participantOf(session, id.P3).canDownloadAttestation).toBe(false);
    expect(reasonOf((await http(readerS1).get(url(failed.id)).expect(409)).body)).toBe(
      'not_attested',
    );
    const res = await http(readerS1)
      .get(url(passed.id))
      .buffer(true)
      .parse((response, done) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    const words = PDF_LABELS.fr;
    expect(res.headers['content-disposition']).toMatch(
      new RegExp(
        `^attachment; filename="${words.files.trainingAttestation}-${session.number}-PER-\\d+\\.pdf"$`,
      ),
    );
    const text = (await pdfText(res.body as Buffer)).text.replace(/\s+/g, ' ');
    expect(text).toContain(words.titles.trainingAttestation);
    expect(text).toContain('DÉMO HOT_WORK_BASIC');
    expect(text).toContain('DÉMO Un');
    expect(text).toContain(words.trainingAttestation.qualification);
    expect(text).toContain('DÉMO HOT_WORK');
    const events = await auditOf(session.id);
    expect(events.at(-1)).toMatchObject({
      action: 'training_session.attestation_generated',
      metadata: { locale: 'fr', participantId: passed.id },
    });
  });
});
