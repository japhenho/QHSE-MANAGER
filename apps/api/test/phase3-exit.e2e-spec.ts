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
import { asTenant, sqlState } from './support/tenants.js';

const ZONE = 'Africa/Douala';
const SITE = { countryCode: 'CM', timeZone: ZONE, currencyCode: 'XAF' };
const P = PERMISSIONS;
const HOUR = 3_600_000;
const labels = (text: string) => ({ fr: `DÉMO ${text}`, en: `DEMO ${text}` });

interface Versioned {
  id: string;
  status: string;
  version: number;
  availableActions: string[];
}
interface PointBody extends Versioned {
  equipment: string;
}
interface PermitBody extends Versioned {
  number: string;
  isolationPoints: PointBody[];
  activation: { conditions: { condition: string; met: boolean }[] } | null;
}
interface Refusal {
  code?: string;
  details?: { reason?: string; unmet?: string[] };
}

/** A 3 × 3 matrix where nothing demands measures: an analysis needs no justification. */
const MATRIX: RiskMatrixDefinition = {
  likelihood: [1, 2, 3].map((n) => ({ labels: labels(`P${String(n)}`) })),
  severity: [1, 2, 3].map((n) => ({ labels: labels(`G${String(n)}`) })),
  levels: [
    { code: 'LOW', labels: labels('faible'), color: 'green', requiresMeasures: false },
    { code: 'HIGH', labels: labels('élevé'), color: 'red', requiresMeasures: true },
  ],
  grid: [1, 2, 3].map((l) => [1, 2, 3].map((s) => (l * s < 9 ? 'LOW' : 'HIGH'))),
};

/**
 * Exit criterion of Phase 3 (lot P3-15), through the real login and the real HTTP routes,
 * on a fake server clock. One permit, whose type configures every activation condition,
 * is refused at activation for each missing condition in turn — approval, qualification,
 * fitness, contractor, task analysis, checklist, lockout, coactivity — each with its own
 * code, fixed by the person whose role allows it; complete, it activates; past its end, it
 * expires and is never active again. The finished permit is then replayed by a user of
 * another tenant and by a user of another site of the same tenant, both holding every
 * permission: they reach nothing.
 *
 * Tenant A: company C1 ── sites S1 (zone UNIT_A, where the work is done) and S2.
 * Tenant B: CB ── SB.
 */
describe('Phase 3 exit (lot P3-15)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let clock: FakeClock;
  let adminA: Account;
  const id = {} as Record<'C1' | 'S1' | 'S2' | 'CB' | 'SB', string>;

  /** Accounts by their first token: requests send the account's latest one. */
  const accounts = new Map<string, Account>();
  const latest = new Map<string, string>();
  const current = (token: string) => latest.get(token) ?? token;
  /** Moves the server clock; access tokens outlive no hour, so every session is reopened. */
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
  ): Promise<string> {
    counter += 1;
    return tokenOf(
      await addUser(owner, adminA, `exit3-${String(counter)}`, { permissions, scope }),
    );
  }
  const local = (offsetHours: number) =>
    utcToZonedLocal(new Date(clock.now().getTime() + offsetHours * HOUR), ZONE);
  const today = () => todayIn(ZONE, clock.now());
  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, adminA.tenantId, async () => (await owner.query<T>(sql, values)).rows);

  let admin: string;
  let adminB: string;
  /** People of the work on S1, each with only what their part needs. */
  let requester: string;
  let approver: string;
  let locker: string;
  let verifier: string;
  let decider: string;
  let validator: string;
  /** Every permission of the permit, on S2 only. */
  let outsiderS2: string;

  let hotWork: string;
  let checklistId: string;
  let zoneId: string;
  let contractor: { id: string; version: number };
  let welder: string;
  let neighbour: string;
  let fullType: string;
  let simpleType: string;

  /** What the scenario produced, replayed at the end. */
  const done = {} as { permit: PermitBody; other: PermitBody; analysisId: string };

  const permitOf = async (token: string, permitId: string) =>
    (await http(token).get(`/permits/${permitId}`).expect(200)).body as PermitBody;
  const move = (token: string, permit: Versioned, action: string, extra: object = {}) =>
    http(token).post(`/permits/${permit.id}/transitions`, {
      action,
      version: permit.version,
      ...extra,
    });
  async function moved(token: string, permit: Versioned, action: string, extra: object = {}) {
    return (await move(token, permit, action, extra).expect(200)).body as PermitBody;
  }

  async function publishedType(code: string, definition: PermitTypeDefinition) {
    const type = (
      await http(admin)
        .post('/permit-types', { code, title: labels(code), definition })
        .expect(201)
    ).body as { id: string; draft: { id: string } };
    await http(admin)
      .post(`/permit-types/${type.id}/versions/${type.draft.id}/transitions`, {
        action: 'publish',
        version: 1,
      })
      .expect(200);
    return type.id;
  }
  const definition = (overrides: Partial<PermitTypeDefinition>): PermitTypeDefinition => ({
    maxDurationHours: 12,
    extensions: { maxCount: 1, maxHours: 4 },
    approvals: {
      steps: [{ id: uuidv7(), permission: P.PERMIT_APPROVE, count: 1 }],
      separationOfDuties: true,
    },
    qualificationTypeIds: [],
    taskAnalysisRequired: false,
    checklistTemplateId: null,
    lockoutRequired: false,
    contractorsClearedRequired: false,
    ...overrides,
  });

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'exit3-alpha', { administrator: true });
    const accountB = await seedAccount(owner, 'exit3-bravo', { administrator: true });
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

    // What the type demands: a qualification, an analysis, a checklist, a lockout.
    hotWork = (
      await http(admin)
        .post('/qualification-types', {
          code: 'HOT_WORK',
          labels: labels('Travail à chaud'),
          defaultValidityMonths: 12,
        })
        .expect(201)
    ).body.id as string;
    const matrix = (await http(admin).post('/risk-matrices', { definition: MATRIX }).expect(201))
      .body as { id: string; versions: { id: string }[] };
    await http(admin)
      .post(`/risk-matrices/${matrix.id}/versions/${matrix.versions[0]?.id ?? ''}/transitions`, {
        action: 'publish',
        version: 1,
      })
      .expect(200);
    const template = (
      await http(admin)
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
    await http(admin)
      .post(`/checklists/${template.id}/versions/${template.draft.id}/transitions`, {
        action: 'publish',
        version: 1,
      })
      .expect(200);
    checklistId = template.id;
    zoneId = (
      await http(admin)
        .post('/permit-zones', { siteId: id.S1, code: 'UNIT_A', name: 'DÉMO Unité A' })
        .expect(201)
    ).body.id as string;

    fullType = await publishedType(
      'HOT_WORK',
      definition({
        qualificationTypeIds: [hotWork],
        taskAnalysisRequired: true,
        checklistTemplateId: checklistId,
        lockoutRequired: true,
        contractorsClearedRequired: true,
      }),
    );
    simpleType = await publishedType('SIMPLE', definition({}));

    // The welder works for a contractor still pending; neither qualified nor fit yet.
    contractor = (
      await http(admin)
        .post('/contractors', { name: 'DÉMO Soudure Services', activity: 'DÉMO Soudure' })
        .expect(201)
    ).body as { id: string; version: number };
    const person = async (body: object) =>
      (
        await http(admin)
          .post('/people', { siteId: id.S1, employerId: id.C1, firstName: 'DÉMO', ...body })
          .expect(201)
      ).body.id as string;
    welder = await person({ lastName: 'DÉMO Soudeur', contractorId: contractor.id });
    neighbour = await person({ lastName: 'DÉMO Mécanicien' });
    await http(admin)
      .post(`/people/${neighbour}/fitness`, {
        status: 'FIT',
        assessedOn: '2025-01-01',
        validUntil: '2099-12-31',
      })
      .expect(201);

    const s1 = { type: 'site', id: id.S1 } as const;
    requester = await accountWith([P.PERMIT_READ, P.PERMIT_MANAGE], s1);
    approver = await accountWith([P.PERMIT_READ, P.PERMIT_APPROVE], s1);
    locker = await accountWith([P.PERMIT_READ, P.PERMIT_LOCKOUT], s1);
    verifier = await accountWith([P.PERMIT_READ, P.PERMIT_LOCKOUT], s1);
    decider = await accountWith([P.PERMIT_READ, P.PERMIT_SIMOPS], s1);
    validator = await accountWith([P.TASK_ANALYSIS_READ, P.TASK_ANALYSIS_VALIDATE], s1);
    outsiderS2 = await accountWith(
      [
        P.PERMIT_READ,
        P.PERMIT_MANAGE,
        P.PERMIT_APPROVE,
        P.PERMIT_LOCKOUT,
        P.PERMIT_SIMOPS,
        P.PERMIT_ZONE_MANAGE,
        P.TASK_ANALYSIS_READ,
        P.TASK_ANALYSIS_VALIDATE,
      ],
      { type: 'site', id: id.S2 },
    );
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  it('refuses the activation for each missing condition in turn; complete, it activates; past its end, it expires for good', async () => {
    // A task analysis of the work, submitted but not validated.
    const analysis = (
      await http(admin)
        .post('/task-analyses', { siteId: id.S1, title: 'DÉMO Soudure ligne 2' })
        .expect(201)
    ).body as { id: string; version: number };
    const written = (
      await http(admin)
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
    await http(admin)
      .post(`/task-analyses/${written.id}/transitions`, {
        action: 'submit',
        version: written.version,
      })
      .expect(200);

    // The permit: in zone UNIT_A, from an hour from now for six hours, one isolation point.
    const drafted = (
      await http(requester)
        .post('/permits', {
          siteId: id.S1,
          permitTypeId: fullType,
          zoneId,
          location: 'DÉMO Ligne 2',
          description: 'DÉMO Soudure sur la ligne 2',
          startsAtLocal: local(1),
          endsAtLocal: local(7),
          responsiblePersonId: welder,
          workerIds: [welder],
          taskAnalysisId: analysis.id,
        })
        .expect(201)
    ).body as PermitBody;
    await http(requester)
      .post(`/permits/${drafted.id}/isolation-points`, {
        equipment: 'DÉMO Disjoncteur Q12',
        energy: 'ELECTRICAL',
        method: 'DÉMO Cadenas sur la poignée',
        lockNumber: 'C-07',
      })
      .expect(201);
    let permit = await moved(requester, await permitOf(requester, drafted.id), 'submit');
    expect(permit.status).toBe('SUBMITTED');

    // Another permit in the same zone, over the same hours: a concurrent operation.
    const other = await moved(
      approver,
      await moved(
        requester,
        (
          await http(requester)
            .post('/permits', {
              siteId: id.S1,
              permitTypeId: simpleType,
              zoneId,
              location: 'DÉMO Ligne 2',
              description: 'DÉMO Remplacement de vanne',
              startsAtLocal: local(1),
              endsAtLocal: local(7),
              responsiblePersonId: neighbour,
              workerIds: [neighbour],
            })
            .expect(201)
        ).body as PermitBody,
        'submit',
      ),
      'approve',
    );
    expect(other.status).toBe('APPROVED');

    /** The completed inspection of the checklist, named at activation once it exists. */
    let inspection: object = {};
    const refusal = async (expected: string) => {
      const answer = (await move(requester, permit, 'activate', inspection).expect(409))
        .body as Refusal;
      expect(answer.details?.reason).toBe(expected);
      return answer.details?.unmet ?? [];
    };

    // 1. Approval: a submitted permit is not activated; its requester never approves it.
    expect(await refusal('transition_not_allowed')).toEqual([]);
    const own = (await move(requester, permit, 'approve').expect(403)).body as Refusal;
    expect(own.details?.reason).toBe('transition_forbidden');
    permit = await moved(approver, permit, 'approve');
    expect(permit.status).toBe('APPROVED');
    await advance(2 * 3600);
    permit = await permitOf(requester, permit.id);
    expect(await refusal('workers_not_eligible')).toEqual([
      'workers_eligible',
      'contractors_cleared',
      'task_analysis_validated',
      'checklist_completed',
      'lockout_verified',
      'simops_accepted',
    ]);

    // 2. Qualification, then 3. fitness: both needed for the performer.
    await http(admin)
      .post(`/people/${welder}/qualifications`, { typeId: hotWork, obtainedOn: today() })
      .expect(201);
    await refusal('workers_not_eligible');
    await http(admin)
      .post(`/people/${welder}/fitness`, {
        status: 'FIT',
        assessedOn: '2025-01-01',
        validUntil: '2099-12-31',
      })
      .expect(201);

    // 4. Contractor: the welder's employer is qualified.
    await refusal('contractor_not_cleared');
    await http(admin)
      .post(`/contractors/${contractor.id}/transitions`, {
        action: 'qualify',
        version: contractor.version,
      })
      .expect(200);

    // 5. Task analysis: validated by someone other than its author.
    await refusal('task_analysis_not_validated');
    const submitted = (await http(validator).get(`/task-analyses/${analysis.id}`).expect(200))
      .body as { version: number };
    await http(validator)
      .post(`/task-analyses/${analysis.id}/transitions`, {
        action: 'validate',
        version: submitted.version,
      })
      .expect(200);

    // 6. Checklist: an inspection of its template on the site, completed now.
    await refusal('checklist_not_completed');
    const planned = (
      await http(admin)
        .post('/inspections', {
          siteId: id.S1,
          templateId: checklistId,
          inspectorId: adminA.userId,
          plannedDate: today(),
        })
        .expect(201)
    ).body as { id: string; version: number };
    const started = (
      await http(admin)
        .post(`/inspections/${planned.id}/transitions`, {
          action: 'start',
          version: planned.version,
        })
        .expect(200)
    ).body as { checklist: { definition: { sections: { points: { id: string }[] }[] } } };
    const pointId = started.checklist.definition.sections[0]?.points[0]?.id ?? '';
    await http(admin)
      .put(`/inspections/${planned.id}/answers/${pointId}`, {
        version: null,
        answer: { type: 'CONFORMITY', value: 'COMPLIANT' },
      })
      .expect(200);
    const ready = (await http(admin).get(`/inspections/${planned.id}`).expect(200)).body as {
      version: number;
    };
    await http(admin)
      .post(`/inspections/${planned.id}/transitions`, {
        action: 'complete',
        version: ready.version,
      })
      .expect(200);
    inspection = { inspectionId: planned.id };

    // 7. Lockout: applied, then verified by another person.
    permit = await permitOf(requester, permit.id);
    await refusal('lockout_not_verified');
    const point = (p: PermitBody) => p.isolationPoints[0] as PointBody;
    const pointMove = (token: string, p: PermitBody, action: string) =>
      http(token).post(`/permits/${p.id}/isolation-points/${point(p).id}/transitions`, {
        action,
        version: point(p).version,
      });
    permit = (await pointMove(locker, permit, 'apply').expect(200)).body as PermitBody;
    await refusal('lockout_not_verified');
    const self = (await pointMove(locker, permit, 'verify').expect(403)).body as Refusal;
    expect(self.details?.reason).toBe('separation_of_duties');
    permit = (await pointMove(verifier, permit, 'verify').expect(200)).body as PermitBody;

    // 8. Coactivity: the overlap with the other permit, accepted with a reason.
    await refusal('simops_not_accepted');
    await http(requester)
      .post(`/permits/${permit.id}/simops-decisions`, {
        otherPermitId: other.id,
        decision: 'ACCEPTED',
        reason: 'DÉMO Balisage séparé',
      })
      .expect(403);
    await http(decider)
      .post(`/permits/${permit.id}/simops-decisions`, {
        otherPermitId: other.id,
        decision: 'ACCEPTED',
        reason: 'DÉMO Balisage séparé',
      })
      .expect(200);
    permit = await permitOf(requester, permit.id);

    // Complete: it activates.
    permit = await permitOf(requester, permit.id);
    expect(permit.activation?.conditions.every((condition) => condition.met)).toBe(true);
    permit = await moved(requester, permit, 'activate', inspection);
    expect(permit.status).toBe('ACTIVE');

    // Past its end: expired, never active again; the database refuses it as well.
    await advance(6 * 3600);
    permit = await permitOf(requester, permit.id);
    expect(permit).toMatchObject({ status: 'EXPIRED', availableActions: [] });
    for (const action of ['activate', 'resume', 'extend', 'suspend', 'complete']) {
      const answer = (
        await move(requester, permit, action, {
          reason: 'DÉMO',
          ...(action === 'extend' ? { endsAtLocal: local(2) } : {}),
        }).expect(409)
      ).body as Refusal;
      expect([action, answer.details?.reason]).toEqual([action, 'transition_not_allowed']);
    }
    expect(
      await sqlState(() =>
        sqlA(
          `UPDATE permits SET ends_at = ends_at + interval '1 hour',
             extension_count = extension_count + 1, extended_at = ends_at
           WHERE id = $1`,
          [permit.id],
        ),
      ),
    ).toBe('23514');

    // Every step is in the history of the permit, in order.
    const history = (await http(requester).get(`/permits/${permit.id}/history`).expect(200))
      .body as { action: string }[];
    const actions = history.map((entry) => entry.action);
    const order = [
      'permit.submitted',
      'permit.approved',
      'permit.isolation_applied',
      'permit.isolation_verified',
      'permit.simops_accepted',
      'permit.activated',
    ];
    expect(order.map((action) => actions.indexOf(action))).toEqual(
      [...order.map((action) => actions.indexOf(action))].sort((a, b) => a - b),
    );
    expect(order.every((action) => actions.includes(action))).toBe(true);

    done.permit = permit;
    done.other = other;
    done.analysisId = analysis.id;
  });

  /** Every route of the permit, on what the scenario produced, replayed by `token`. */
  function replay(token: string) {
    const { permit, other, analysisId } = done;
    const api = http(token);
    const version = { version: 99 };
    const pointId = permit.isolationPoints[0]?.id ?? uuidv7();
    return [
      ['GET permit', api.get(`/permits/${permit.id}`)],
      ['GET permit history', api.get(`/permits/${permit.id}/history`)],
      ['GET permit pdf', api.get(`/permits/${permit.id}/pdf`)],
      ['PATCH permit', api.patch(`/permits/${permit.id}`, { ...version, location: 'x' })],
      [
        'close permit',
        api.post(`/permits/${permit.id}/transitions`, {
          action: 'close',
          ...version,
          reason: 'DÉMO rejeu',
        }),
      ],
      [
        'add isolation point',
        api.post(`/permits/${permit.id}/isolation-points`, {
          equipment: 'x',
          energy: 'ELECTRICAL',
          method: 'x',
        }),
      ],
      [
        'remove isolation point',
        api.post(`/permits/${permit.id}/isolation-points/${pointId}/transitions`, {
          action: 'remove',
          ...version,
        }),
      ],
      [
        'refuse coactivity',
        api.post(`/permits/${permit.id}/simops-decisions`, {
          otherPermitId: other.id,
          decision: 'REFUSED',
          reason: 'DÉMO rejeu',
        }),
      ],
      ['GET other permit', api.get(`/permits/${other.id}`)],
      ['GET task analysis', api.get(`/task-analyses/${analysisId}`)],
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
      ['/permits', '/permits?status=EXPIRED', '/task-analyses', '/permit-zones'].map(async (url) =>
        JSON.stringify((await http(token).get(url).expect(200)).body),
      ),
    );
    for (const record of [done.permit.id, done.other.id, done.analysisId, zoneId]) {
      expect(lists.some((list) => list.includes(record))).toBe(false);
    }
  }

  it('replayed by a user of another tenant holding every permission, reaches nothing', async () => {
    expect(done.permit).toBeDefined();
    await expectNothingReached(adminB);
  });

  it('replayed by a user of another site of the same tenant holding every permission, reaches nothing', async () => {
    expect(done.permit).toBeDefined();
    await expectNothingReached(outsiderS2);
  });

  it('left nothing changed by the refused attempts and the replays', async () => {
    const rows = await sqlA<{
      status: string;
      location: string;
      points: string;
      decisions: string;
    }>(
      `SELECT p.status::text, p.location,
              (SELECT count(*) FROM permit_isolation_points WHERE permit_id = p.id)::text AS points,
              (SELECT count(*) FROM permit_simops_decisions)::text AS decisions
         FROM permits p WHERE p.id = $1`,
      [done.permit.id],
    );
    // Stored ACTIVE: expiry is read on the server clock, never written.
    expect(rows).toEqual([
      { status: 'ACTIVE', location: 'DÉMO Ligne 2', points: '1', decisions: '1' },
    ]);
  });
});
