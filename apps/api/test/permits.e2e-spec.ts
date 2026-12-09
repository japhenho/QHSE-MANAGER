import {
  PERMISSIONS,
  type PermissionKey,
  type PermitTypeDefinition,
  type RiskMatrixDefinition,
  todayIn,
  utcToZonedLocal,
} from '@qhse/shared';
import type pg from 'pg';
import request from 'supertest';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { uuidv7 } from '../src/tenancy/index.js';
import { createTestApp, type TestApp } from './create-test-app.js';
import { type Account, addUser, FakeClock, openSession, seedAccount } from './support/auth.js';
import { createOwnerClient, resetDatabase } from './support/db.js';
import {
  type EndpointCase,
  expectInvisibleAcrossTenants,
  expectInvisibleOutsideScope,
  expectListExcludes,
  expectPermissionRequired,
} from './support/endpoint-contract.js';
import { pdfText } from './support/pdf-text.js';
import { asTenant, sqlState } from './support/tenants.js';

const ZONE = 'Africa/Brazzaville';
const SITE = { countryCode: 'CG', timeZone: ZONE, currencyCode: 'XAF' };
const {
  PERMIT_READ: READ,
  PERMIT_MANAGE: MANAGE,
  PERMIT_APPROVE: APPROVE,
  PERMIT_LOCKOUT: LOCKOUT,
  PERMIT_SIMOPS: SIMOPS,
  PERMIT_ZONE_MANAGE: ZONE_MANAGE,
} = PERMISSIONS;
const BASE = '/api/v1/permits';
const HOUR = 3_600_000;

const labels = (text: string) => ({ fr: `DÉMO ${text}`, en: `DEMO ${text}` });

interface PermitBody {
  id: string;
  number: string;
  status: string;
  site: { id: string };
  type: { id: string; code: string; versionId: string | null; versionNumber: number | null };
  location: string;
  startsAt: string | null;
  endsAt: string | null;
  endsAtLocal: string | null;
  workers: { id: string; check: { fit: boolean; missingTypeIds: string[] } | null }[];
  steps: { number: number; permission: string; count: number; given: number }[];
  approvals: { stepNumber: number; approver: { id: string } }[];
  blockers: { kind: string }[];
  activation: {
    conditions: { condition: string; met: boolean }[];
    inspections: { id: string }[];
  } | null;
  isolationPoints: PointBody[];
  canAddIsolationPoint: boolean;
  extensionCount: number;
  version: number;
  availableActions: string[];
  canEdit: boolean;
}

interface PointBody {
  id: string;
  position: number;
  equipment: string;
  status: string;
  appliedBy: { id: string } | null;
  verifiedBy: { id: string } | null;
  version: number;
  availableActions: string[];
  canEdit: boolean;
}

const POINT = {
  equipment: 'DÉMO Disjoncteur Q12',
  energy: 'ELECTRICAL',
  method: 'DÉMO Cadenas sur la poignée',
  lockNumber: 'C-07',
};

/** A 3 × 3 matrix where nothing demands measures: an analysis needs no justification. */
const MATRIX: RiskMatrixDefinition = {
  likelihood: [1, 2, 3].map((n) => ({ labels: labels(`P${n}`) })),
  severity: [1, 2, 3].map((n) => ({ labels: labels(`G${n}`) })),
  levels: [
    { code: 'LOW', labels: labels('faible'), color: 'green', requiresMeasures: false },
    { code: 'HIGH', labels: labels('élevé'), color: 'red', requiresMeasures: true },
  ],
  grid: [1, 2, 3].map((l) => [1, 2, 3].map((s) => (l * s < 9 ? 'LOW' : 'HIGH'))),
};

/**
 * Work permits (lot P3-06). Tenant A: C1 ── S1, S2; tenant B: CB ── SB. Every instant is
 * read on a fake server clock, which the tests move forward.
 */
describe('Work permits (lot P3-06)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let clock: FakeClock;
  let adminA: Account;
  let tokenA: string;
  let tokenB: string;
  const id = {} as Record<'C1' | 'S1' | 'S2' | 'CB' | 'SB', string>;
  /** Requests permits on S1. */
  let requester: string;
  /** Approves (step 1) and closes on S1. */
  let approverS1: string;
  /** Manages permits on S1: approves step 2 of the full type. */
  let managerS1: string;
  /** Holds every permit permission on S1. */
  let allS1: string;
  let readerS1: string;
  let managerS2: string;
  let nobody: string;
  let validator: string;
  /** Apply and verify the isolation points on S1. */
  let lockerS1: string;
  let verifierS1: string;
  /** Qualification type required by the full type. */
  let hotWork: string;
  let checklistId: string;
  /** People of S1: fit and qualified; fit, not qualified; of S2. */
  let qualified: string;
  let unqualified: string;
  let personS2: string;
  /** Types: everything required (two steps); simple (one step); lockout required. */
  let fullType: string;
  let simpleType: string;
  let lockoutType: string;

  const server = () => request(app.getHttpServer());
  /**
   * Accounts by their first token. Moving the clock by hours outlives access tokens: the
   * tests keep the first token as a handle, and requests send the account's latest one.
   */
  const accounts = new Map<string, Account>();
  const latest = new Map<string, string>();
  async function advance(seconds: number): Promise<void> {
    clock.advance(seconds);
    app.get(RateLimiter).reset();
    for (const [first, account] of accounts) {
      latest.set(first, (await openSession(app, account)).accessToken);
    }
  }
  const current = (token: string) => latest.get(token) ?? token;
  const http = (token: string) => {
    const auth = { Authorization: `Bearer ${current(token)}` };
    return {
      get: (url: string) => server().get(`/api/v1${url}`).set(auth),
      post: (url: string, body: object = {}) => server().post(`/api/v1${url}`).set(auth).send(body),
      patch: (url: string, body: object) => server().patch(`/api/v1${url}`).set(auth).send(body),
      put: (url: string, body: object) => server().put(`/api/v1${url}`).set(auth).send(body),
    };
  };
  const reasonOf = (body: unknown) => (body as { details?: { reason?: string } }).details?.reason;
  const local = (offsetHours: number) =>
    utcToZonedLocal(new Date(clock.now().getTime() + offsetHours * HOUR), ZONE);
  const today = () => todayIn(ZONE, clock.now());

  async function tokenOf(account: Account): Promise<string> {
    app.get(RateLimiter).reset();
    const token = (await openSession(app, account)).accessToken;
    accounts.set(token, account);
    return token;
  }
  let counter = 0;
  async function accountWith(
    permissions: readonly PermissionKey[],
    scope?: { type: 'company' | 'site'; id: string },
  ): Promise<string> {
    counter += 1;
    return tokenOf(
      await addUser(owner, adminA, `permit-user${String(counter)}`, { permissions, scope }),
    );
  }
  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, adminA.tenantId, async () => (await owner.query<T>(sql, values)).rows);

  async function publishedType(code: string, definition: PermitTypeDefinition, siteId?: string) {
    const type = (
      await http(tokenA)
        .post('/permit-types', {
          code,
          title: labels(code),
          definition,
          ...(siteId ? { siteId } : {}),
        })
        .expect(201)
    ).body as { id: string; draft: { id: string } };
    await http(tokenA)
      .post(`/permit-types/${type.id}/versions/${type.draft.id}/transitions`, {
        action: 'publish',
        version: 1,
      })
      .expect(200);
    return type.id;
  }
  const simple = (overrides: Partial<PermitTypeDefinition> = {}): PermitTypeDefinition => ({
    maxDurationHours: 8,
    extensions: { maxCount: 1, maxHours: 4 },
    approvals: {
      steps: [{ id: uuidv7(), permission: APPROVE, count: 1 }],
      separationOfDuties: true,
    },
    qualificationTypeIds: [],
    taskAnalysisRequired: false,
    checklistTemplateId: null,
    lockoutRequired: false,
    contractorsClearedRequired: false,
    ...overrides,
  });

  const permitOf = async (token: string, permitId: string) =>
    (await http(token).get(`/permits/${permitId}`).expect(200)).body as PermitBody;
  const move = (token: string, permit: PermitBody, action: string, extra: object = {}) =>
    http(token).post(`/permits/${permit.id}/transitions`, {
      action,
      version: permit.version,
      ...extra,
    });
  async function moved(token: string, permit: PermitBody, action: string, extra: object = {}) {
    return (await move(token, permit, action, extra).expect(200)).body as PermitBody;
  }

  const addPoint = async (token: string, permit: PermitBody, body: object = POINT) =>
    (await http(token).post(`/permits/${permit.id}/isolation-points`, body).expect(201))
      .body as PermitBody;
  const pointMove = (
    token: string,
    permit: PermitBody,
    point: PointBody,
    action: string,
    extra: object = {},
  ) =>
    http(token).post(`/permits/${permit.id}/isolation-points/${point.id}/transitions`, {
      action,
      version: point.version,
      ...extra,
    });
  /** Moves the point at `index` and gives the permit back. */
  async function pointMoved(token: string, permit: PermitBody, index: number, action: string) {
    const point = permit.isolationPoints[index];
    if (!point) throw new Error(`no point ${String(index)}`);
    return (await pointMove(token, permit, point, action).expect(200)).body as PermitBody;
  }

  /** A complete draft on S1: starts in an hour, ends in seven. */
  async function draft(typeId: string, body: object = {}): Promise<PermitBody> {
    return (
      await http(requester)
        .post('/permits', {
          siteId: id.S1,
          permitTypeId: typeId,
          location: 'DÉMO Zone A',
          description: 'DÉMO Soudure sur la ligne 2',
          startsAtLocal: local(1),
          endsAtLocal: local(7),
          responsiblePersonId: qualified,
          workerIds: [qualified],
          ...body,
        })
        .expect(201)
    ).body as PermitBody;
  }
  /** A simple permit, approved; the clock is past its start. */
  async function approvedSimple(typeId = simpleType): Promise<PermitBody> {
    const submitted = await moved(requester, await draft(typeId), 'submit');
    const approved = await moved(approverS1, submitted, 'approve');
    expect(approved.status).toBe('APPROVED');
    await advance(2 * 3600);
    return permitOf(requester, approved.id);
  }
  async function activeSimple(): Promise<PermitBody> {
    return moved(requester, await approvedSimple(), 'activate');
  }

  async function validatedAnalysis(): Promise<string> {
    const analysis = (
      await http(tokenA)
        .post('/task-analyses', { siteId: id.S1, title: 'DÉMO Soudure ligne 2' })
        .expect(201)
    ).body as { id: string; version: number };
    const written = (
      await http(tokenA)
        .patch(`/task-analyses/${analysis.id}`, {
          version: analysis.version,
          content: {
            steps: [
              {
                id: uuidv7(),
                description: 'DÉMO Préparer la zone',
                hazards: [
                  {
                    id: uuidv7(),
                    description: 'DÉMO Projection',
                    initial: { likelihood: 2, severity: 2 },
                    measures: [{ description: 'DÉMO Écran de protection' }],
                    residual: { likelihood: 1, severity: 1 },
                    justification: null,
                  },
                ],
              },
            ],
          },
        })
        .expect(200)
    ).body as { id: string; version: number };
    const submitted = (
      await http(tokenA)
        .post(`/task-analyses/${written.id}/transitions`, {
          action: 'submit',
          version: written.version,
        })
        .expect(200)
    ).body as { id: string; version: number };
    return submitted.id;
  }
  async function validate(analysisId: string): Promise<void> {
    const analysis = (await http(validator).get(`/task-analyses/${analysisId}`).expect(200))
      .body as { version: number };
    await http(validator)
      .post(`/task-analyses/${analysisId}/transitions`, {
        action: 'validate',
        version: analysis.version,
      })
      .expect(200);
  }

  /** An inspection of the permit checklist on S1, completed now. */
  async function completedInspection(): Promise<string> {
    const planned = (
      await http(tokenA)
        .post('/inspections', {
          siteId: id.S1,
          templateId: checklistId,
          inspectorId: adminA.userId,
          plannedDate: today(),
        })
        .expect(201)
    ).body as { id: string; version: number };
    const started = (
      await http(tokenA)
        .post(`/inspections/${planned.id}/transitions`, {
          action: 'start',
          version: planned.version,
        })
        .expect(200)
    ).body as {
      id: string;
      checklist: { definition: { sections: { points: { id: string }[] }[] } };
    };
    const pointId = started.checklist.definition.sections[0]?.points[0]?.id ?? '';
    await http(tokenA)
      .put(`/inspections/${started.id}/answers/${pointId}`, {
        version: null,
        answer: { type: 'CONFORMITY', value: 'COMPLIANT' },
      })
      .expect(200);
    const ready = (await http(tokenA).get(`/inspections/${started.id}`).expect(200)).body as {
      version: number;
    };
    await http(tokenA)
      .post(`/inspections/${started.id}/transitions`, {
        action: 'complete',
        version: ready.version,
      })
      .expect(200);
    return started.id;
  }

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'permit-alpha', { administrator: true });
    const adminB = await seedAccount(owner, 'permit-bravo', { administrator: true });
    clock = new FakeClock();
    app = await createTestApp({}, { clock });
    tokenA = await tokenOf(adminA);
    tokenB = await tokenOf(adminB);
    const company = async (token: string, code: string) =>
      (
        await http(token)
          .post('/companies', { code, name: `Company ${code}` })
          .expect(201)
      ).body.id as string;
    const site = async (token: string, companyId: string, code: string) =>
      (
        await http(token)
          .post('/sites', { companyId, code, name: `Site ${code}`, ...SITE })
          .expect(201)
      ).body.id as string;
    id.C1 = await company(tokenA, 'C1');
    id.S1 = await site(tokenA, id.C1, 'S1');
    id.S2 = await site(tokenA, id.C1, 'S2');
    id.CB = await company(tokenB, 'CB');
    id.SB = await site(tokenB, id.CB, 'SB');

    hotWork = (
      await http(tokenA)
        .post('/qualification-types', {
          code: 'HOT_WORK',
          labels: labels('Travail à chaud'),
          defaultValidityMonths: 12,
        })
        .expect(201)
    ).body.id as string;
    const person = async (siteId: string, name: string) =>
      (
        await http(tokenA)
          .post('/people', {
            siteId,
            employerId: id.C1,
            lastName: `DÉMO ${name}`,
            firstName: 'DÉMO',
          })
          .expect(201)
      ).body.id as string;
    const fit = (personId: string) =>
      http(tokenA)
        .post(`/people/${personId}/fitness`, {
          status: 'FIT',
          assessedOn: '2025-01-01',
          validUntil: '2099-12-31',
        })
        .expect(201);
    qualified = await person(id.S1, 'Soudeur');
    unqualified = await person(id.S1, 'Apprenti');
    personS2 = await person(id.S2, 'Ailleurs');
    await fit(qualified);
    await http(tokenA)
      .post(`/people/${qualified}/qualifications`, { typeId: hotWork, obtainedOn: today() })
      .expect(201);

    // A published tenant matrix for the task analyses; a checklist for the activation.
    const matrix = (await http(tokenA).post('/risk-matrices', { definition: MATRIX }).expect(201))
      .body as { id: string; versions: { id: string }[] };
    await http(tokenA)
      .post(`/risk-matrices/${matrix.id}/versions/${matrix.versions[0]?.id ?? ''}/transitions`, {
        action: 'publish',
        version: 1,
      })
      .expect(200);
    const template = (
      await http(tokenA)
        .post('/checklists', {
          title: labels('Avant activation'),
          definition: {
            sections: [
              {
                id: uuidv7(),
                labels: labels('Vérifications'),
                points: [
                  {
                    id: uuidv7(),
                    labels: labels('Zone balisée'),
                    response: { type: 'CONFORMITY' },
                    required: true,
                    photoRequired: false,
                  },
                ],
              },
            ],
          },
        })
        .expect(201)
    ).body as { id: string; draft: { id: string } };
    await http(tokenA)
      .post(`/checklists/${template.id}/versions/${template.draft.id}/transitions`, {
        action: 'publish',
        version: 1,
      })
      .expect(200);
    checklistId = template.id;

    fullType = await publishedType('HOT_WORK', {
      ...simple(),
      maxDurationHours: 12,
      approvals: {
        steps: [
          { id: uuidv7(), permission: APPROVE, count: 1 },
          { id: uuidv7(), permission: MANAGE, count: 1 },
        ],
        separationOfDuties: true,
      },
      qualificationTypeIds: [hotWork],
      taskAnalysisRequired: true,
      checklistTemplateId: checklistId,
    });
    simpleType = await publishedType('SIMPLE', simple());
    lockoutType = await publishedType('ELECTRICAL', simple({ lockoutRequired: true }));

    const s1 = { type: 'site', id: id.S1 } as const;
    const s2 = { type: 'site', id: id.S2 } as const;
    requester = await accountWith([READ, MANAGE], s1);
    approverS1 = await accountWith([READ, APPROVE], s1);
    managerS1 = await accountWith([READ, MANAGE], s1);
    allS1 = await accountWith([READ, MANAGE, APPROVE], s1);
    readerS1 = await accountWith([READ], s1);
    managerS2 = await accountWith([READ, MANAGE, APPROVE], s2);
    nobody = await accountWith([]);
    lockerS1 = await accountWith([READ, LOCKOUT], s1);
    verifierS1 = await accountWith([READ, LOCKOUT], s1);
    validator = await accountWith(
      [PERMISSIONS.TASK_ANALYSIS_READ, PERMISSIONS.TASK_ANALYSIS_VALIDATE],
      s1,
    );
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  describe('drafts and submission', () => {
    it('offers the sites, the types of the site and its people', async () => {
      const sites = (await http(requester).get('/permits/sites').expect(200)).body as {
        id: string;
      }[];
      expect(sites.map((site) => site.id)).toEqual([id.S1]);
      const options = (await http(requester).get(`/permits/options?siteId=${id.S1}`).expect(200))
        .body as { types: { code: string }[]; people: { id: string }[] };
      expect(options.types.map((type) => type.code)).toEqual(['ELECTRICAL', 'HOT_WORK', 'SIMPLE']);
      expect(options.people.map((item) => item.id).sort()).toEqual([qualified, unqualified].sort());
      await http(requester).get(`/permits/options?siteId=${id.S2}`).expect(404);
    });

    it('a draft lists what it lacks; a complete one is submitted and fixes the version', async () => {
      const empty = (
        await http(requester)
          .post('/permits', { siteId: id.S1, permitTypeId: fullType })
          .expect(201)
      ).body as PermitBody;
      expect(empty).toMatchObject({
        status: 'DRAFT',
        number: expect.stringMatching(/^PTW-\d{4}$/) as unknown,
        canEdit: true,
        availableActions: [],
        type: { code: 'HOT_WORK', versionNumber: 1 },
      });
      expect(empty.blockers.map((blocker) => blocker.kind)).toEqual([
        'location',
        'description',
        'starts_at',
        'ends_at',
        'responsible',
        'no_worker',
        'task_analysis',
      ]);
      const refused = await move(requester, empty, 'submit').expect(409);
      expect(reasonOf(refused.body)).toBe('blockers');

      const permit = await draft(simpleType);
      expect(permit.blockers).toEqual([]);
      expect(permit.availableActions).toEqual(['submit']);
      const submitted = await moved(requester, permit, 'submit');
      expect(submitted).toMatchObject({
        status: 'SUBMITTED',
        canEdit: false,
        type: { versionNumber: 1 },
        steps: [{ number: 1, permission: APPROVE, count: 1, given: 0 }],
      });
      const frozen = await http(requester)
        .patch(`/permits/${submitted.id}`, { version: submitted.version, location: 'DÉMO B' })
        .expect(409);
      expect(reasonOf(frozen.body)).toBe('not_editable');
    });

    it('refuses a permit longer than its type, a person of another site, a period backwards', async () => {
      const long = await draft(simpleType, { endsAtLocal: local(10) });
      expect(long.blockers).toEqual([{ kind: 'too_long', maxHours: 8 }]);
      const elsewhere = await http(requester)
        .post('/permits', { siteId: id.S1, permitTypeId: simpleType, workerIds: [personS2] })
        .expect(409);
      expect(reasonOf(elsewhere.body)).toBe('invalid_reference');
      const backwards = await http(requester)
        .post('/permits', {
          siteId: id.S1,
          permitTypeId: simpleType,
          startsAtLocal: local(3),
          endsAtLocal: local(2),
        })
        .expect(400);
      expect(reasonOf(backwards.body)).toBe('invalid_period');
      const unknownType = await http(requester)
        .post('/permits', { siteId: id.S1, permitTypeId: uuidv7() })
        .expect(409);
      expect(reasonOf(unknownType.body)).toBe('type_unavailable');
    });

    it('a retried creation gives the same permit back; another requester gets id_taken', async () => {
      const clientId = uuidv7();
      const body = { id: clientId, siteId: id.S1, permitTypeId: simpleType };
      const first = (await http(requester).post('/permits', body).expect(201)).body as PermitBody;
      const again = (await http(requester).post('/permits', body).expect(201)).body as PermitBody;
      expect(again.number).toBe(first.number);
      const other = await http(managerS1).post('/permits', body).expect(409);
      expect(reasonOf(other.body)).toBe('id_taken');
    });
  });

  describe('approvals', () => {
    it('steps are approved one at a time, in order, never by the requester nor twice by one person', async () => {
      const analysis = await validatedAnalysis();
      const submitted = await moved(
        requester,
        await draft(fullType, { taskAnalysisId: analysis }),
        'submit',
      );
      // The requester holds the permission of step 2, not of step 1.
      const own = await move(requester, submitted, 'approve').expect(403);
      expect(reasonOf(own.body)).toBe('transition_forbidden');
      // Step 2's approver cannot approve before step 1.
      await move(managerS1, submitted, 'approve').expect(403);
      expect((await permitOf(approverS1, submitted.id)).availableActions).toEqual([
        'approve',
        'reject',
      ]);
      const first = await moved(allS1, submitted, 'approve');
      expect(first).toMatchObject({
        status: 'SUBMITTED',
        steps: [{ given: 1 }, { given: 0 }],
        approvals: [{ stepNumber: 1 }],
      });
      // Separation of duties: the approver of step 1 does not approve step 2.
      const twice = await move(allS1, first, 'approve').expect(403);
      expect(reasonOf(twice.body)).toBe('separation_of_duties');
      const approved = await moved(managerS1, first, 'approve');
      expect(approved.status).toBe('APPROVED');
      const history = (await http(readerS1).get(`/permits/${approved.id}/history`).expect(200))
        .body as { action: string; stepNumber: number | null; toStatus: string | null }[];
      expect(history.map((entry) => [entry.action, entry.stepNumber])).toEqual([
        ['permit.created', null],
        ['permit.submitted', null],
        ['permit.approval_recorded', 1],
        ['permit.approved', 2],
      ]);
    });

    it('under separation of duties the requester never approves; rejection needs a reason', async () => {
      const submitted = await moved(allS1, await draft(simpleType), 'submit');
      // `allS1` holds `permit:approve` but submitted it.
      const own = await move(allS1, submitted, 'approve').expect(403);
      expect(reasonOf(own.body)).toBe('separation_of_duties');
      expect((await move(approverS1, submitted, 'reject').expect(400)).body).toMatchObject({
        details: { reason: 'reason_required' },
      });
      const rejected = await moved(approverS1, submitted, 'reject', {
        reason: 'DÉMO Zone occupée',
      });
      expect(rejected).toMatchObject({ status: 'REJECTED', availableActions: [] });
    });

    it('the database keeps approvals in order, with separation, and never changes them', async () => {
      const submitted = await moved(requester, await draft(simpleType), 'submit');
      const [permit] = await sqlA<{ created_by: string; type_version_id: string }>(
        'SELECT created_by, type_version_id FROM permits WHERE id = $1',
        [submitted.id],
      );
      const [version] = await sqlA<{ definition: PermitTypeDefinition }>(
        'SELECT definition FROM permit_type_versions WHERE id = $1',
        [permit?.type_version_id],
      );
      const stepId = version?.definition.approvals.steps[0]?.id;
      const insert = (approverId: string, step = stepId) =>
        sqlA(
          `INSERT INTO permit_approvals (id, tenant_id, permit_id, step_id, approver_id)
           VALUES ($1, $2, $3, $4, $5)`,
          [uuidv7(), adminA.tenantId, submitted.id, step, approverId],
        );
      expect(await sqlState(() => insert(permit?.created_by ?? ''))).toBe('23514');
      expect(await sqlState(() => insert(adminA.userId, uuidv7()))).toBe('23514');
      await moved(approverS1, submitted, 'approve');
      expect(await sqlState(() => sqlA('UPDATE permit_approvals SET approved_at = now()'))).toBe(
        '23514',
      );
      expect(await sqlState(() => sqlA('DELETE FROM permit_approvals'))).toBe('23514');
      expect(await sqlState(() => sqlA('DELETE FROM permits'))).toBe('23514');
    });
  });

  describe('activation conditions (exit criterion)', () => {
    it('each condition missing refuses the activation with its code; all met, it activates', async () => {
      const analysis = await validatedAnalysis();
      const submitted = await moved(
        requester,
        await draft(fullType, { taskAnalysisId: analysis, workerIds: [unqualified] }),
        'submit',
      );
      let permit = await moved(managerS1, await moved(approverS1, submitted, 'approve'), 'approve');
      expect(permit.status).toBe('APPROVED');
      const refusal = async (expected: string) => {
        const answer = await move(requester, permit, 'activate').expect(409);
        expect(reasonOf(answer.body)).toBe(expected);
        return (answer.body as { details: { unmet: string[] } }).details.unmet;
      };

      // Not started: the planned start is an hour away on the server's clock.
      expect(await refusal('not_started')).toEqual([
        'not_started',
        'workers_eligible',
        'task_analysis_validated',
        'checklist_completed',
      ]);
      await advance(2 * 3600);

      // A performer without the required qualification, and not fit.
      permit = await permitOf(requester, permit.id);
      expect(permit.workers[0]?.check).toEqual({
        personId: unqualified,
        fit: false,
        missingTypeIds: [hotWork],
      });
      await refusal('workers_not_eligible');
      await http(tokenA)
        .post(`/people/${unqualified}/qualifications`, {
          typeId: hotWork,
          obtainedOn: today(),
        })
        .expect(201);
      await refusal('workers_not_eligible');
      await http(tokenA)
        .post(`/people/${unqualified}/fitness`, {
          status: 'FIT_WITH_RESTRICTIONS',
          assessedOn: '2025-01-01',
          validUntil: '2099-12-31',
        })
        .expect(201);

      // The task analysis is submitted, not validated.
      expect(await refusal('task_analysis_not_validated')).toEqual([
        'task_analysis_validated',
        'checklist_completed',
      ]);
      await validate(analysis);

      // No inspection of the checklist, then one completed before the approval.
      await refusal('checklist_not_completed');
      const early = await sqlA<{ id: string }>(
        `SELECT id FROM inspections WHERE status = 'COMPLETED' LIMIT 1`,
      );
      if (early[0]) {
        const old = await move(requester, permit, 'activate', { inspectionId: early[0].id }).expect(
          409,
        );
        expect(reasonOf(old.body)).toBe('checklist_not_completed');
      }
      const inspectionId = await completedInspection();
      permit = await permitOf(requester, permit.id);
      expect(permit.activation?.conditions.every((condition) => condition.met)).toBe(true);
      expect(permit.activation?.inspections.map((item) => item.id)).toContain(inspectionId);

      const active = await moved(requester, permit, 'activate', { inspectionId });
      expect(active).toMatchObject({ status: 'ACTIVE', activation: null });
    });

    it('the database refuses an activation whose conditions do not hold', async () => {
      const analysis = await validatedAnalysis();
      const submitted = await moved(
        requester,
        await draft(fullType, { taskAnalysisId: analysis }),
        'submit',
      );
      const approved = await moved(
        managerS1,
        await moved(approverS1, submitted, 'approve'),
        'approve',
      );
      // Before the start, without validated analysis nor inspection.
      expect(
        await sqlState(() =>
          sqlA(
            `UPDATE permits SET status = 'ACTIVE', activated_at = now(), activated_by = $2
             WHERE id = $1`,
            [approved.id, adminA.userId],
          ),
        ),
      ).toBe('23514');
      expect(
        await sqlState(() =>
          sqlA(`UPDATE permits SET location = 'DÉMO ailleurs' WHERE id = $1`, [approved.id]),
        ),
      ).toBe('23514');
    });
  });

  describe('lockout (lot P3-07)', () => {
    it('lockout (exit criterion): applied but not verified, or verified by who applied it, the permit is not activated; verified by another, it is', async () => {
      // Listed on the draft by the requester; applied and verified only once approved.
      let permit = await addPoint(requester, await draft(lockoutType));
      expect(permit.isolationPoints).toMatchObject([
        { position: 1, equipment: POINT.equipment, status: 'PLANNED', canEdit: true },
      ]);
      permit = await moved(approverS1, await moved(requester, permit, 'submit'), 'approve');
      await advance(2 * 3600);
      permit = await permitOf(requester, permit.id);
      expect(permit.status).toBe('APPROVED');
      expect(permit.activation?.conditions).toContainEqual({
        condition: 'lockout_verified',
        met: false,
      });
      let refused = await move(requester, permit, 'activate').expect(409);
      expect(reasonOf(refused.body)).toBe('lockout_not_verified');

      // Applying needs permit:lockout; the requester only manages.
      const point = permit.isolationPoints[0] as PointBody;
      expect(point.availableActions).toEqual(['cancel']);
      expect(reasonOf((await pointMove(requester, permit, point, 'apply').expect(403)).body)).toBe(
        'transition_forbidden',
      );
      permit = await pointMoved(lockerS1, permit, 0, 'apply');
      expect(permit.isolationPoints[0]).toMatchObject({ status: 'APPLIED' });
      refused = await move(requester, permit, 'activate').expect(409);
      expect(reasonOf(refused.body)).toBe('lockout_not_verified');

      // The person who applied it never verifies it.
      const applied = permit.isolationPoints[0] as PointBody;
      expect(applied.availableActions).toEqual(['remove']);
      const own = await pointMove(lockerS1, permit, applied, 'verify').expect(403);
      expect(reasonOf(own.body)).toBe('separation_of_duties');
      permit = await pointMoved(verifierS1, permit, 0, 'verify');
      expect(permit.isolationPoints[0]).toMatchObject({ status: 'VERIFIED' });
      expect(permit.activation?.conditions.every((condition) => condition.met)).toBe(true);
      permit = await moved(requester, permit, 'activate');
      expect(permit.status).toBe('ACTIVE');

      // Never removed while the permit is active before its end.
      permit = await permitOf(lockerS1, permit.id);
      expect(permit.isolationPoints[0]?.availableActions).toEqual([]);
      const verified = permit.isolationPoints[0] as PointBody;
      refused = await pointMove(lockerS1, permit, verified, 'remove').expect(409);
      expect(reasonOf(refused.body)).toBe('isolation_not_allowed');

      // Completed, the permit is closed only once every point is removed.
      permit = await moved(requester, permit, 'complete');
      permit = await permitOf(approverS1, permit.id);
      expect(permit.availableActions).toEqual([]);
      refused = await move(approverS1, permit, 'close', { reason: 'DÉMO fin' }).expect(409);
      expect(reasonOf(refused.body)).toBe('isolation_not_removed');
      await pointMoved(lockerS1, permit, 0, 'remove');
      permit = await permitOf(approverS1, permit.id);
      expect(permit.availableActions).toEqual(['close']);
      permit = await moved(approverS1, permit, 'close', { reason: 'DÉMO fin' });
      expect(permit.status).toBe('CLOSED');

      const history = (await http(readerS1).get(`/permits/${permit.id}/history`).expect(200))
        .body as { action: string; equipment: string | null; fromStatus: string | null }[];
      const isolation = history.filter((entry) => entry.action.startsWith('permit.isolation_'));
      expect(isolation.map((entry) => entry.action)).toEqual([
        'permit.isolation_added',
        'permit.isolation_applied',
        'permit.isolation_verified',
        'permit.isolation_removed',
      ]);
      expect(isolation.every((entry) => entry.equipment === POINT.equipment)).toBe(true);
    });

    it('a planned point is edited, or cancelled with a reason; a draft permit has no point applied', async () => {
      let permit = await addPoint(requester, await draft(simpleType));
      permit = await addPoint(requester, permit, {
        equipment: 'DÉMO Vanne V3',
        energy: 'HYDRAULIC',
        method: 'DÉMO Chaîne et cadenas',
      });
      const [first, second] = permit.isolationPoints as [PointBody, PointBody];
      expect([first.position, second.position]).toEqual([1, 2]);

      // Applying waits for the approval.
      const early = await pointMove(lockerS1, permit, first, 'apply').expect(409);
      expect(reasonOf(early.body)).toBe('isolation_not_allowed');

      permit = (
        await http(requester)
          .patch(`/permits/${permit.id}/isolation-points/${first.id}`, {
            ...POINT,
            lockNumber: null,
            method: 'DÉMO Cadenas et étiquette',
            version: first.version,
          })
          .expect(200)
      ).body as PermitBody;
      const edited = permit.isolationPoints[0] as PointBody;
      expect(edited).toMatchObject({ version: 2 });
      await http(requester)
        .patch(`/permits/${permit.id}/isolation-points/${first.id}`, {
          ...POINT,
          version: first.version,
        })
        .expect(409);
      // A reader neither adds nor edits.
      await http(readerS1).post(`/permits/${permit.id}/isolation-points`, POINT).expect(403);

      const noReason = await pointMove(requester, permit, second, 'cancel').expect(400);
      expect(reasonOf(noReason.body)).toBe('reason_required');
      permit = (
        await pointMove(requester, permit, second, 'cancel', { reason: 'DÉMO inutile' }).expect(200)
      ).body as PermitBody;
      const cancelled = permit.isolationPoints[1] as PointBody;
      expect(cancelled).toMatchObject({
        status: 'CANCELLED',
        availableActions: [],
        canEdit: false,
      });
      const again = await http(requester)
        .patch(`/permits/${permit.id}/isolation-points/${second.id}`, {
          ...POINT,
          version: cancelled.version,
        })
        .expect(409);
      expect(reasonOf(again.body)).toBe('not_editable');
      await http(requester)
        .patch(`/permits/${permit.id}/isolation-points/${uuidv7()}`, { ...POINT, version: 1 })
        .expect(404);
    });

    it('a point removed during a suspension is replaced, applied and verified again before resuming', async () => {
      let permit = await addPoint(requester, await approvedSimple(lockoutType));
      permit = await pointMoved(lockerS1, permit, 0, 'apply');
      permit = await pointMoved(verifierS1, permit, 0, 'verify');
      permit = await moved(requester, permit, 'activate');
      permit = await moved(requester, permit, 'suspend', { reason: 'DÉMO essai' });
      permit = await pointMoved(lockerS1, permit, 0, 'remove');
      expect(permit.isolationPoints[0]).toMatchObject({ status: 'REMOVED' });
      const refused = await move(requester, permit, 'resume').expect(409);
      expect(reasonOf(refused.body)).toBe('lockout_not_verified');

      permit = await addPoint(requester, permit);
      permit = await pointMoved(verifierS1, permit, 1, 'apply');
      permit = await pointMoved(lockerS1, permit, 1, 'verify');
      permit = await moved(requester, permit, 'resume');
      expect(permit.status).toBe('ACTIVE');
    });

    it('the database repeats each lockout rule', async () => {
      const draftPermit = await addPoint(requester, await draft(simpleType));
      const planned = draftPermit.isolationPoints[0] as PointBody;
      // Never deleted; never applied on a draft.
      expect(
        await sqlState(() =>
          sqlA(`DELETE FROM permit_isolation_points WHERE id = $1`, [planned.id]),
        ),
      ).toBe('23514');
      expect(
        await sqlState(() =>
          sqlA(
            `UPDATE permit_isolation_points
             SET status = 'APPLIED', applied_at = now(), applied_by = $2, version = version + 1
             WHERE id = $1`,
            [planned.id, adminA.userId],
          ),
        ),
      ).toBe('23514');

      let permit = await addPoint(requester, await approvedSimple(lockoutType));
      permit = await pointMoved(lockerS1, permit, 0, 'apply');
      const applied = permit.isolationPoints[0] as PointBody;
      // Verified by who applied it.
      expect(
        await sqlState(() =>
          sqlA(
            `UPDATE permit_isolation_points
             SET status = 'VERIFIED', verified_at = applied_at, verified_by = applied_by,
                 version = version + 1
             WHERE id = $1`,
            [applied.id],
          ),
        ),
      ).toBe('23514');
      // Activated with a point applied, not verified.
      expect(
        await sqlState(() =>
          sqlA(
            `UPDATE permits SET status = 'ACTIVE', activated_at = $2, activated_by = $3
             WHERE id = $1`,
            [permit.id, clock.now(), adminA.userId],
          ),
        ),
      ).toBe('23514');

      permit = await pointMoved(verifierS1, permit, 0, 'verify');
      permit = await moved(requester, permit, 'activate');
      // Removed while active before the end.
      expect(
        await sqlState(() =>
          sqlA(
            `UPDATE permit_isolation_points
             SET status = 'REMOVED', removed_at = $2, removed_by = $3, version = version + 1
             WHERE id = $1`,
            [applied.id, clock.now(), adminA.userId],
          ),
        ),
      ).toBe('23514');
      permit = await moved(requester, permit, 'complete');
      // Closed with a point still verified.
      expect(
        await sqlState(() =>
          sqlA(
            `UPDATE permits SET status = 'CLOSED', closed_at = $2, closed_by = $3 WHERE id = $1`,
            [permit.id, clock.now(), adminA.userId],
          ),
        ),
      ).toBe('23514');
    });
  });

  describe('active permits', () => {
    it('suspension and extension need a reason; resumption checks again; extensions stay within the type', async () => {
      const active = await activeSimple();
      expect(active.availableActions.sort()).toEqual(['complete', 'extend', 'suspend']);
      expect((await move(requester, active, 'suspend').expect(400)).body).toMatchObject({
        details: { reason: 'reason_required' },
      });
      const suspended = await moved(requester, active, 'suspend', { reason: 'DÉMO Alarme gaz' });
      expect(suspended.activation?.conditions.every((condition) => condition.met)).toBe(true);
      const resumed = await moved(requester, suspended, 'resume');
      expect(resumed.status).toBe('ACTIVE');

      const end = new Date(resumed.endsAt ?? '').getTime();
      const tooLong = await move(requester, resumed, 'extend', {
        reason: 'DÉMO Retard',
        endsAtLocal: utcToZonedLocal(new Date(end + 5 * HOUR), ZONE),
      }).expect(409);
      expect(reasonOf(tooLong.body)).toBe('extension_refused');
      const extended = await moved(requester, resumed, 'extend', {
        reason: 'DÉMO Retard',
        endsAtLocal: utcToZonedLocal(new Date(end + 2 * HOUR), ZONE),
      });
      expect(extended).toMatchObject({ status: 'ACTIVE', extensionCount: 1 });
      expect(new Date(extended.endsAt ?? '').getTime()).toBe(end + 2 * HOUR);
      expect(extended.availableActions).not.toContain('extend');
      const again = await move(requester, extended, 'extend', {
        reason: 'DÉMO Encore',
        endsAtLocal: utcToZonedLocal(new Date(end + 3 * HOUR), ZONE),
      }).expect(409);
      expect(reasonOf(again.body)).toBe('extension_refused');

      const completed = await moved(requester, extended, 'complete');
      await move(requester, completed, 'close', { reason: 'DÉMO' }).expect(403);
      const closed = await moved(approverS1, completed, 'close', {
        reason: 'DÉMO Zone remise en état',
      });
      expect(closed).toMatchObject({ status: 'CLOSED', availableActions: [] });
    });

    it('an expired permit is never active again: it is only closed, with a reason', async () => {
      const active = await activeSimple();
      await advance(6 * 3600);
      const expired = await permitOf(requester, active.id);
      expect(expired).toMatchObject({ status: 'EXPIRED', availableActions: [] });
      expect((await permitOf(approverS1, active.id)).availableActions).toEqual(['close']);
      for (const action of ['suspend', 'extend', 'complete', 'activate', 'resume']) {
        const refused = await move(requester, expired, action, {
          reason: 'DÉMO',
          ...(action === 'extend' ? { endsAtLocal: local(2) } : {}),
        }).expect(409);
        expect(reasonOf(refused.body)).toBe('transition_not_allowed');
      }
      const listed = (await http(readerS1).get('/permits?status=EXPIRED').expect(200)).body as {
        items: { id: string }[];
      };
      expect(listed.items.map((item) => item.id)).toContain(active.id);
      const activeList = (await http(readerS1).get('/permits?status=ACTIVE').expect(200)).body as {
        items: { id: string }[];
      };
      expect(activeList.items.map((item) => item.id)).not.toContain(active.id);
      // The database refuses an extension after the end, whatever the client says.
      expect(
        await sqlState(() =>
          sqlA(
            `UPDATE permits SET ends_at = ends_at + interval '1 hour',
               extension_count = extension_count + 1, extended_at = ends_at
             WHERE id = $1`,
            [active.id],
          ),
        ),
      ).toBe('23514');
      const closed = await moved(approverS1, expired, 'close', { reason: 'DÉMO Expiré' });
      expect(closed.status).toBe('CLOSED');
      const history = (await http(readerS1).get(`/permits/${active.id}/history`).expect(200))
        .body as { action: string; fromStatus: string | null }[];
      expect(history.at(-1)).toMatchObject({ action: 'permit.closed', fromStatus: 'EXPIRED' });
    });
  });

  describe('printed permit', () => {
    it('prints the permit in the language asked, audited; outside the scope it does not exist', async () => {
      let permit = await addPoint(requester, await approvedSimple());
      permit = await pointMoved(lockerS1, permit, 0, 'apply');
      const res = await server()
        .get(`${BASE}/${permit.id}/pdf?locale=fr`)
        .set({ Authorization: `Bearer ${current(readerS1)}` })
        .buffer(true)
        .parse((response, done) => {
          const chunks: Buffer[] = [];
          response.on('data', (chunk: Buffer) => chunks.push(chunk));
          response.on('end', () => done(null, Buffer.concat(chunks)));
        })
        .expect(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['content-disposition']).toBe(
        `attachment; filename="permis-${permit.number}.pdf"`,
      );
      const { text } = await pdfText(res.body as Buffer);
      expect(text).toContain('Permis de travail');
      expect(text).toContain(permit.number);
      expect(text).toContain('Statut : Approuvé');
      // The lockout: each point, its energy, its means, its status and who applied it.
      expect(text).toContain('Consignation');
      expect(text).toContain('DÉMO Disjoncteur Q12 — électrique — DÉMO Cadenas sur la poignée');
      expect(text).toContain('cadenas C-07 ; Posé ; posé par permit-');
      expect(text).toContain('Consignation posée');
      expect(text).not.toMatch(/certifi|garanti|conformité/i);
      const history = (await http(readerS1).get(`/permits/${permit.id}/history`).expect(200))
        .body as { action: string }[];
      expect(history.at(-1)?.action).toBe('permit.pdf_generated');
      await http(managerS2).get(`/permits/${permit.id}/pdf`).expect(404);
    });
  });

  describe('contractors (lot P3-12)', () => {
    it('a performer of a contractor not cleared blocks the activation when the type demands it; the database repeats it', async () => {
      const contractedType = await publishedType(
        'CONTRACTED',
        simple({ contractorsClearedRequired: true }),
      );
      let contractor = (
        await http(tokenA)
          .post('/contractors', { name: 'DÉMO Prestataire Levage', activity: 'DÉMO Levage' })
          .expect(201)
      ).body as { id: string; version: number; status: string };
      expect(contractor.status).toBe('PENDING');
      const worker = (
        await http(tokenA)
          .post('/people', {
            siteId: id.S1,
            employerId: id.C1,
            contractorId: contractor.id,
            lastName: 'DÉMO Prestataire',
            firstName: 'DÉMO',
          })
          .expect(201)
      ).body.id as string;
      await http(tokenA)
        .post(`/people/${worker}/fitness`, {
          status: 'FIT',
          assessedOn: '2025-01-01',
          validUntil: '2099-12-31',
        })
        .expect(201);

      // Another type demands nothing of the contractors: the same performer is accepted.
      const plain = await draft(simpleType, { workerIds: [worker] });
      let permit = await moved(
        approverS1,
        await moved(
          requester,
          await draft(contractedType, { workerIds: [qualified, worker] }),
          'submit',
        ),
        'approve',
      );
      const other = await moved(approverS1, await moved(requester, plain, 'submit'), 'approve');
      await advance(2 * 3600);
      permit = await permitOf(requester, permit.id);
      expect(permit.activation?.conditions).toContainEqual({
        condition: 'contractors_cleared',
        met: false,
      });
      const refused = await move(requester, permit, 'activate').expect(409);
      expect(reasonOf(refused.body)).toBe('contractor_not_cleared');
      expect((refused.body as { details: { unmet: string[] } }).details.unmet).toEqual([
        'contractors_cleared',
      ]);
      expect(
        (await permitOf(requester, other.id)).activation?.conditions.map((c) => c.condition),
      ).not.toContain('contractors_cleared');
      expect(
        await sqlState(() =>
          sqlA(
            `UPDATE permits SET status = 'ACTIVE', activated_at = $2, activated_by = $3
             WHERE id = $1`,
            [permit.id, clock.now(), adminA.userId],
          ),
        ),
      ).toBe('23514');

      // Qualified (no document is asked of it): the performer is cleared.
      contractor = (
        await http(tokenA)
          .post(`/contractors/${contractor.id}/transitions`, {
            action: 'qualify',
            version: contractor.version,
          })
          .expect(200)
      ).body as { id: string; version: number; status: string };
      expect(contractor.status).toBe('QUALIFIED');
      permit = await permitOf(requester, permit.id);
      expect(permit.activation?.conditions).toContainEqual({
        condition: 'contractors_cleared',
        met: true,
      });
      permit = await moved(requester, permit, 'activate');
      expect(permit.status).toBe('ACTIVE');
    });
  });

  describe('simultaneous operations (lot P3-08)', () => {
    /** A site of its own: its zones do not reach the drafts of the other tests. */
    let S3: string;
    let worker: string;
    let requesterS3: string;
    let approverS3: string;
    let deciderS3: string;
    let zonesS3: string;
    let zonesS1: string;
    let z1: { id: string; version: number };
    let z2: { id: string; version: number };

    interface ZoneBody {
      id: string;
      code: string;
      name: string;
      site: { id: string };
      version: number;
      archivedAt: string | null;
    }
    interface SimopsBody extends PermitBody {
      zone: { id: string; code: string } | null;
      overlaps: {
        permit: { id: string; number: string };
        decision: { decision: string; reason: string; decidedBy: { id: string } } | null;
      }[];
      canDecideSimops: boolean;
    }
    const zoneList = async (token: string, query = '') =>
      (await http(token).get(`/permit-zones${query}`).expect(200)).body as ZoneBody[];
    const simopsOf = async (token: string, permitId: string) =>
      (await http(token).get(`/permits/${permitId}`).expect(200)).body as SimopsBody;
    /** A complete draft on S3 in a zone, starting in an hour for six hours. */
    const draftS3 = async (zoneId: string | null, body: object = {}) =>
      (
        await http(requesterS3)
          .post('/permits', {
            siteId: S3,
            permitTypeId: simpleType,
            location: 'DÉMO Unité de pompage',
            description: 'DÉMO Remplacement de vanne',
            startsAtLocal: local(1),
            endsAtLocal: local(7),
            responsiblePersonId: worker,
            workerIds: [worker],
            zoneId,
            ...body,
          })
          .expect(201)
      ).body as SimopsBody;
    const approve = async (permit: PermitBody) =>
      moved(approverS3, await moved(requesterS3, permit, 'submit'), 'approve');
    const decide = (token: string, permit: PermitBody, otherPermitId: string, decision: string) =>
      http(token).post(`/permits/${permit.id}/simops-decisions`, {
        otherPermitId,
        decision,
        reason: `DÉMO ${decision === 'ACCEPTED' ? 'Balisage séparé' : 'Même tuyauterie'}`,
      });

    beforeAll(async () => {
      S3 = (
        await http(tokenA)
          .post('/sites', { companyId: id.C1, code: 'S3', name: 'Site S3', ...SITE })
          .expect(201)
      ).body.id as string;
      worker = (
        await http(tokenA)
          .post('/people', {
            siteId: S3,
            employerId: id.C1,
            lastName: 'DÉMO Mécanicien',
            firstName: 'DÉMO',
          })
          .expect(201)
      ).body.id as string;
      await http(tokenA)
        .post(`/people/${worker}/fitness`, {
          status: 'FIT',
          assessedOn: '2025-01-01',
          validUntil: '2099-12-31',
        })
        .expect(201);
      const s3 = { type: 'site', id: S3 } as const;
      requesterS3 = await accountWith([READ, MANAGE], s3);
      approverS3 = await accountWith([READ, APPROVE], s3);
      deciderS3 = await accountWith([READ, SIMOPS], s3);
      zonesS3 = await accountWith([ZONE_MANAGE], s3);
      zonesS1 = await accountWith([ZONE_MANAGE], { type: 'site', id: id.S1 });
    });

    it('zones of a site: a code unique on the site that never changes, renamed, archived and restored', async () => {
      const created = (
        await http(zonesS3)
          .post('/permit-zones', { siteId: S3, code: 'unit_a', name: 'DÉMO Unité A' })
          .expect(201)
      ).body as ZoneBody;
      expect(created).toMatchObject({ code: 'UNIT_A', name: 'DÉMO Unité A', site: { id: S3 } });
      z1 = created;
      z2 = (
        await http(zonesS3)
          .post('/permit-zones', { siteId: S3, code: 'UNIT_B', name: 'DÉMO Unité B' })
          .expect(201)
      ).body as ZoneBody;
      const taken = await http(zonesS3)
        .post('/permit-zones', { siteId: S3, code: 'UNIT_A', name: 'DÉMO Doublon' })
        .expect(409);
      expect(reasonOf(taken.body)).toBe('zone_code_taken');
      // Another tenant has its own codes.
      await http(tokenB)
        .post('/permit-zones', { siteId: id.SB, code: 'UNIT_A', name: 'DEMO B' })
        .expect(201);

      const renamed = (
        await http(zonesS3)
          .patch(`/permit-zones/${z1.id}`, { version: z1.version, name: 'DÉMO Unité A (nord)' })
          .expect(200)
      ).body as ZoneBody;
      expect(renamed).toMatchObject({ code: 'UNIT_A', name: 'DÉMO Unité A (nord)', version: 2 });
      await http(zonesS3)
        .patch(`/permit-zones/${z1.id}`, { version: 1, name: 'DÉMO Ancienne' })
        .expect(409);
      await http(zonesS3)
        .patch(`/permit-zones/${z1.id}`, { version: 2, name: 'x', code: 'OTHER' })
        .expect(400);
      z1 = renamed;

      const extra = (
        await http(zonesS3)
          .post('/permit-zones', { siteId: S3, code: 'YARD', name: 'DÉMO Parc' })
          .expect(201)
      ).body as ZoneBody;
      const archived = (await http(zonesS3).post(`/permit-zones/${extra.id}/archive`).expect(200))
        .body as ZoneBody;
      expect(archived.archivedAt).not.toBeNull();
      const notChanged = await http(zonesS3)
        .patch(`/permit-zones/${extra.id}`, { version: archived.version, name: 'DÉMO Non' })
        .expect(409);
      expect(reasonOf(notChanged.body)).toBe('archived');
      expect((await zoneList(zonesS3)).map((zone) => zone.code)).toEqual(['UNIT_A', 'UNIT_B']);
      expect((await zoneList(zonesS3, '?status=archived')).map((zone) => zone.code)).toEqual([
        'YARD',
      ]);
      const options = (await http(requesterS3).get(`/permits/options?siteId=${S3}`).expect(200))
        .body as { zones: { code: string }[] };
      expect(options.zones.map((zone) => zone.code)).toEqual(['UNIT_A', 'UNIT_B']);
      await http(zonesS3).post(`/permit-zones/${extra.id}/restore`).expect(200);
      expect((await zoneList(zonesS3)).map((zone) => zone.code)).toEqual([
        'UNIT_A',
        'UNIT_B',
        'YARD',
      ]);
      await http(zonesS3).post(`/permit-zones/${extra.id}/archive`).expect(200);

      const history = await sqlA<{ action: string }>(
        `SELECT action FROM audit_events WHERE resource_id = $1 ORDER BY occurred_at, id`,
        [extra.id],
      );
      expect(history.map((event) => event.action)).toEqual([
        'permit_zone.created',
        'permit_zone.archived',
        'permit_zone.restored',
        'permit_zone.archived',
      ]);
      // The database: the code never changes, a zone is never deleted.
      for (const sql of [
        `UPDATE permit_zones SET code = 'OTHER' WHERE id = $1`,
        `DELETE FROM permit_zones WHERE id = $1`,
      ]) {
        expect(await sqlState(() => sqlA(sql, [z1.id]))).toBe('23514');
      }
    });

    it('a draft of a site with zones is submitted in one of its active zones', async () => {
      const without = await draftS3(null);
      expect(without.blockers).toEqual([{ kind: 'zone' }]);
      const refused = await move(requesterS3, without, 'submit').expect(409);
      expect((refused.body as { details: { blockers: string[] } }).details.blockers).toEqual([
        'zone',
      ]);
      // A zone archived, or of another site, is refused.
      const [yard] = await zoneList(zonesS3, '?status=archived');
      for (const zoneId of [yard?.id, uuidv7()]) {
        const answer = await http(requesterS3)
          .patch(`/permits/${without.id}`, { version: without.version, zoneId })
          .expect(409);
        expect(reasonOf(answer.body)).toBe('invalid_reference');
      }
      // The database refuses the submission without a zone, and a zone of another site.
      expect(
        await sqlState(() =>
          sqlA(
            `UPDATE permits SET status = 'SUBMITTED', submitted_at = now(), submitted_by = $2,
               type_version_id = (SELECT id FROM permit_type_versions WHERE type_id = type_id
                 AND status = 'PUBLISHED' AND type_id = $3 LIMIT 1)
             WHERE id = $1`,
            [without.id, adminA.userId, simpleType],
          ),
        ),
      ).toBe('23514');
      expect(
        await sqlState(() =>
          sqlA(`UPDATE permits SET zone_id = $2 WHERE id = $1`, [without.id, yard?.id]),
        ),
      ).toBe('23514');

      const placed = (
        await http(requesterS3)
          .patch(`/permits/${without.id}`, { version: without.version, zoneId: z1.id })
          .expect(200)
      ).body as SimopsBody;
      expect(placed).toMatchObject({ zone: { id: z1.id, code: 'UNIT_A' }, blockers: [] });
      const submitted = await moved(requesterS3, placed, 'submit');
      // Once submitted, the zone stays.
      expect(
        await sqlState(() =>
          sqlA(`UPDATE permits SET zone_id = $2 WHERE id = $1`, [submitted.id, z2.id]),
        ),
      ).toBe('23514');
      await moved(approverS3, submitted, 'reject', { reason: 'DÉMO Hors test' });
    });

    it('coactivity (exit criterion): an overlap not accepted blocks the activation; the acceptance is audited with its reason', async () => {
      const first = await draftS3(z1.id);
      const second = await draftS3(z1.id, { startsAtLocal: local(3), endsAtLocal: local(8) });
      const elsewhere = await draftS3(z2.id);
      // Drafts do not count as concurrent operations, but already see the others planned.
      expect((await simopsOf(requesterS3, first.id)).overlaps).toEqual([]);
      let a = await approve(first);
      let b = await approve(second);
      const c = await approve(elsewhere);
      await advance(2 * 3600);

      a = await simopsOf(requesterS3, a.id);
      const view = a as SimopsBody;
      expect(view.overlaps).toEqual([
        { permit: expect.objectContaining({ id: b.id, number: b.number }), decision: null },
      ]);
      expect(view.canDecideSimops).toBe(false);
      expect((await simopsOf(deciderS3, a.id)).canDecideSimops).toBe(true);
      expect(a.activation?.conditions).toContainEqual({
        condition: 'simops_accepted',
        met: false,
      });
      const blocked = await move(requesterS3, a, 'activate').expect(409);
      expect(reasonOf(blocked.body)).toBe('simops_not_accepted');
      expect((blocked.body as { details: { unmet: string[] } }).details.unmet).toEqual([
        'simops_accepted',
      ]);

      // Only a holder of permit:simops decides, always with a reason, about an overlap.
      await decide(requesterS3, a, b.id, 'ACCEPTED').expect(403);
      await http(deciderS3)
        .post(`/permits/${a.id}/simops-decisions`, { otherPermitId: b.id, decision: 'ACCEPTED' })
        .expect(400);
      const unrelated = await decide(deciderS3, a, c.id, 'ACCEPTED').expect(409);
      expect(reasonOf(unrelated.body)).toBe('not_overlapping');

      // Refused: still blocked.
      await decide(deciderS3, a, b.id, 'REFUSED').expect(200);
      a = await permitOf(requesterS3, a.id);
      expect(reasonOf((await move(requesterS3, a, 'activate').expect(409)).body)).toBe(
        'simops_not_accepted',
      );

      // Accepted, from the other permit: the decision holds for the pair.
      const accepted = (await decide(deciderS3, b, a.id, 'ACCEPTED').expect(200))
        .body as SimopsBody;
      expect(accepted.overlaps[0]?.decision).toMatchObject({
        decision: 'ACCEPTED',
        reason: 'DÉMO Balisage séparé',
      });
      a = await permitOf(requesterS3, a.id);
      expect(a.activation?.conditions).toContainEqual({ condition: 'simops_accepted', met: true });
      a = await moved(requesterS3, a, 'activate');
      expect(a.status).toBe('ACTIVE');
      // The second one starts later.
      await advance(2 * 3600);
      b = await moved(requesterS3, await permitOf(requesterS3, b.id), 'activate');
      expect(b.status).toBe('ACTIVE');
      // Another zone: no overlap, no decision needed.
      expect((await moved(requesterS3, c, 'activate')).status).toBe('ACTIVE');

      for (const [permit, other] of [
        [a, b],
        [b, a],
      ] as const) {
        const history = (await http(requesterS3).get(`/permits/${permit.id}/history`).expect(200))
          .body as { action: string; reason: string | null; otherNumber: string | null }[];
        expect(history.filter((entry) => entry.action.startsWith('permit.simops_'))).toEqual([
          expect.objectContaining({
            action: 'permit.simops_refused',
            reason: 'DÉMO Même tuyauterie',
            otherNumber: other.number,
          }),
          expect.objectContaining({
            action: 'permit.simops_accepted',
            reason: 'DÉMO Balisage séparé',
            otherNumber: other.number,
          }),
        ]);
      }
      // The printed permit names its zone and the decision about each overlap.
      const pdf = await server()
        .get(`${BASE}/${a.id}/pdf?locale=fr`)
        .set({ Authorization: `Bearer ${current(requesterS3)}` })
        .buffer(true)
        .parse((response, done) => {
          const chunks: Buffer[] = [];
          response.on('data', (chunk: Buffer) => chunks.push(chunk));
          response.on('end', () => done(null, Buffer.concat(chunks)));
        })
        .expect(200);
      const { text } = await pdfText(pdf.body as Buffer);
      expect(text).toContain('UNIT_A — DÉMO Unité A (nord)');
      expect(text).toContain('Coactivité');
      expect(text).toContain(b.number);
      expect(text).toContain('; Actif ; acceptée par');
      expect(text).toContain(': DÉMO Balisage séparé');
      expect(text).toContain('Coactivité refusée');
    });

    it('the database repeats each coactivity rule', async () => {
      const z3 = (
        await http(zonesS3)
          .post('/permit-zones', { siteId: S3, code: 'UNIT_C', name: 'DÉMO Unité C' })
          .expect(201)
      ).body as ZoneBody;
      const first = await draftS3(z3.id, { startsAtLocal: local(1), endsAtLocal: local(4) });
      const second = await draftS3(z3.id, { startsAtLocal: local(1), endsAtLocal: local(5) });
      const a = await approve(first);
      const b = await approve(second);
      await advance(2 * 3600);
      // The activation of a permit whose overlap is not accepted, written directly.
      const activate = `UPDATE permits SET status = 'ACTIVE', activated_at = $2, activated_by = $3
        WHERE id = $1`;
      const at = clock.now();
      expect(await sqlState(() => sqlA(activate, [a.id, at, adminA.userId]))).toBe('23514');
      // A refusal, then a decision changed or deleted, a pair out of order, another zone.
      await decide(deciderS3, a, b.id, 'REFUSED').expect(200);
      expect(await sqlState(() => sqlA(activate, [a.id, at, adminA.userId]))).toBe('23514');
      const pair = [a.id, b.id].sort();
      for (const sql of [
        `UPDATE permit_simops_decisions SET decision = 'ACCEPTED' WHERE first_permit_id = $1`,
        `DELETE FROM permit_simops_decisions WHERE first_permit_id = $1`,
      ]) {
        expect(await sqlState(() => sqlA(sql, [pair[0]]))).toBe('23514');
      }
      const insert = `INSERT INTO permit_simops_decisions
        (id, tenant_id, first_permit_id, second_permit_id, decision, reason, decided_by, decided_at)
        VALUES ($1, $2, $3, $4, 'ACCEPTED', $5, $6, now())`;
      const others = await sqlA<{ id: string }>(
        `SELECT id FROM permits WHERE zone_id = $1 AND id <> ALL($2::uuid[]) LIMIT 1`,
        [z1.id, pair],
      );
      for (const [one, two, reason] of [
        [pair[1], pair[0], 'DÉMO'],
        [pair[0], pair[1], '  '],
        ...[[pair[0], others[0]?.id ?? '']].map(([x, y]) => {
          const sorted = [x ?? '', y ?? ''].sort();
          return [sorted[0], sorted[1], 'DÉMO'];
        }),
      ]) {
        expect(
          await sqlState(() =>
            sqlA(insert, [uuidv7(), adminA.tenantId, one, two, reason, adminA.userId]),
          ),
        ).toBe('23514');
      }
      // Accepted: the same activation is now admitted.
      await decide(deciderS3, b, a.id, 'ACCEPTED').expect(200);
      await sqlA(activate, [a.id, at, adminA.userId]);
      expect((await permitOf(requesterS3, a.id)).status).toBe('ACTIVE');
    });

    it('CC-2: zone routes need permit-zone:manage, decisions permit:simops', async () => {
      const routes: EndpointCase[] = [
        { method: 'get', url: '/api/v1/permit-zones' },
        { method: 'get', url: '/api/v1/permit-zones/sites' },
        {
          method: 'post',
          url: '/api/v1/permit-zones',
          body: { siteId: S3, code: 'NEW_ZONE', name: 'DÉMO' },
        },
        { method: 'patch', url: `/api/v1/permit-zones/${z1.id}`, body: { version: 2, name: 'X' } },
        { method: 'post', url: `/api/v1/permit-zones/${z1.id}/archive` },
        { method: 'post', url: `/api/v1/permit-zones/${z1.id}/restore` },
      ];
      for (const route of routes) {
        await expectPermissionRequired(app, route, current(requesterS3));
      }
      const permit = await draftS3(z1.id);
      await expectPermissionRequired(
        app,
        {
          method: 'post',
          url: `${BASE}/${permit.id}/simops-decisions`,
          body: { otherPermitId: uuidv7(), decision: 'ACCEPTED', reason: 'DÉMO' },
        },
        current(requesterS3),
      );
      // permit:simops does not give the reading: without permit:read the permit is unknown.
      const simopsOnly = await accountWith([SIMOPS], { type: 'site', id: S3 });
      await http(simopsOnly).get(`/permits/${permit.id}`).expect(403);
      await decide(simopsOnly, permit, uuidv7(), 'ACCEPTED').expect(404);
    });

    it('CC-1: a user of another tenant gets the answer of an unknown zone or permit', async () => {
      const permit = await draftS3(z1.id);
      const routes: EndpointCase[] = [
        { method: 'patch', url: `/api/v1/permit-zones/${z1.id}`, body: { version: 2, name: 'X' } },
        { method: 'post', url: `/api/v1/permit-zones/${z1.id}/archive` },
        { method: 'post', url: `/api/v1/permit-zones/${z1.id}/restore` },
        {
          method: 'post',
          url: `${BASE}/${permit.id}/simops-decisions`,
          body: { otherPermitId: uuidv7(), decision: 'ACCEPTED', reason: 'DÉMO' },
        },
      ];
      const ids = [z1.id, permit.id];
      for (const route of routes) {
        const target = ids.find((item) => route.url.includes(item)) ?? '';
        await expectInvisibleAcrossTenants(
          app,
          route,
          route.url.replace(target, uuidv7()),
          current(tokenB),
        );
      }
      const listed = JSON.stringify(await zoneList(tokenB, '?status=all'));
      expect(listed).not.toContain(z1.id);
      await http(tokenB)
        .post('/permit-zones', { siteId: S3, code: 'INTRUDER', name: 'DEMO' })
        .expect(404);
    });

    it('scope: a manager of the zones of S1 neither sees nor changes those of S3', async () => {
      for (const route of [
        {
          method: 'patch' as const,
          url: `/api/v1/permit-zones/${z1.id}`,
          body: { version: 2, name: 'X' },
        },
        { method: 'post' as const, url: `/api/v1/permit-zones/${z1.id}/archive` },
        { method: 'post' as const, url: `/api/v1/permit-zones/${z1.id}/restore` },
      ]) {
        await expectInvisibleOutsideScope(
          app,
          route,
          route.url.replace(z1.id, uuidv7()),
          current(zonesS1),
        );
      }
      expect(await zoneList(zonesS1, '?status=all')).toEqual([]);
      expect(
        ((await http(zonesS1).get('/permit-zones/sites').expect(200)).body as { id: string }[]).map(
          (site) => site.id,
        ),
      ).toEqual([id.S1]);
      await http(zonesS1)
        .post('/permit-zones', { siteId: S3, code: 'INTRUDER', name: 'DÉMO' })
        .expect(404);
      // A decider of S3 is unknown on S1.
      const permitS1 = await draft(simpleType);
      await decide(deciderS3, permitS1, uuidv7(), 'ACCEPTED').expect(404);
    });
  });

  describe('isolation and permissions', () => {
    let onS1: PermitBody;
    let onS2: PermitBody;

    beforeAll(async () => {
      onS1 = await addPoint(requester, await draft(simpleType));
      const typeS2 = simpleType;
      onS2 = await addPoint(
        managerS2,
        (
          await http(managerS2)
            .post('/permits', { siteId: id.S2, permitTypeId: typeS2 })
            .expect(201)
        ).body as PermitBody,
      );
    });

    const routes = (permit: PermitBody): EndpointCase[] => [
      { method: 'get', url: `${BASE}/${permit.id}` },
      { method: 'get', url: `${BASE}/${permit.id}/history` },
      { method: 'get', url: `${BASE}/${permit.id}/pdf` },
      {
        method: 'patch',
        url: `${BASE}/${permit.id}`,
        body: { version: permit.version, location: 'DÉMO X' },
      },
      {
        method: 'post',
        url: `${BASE}/${permit.id}/transitions`,
        body: { action: 'submit', version: permit.version },
      },
      { method: 'post', url: `${BASE}/${permit.id}/isolation-points`, body: POINT },
      {
        method: 'patch',
        url: `${BASE}/${permit.id}/isolation-points/${pointOf(permit).id}`,
        body: { ...POINT, version: pointOf(permit).version },
      },
      {
        method: 'post',
        url: `${BASE}/${permit.id}/isolation-points/${pointOf(permit).id}/transitions`,
        body: { action: 'cancel', version: pointOf(permit).version, reason: 'DÉMO' },
      },
    ];
    const pointOf = (permit: PermitBody) => permit.isolationPoints[0] as PointBody;

    it('CC-2: permit routes need permit:read or permit:manage', async () => {
      const create = {
        method: 'post' as const,
        url: BASE,
        body: { siteId: id.S1, permitTypeId: simpleType },
      };
      const all: EndpointCase[] = [
        { method: 'get', url: BASE },
        { method: 'get', url: `${BASE}/sites` },
        { method: 'get', url: `${BASE}/options?siteId=${id.S1}` },
        create,
        ...routes(onS1),
      ];
      for (const route of all) await expectPermissionRequired(app, route, current(nobody));
      for (const route of [
        { method: 'get' as const, url: `${BASE}/sites` },
        { method: 'get' as const, url: `${BASE}/options?siteId=${id.S1}` },
        create,
        ...routes(onS1).filter(
          (route) => route.method === 'patch' || route.url.endsWith('/isolation-points'),
        ),
      ]) {
        await expectPermissionRequired(app, route, current(readerS1));
      }
      // A reader reaches the transitions route, but no action is his.
      const refused = await move(readerS1, onS1, 'submit').expect(403);
      expect(reasonOf(refused.body)).toBe('transition_forbidden');
      // Likewise for the isolation points: cancelling manages, applying needs permit:lockout.
      for (const action of ['cancel', 'apply']) {
        const answer = await pointMove(readerS1, onS1, pointOf(onS1), action, {
          reason: 'DÉMO',
        }).expect(403);
        expect(reasonOf(answer.body)).toBe('transition_forbidden');
      }
    });

    it('CC-1: a user of another tenant gets the answer of an unknown permit', async () => {
      for (const route of routes(onS1)) {
        await expectInvisibleAcrossTenants(
          app,
          route,
          route.url.replace(onS1.id, uuidv7()),
          current(tokenB),
        );
      }
      await expectListExcludes(app, BASE, current(tokenB), [onS1.id, onS2.id]);
      await http(tokenB).post('/permits', { siteId: id.S1, permitTypeId: simpleType }).expect(404);
      await http(tokenB).get(`/permits/options?siteId=${id.S1}`).expect(404);
    });

    it('scope: a holder of S1 neither sees nor changes a permit of S2', async () => {
      for (const route of routes(onS2)) {
        await expectInvisibleOutsideScope(
          app,
          route,
          route.url.replace(onS2.id, uuidv7()),
          current(allS1),
        );
      }
      await expectListExcludes(app, BASE, current(readerS1), [onS2.id]);
      await http(allS1).post('/permits', { siteId: id.S2, permitTypeId: simpleType }).expect(404);
    });
  });
});
