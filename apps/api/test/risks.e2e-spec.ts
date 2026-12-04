import { PERMISSIONS, type PermissionKey, type RiskMatrixDefinition } from '@qhse/shared';
import type pg from 'pg';
import request from 'supertest';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { uuidv7 } from '../src/tenancy/index.js';
import { createTestApp, type TestApp } from './create-test-app.js';
import { type Account, addUser, openSession, seedAccount } from './support/auth.js';
import { createOwnerClient, resetDatabase } from './support/db.js';
import {
  type EndpointCase,
  expectInvisibleAcrossTenants,
  expectInvisibleOutsideScope,
  expectListExcludes,
  expectListLimitedToScope,
  expectPermissionRequired,
} from './support/endpoint-contract.js';
import { asTenant, sqlState } from './support/tenants.js';

const SITE = { countryCode: 'CG', timeZone: 'Africa/Brazzaville', currencyCode: 'XAF' };
const { RISK_READ: READ, RISK_MANAGE: MANAGE, RISK_VALIDATE: VALIDATE } = PERMISSIONS;
const BASE = '/api/v1/risks';

const labels = (text: string) => ({ fr: `DÉMO ${text}`, en: `DEMO ${text}` });

/**
 * A square matrix: LOW below a score of `high`, HIGH (measures required) from it on, where
 * the score is likelihood × severity.
 */
function matrix(size: number, high: number): RiskMatrixDefinition {
  return {
    likelihood: Array.from({ length: size }, (_, i) => ({ labels: labels(`P${i + 1}`) })),
    severity: Array.from({ length: size }, (_, i) => ({ labels: labels(`G${i + 1}`) })),
    levels: [
      { code: 'LOW', labels: labels('faible'), color: 'green', requiresMeasures: false },
      { code: 'HIGH', labels: labels('élevé'), color: 'red', requiresMeasures: true },
    ],
    grid: Array.from({ length: size }, (_, l) =>
      Array.from({ length: size }, (_, s) => ((l + 1) * (s + 1) < high ? 'LOW' : 'HIGH')),
    ),
  };
}

interface Level {
  code: string;
}
interface RiskBody {
  id: string;
  number: string;
  status: string;
  siteId: string;
  hazard: string;
  activity: string;
  initialLevel: Level | null;
  residualLevel: Level | null;
  version: number;
  availableActions: string[];
  canManage: boolean;
  assessments: { id: string; number: number; status: string }[];
}
interface AssessmentBody {
  id: string;
  riskId: string;
  number: number;
  status: string;
  initial: { likelihood: number | null; severity: number | null };
  residual: { likelihood: number | null; severity: number | null };
  initialLevel: Level | null;
  residualLevel: Level | null;
  measures: { description: string; status: string }[];
  matrix: { versionId: string; number: number; origin: string } | null;
  blockers: string[];
  version: number;
  availableActions: string[];
  canEdit: boolean;
  validatedBy: { id: string } | null;
}

const rating = (likelihood: number | null, severity: number | null) => ({ likelihood, severity });
const MEASURE = { description: 'DÉMO Garde-corps', status: 'EXISTING' };

/**
 * Risk register (lot P2-09). Tenant A: C1 ── S1, S2, with a tenant matrix (5 × 5) and a
 * matrix of its own on S2 (4 × 4); tenant B: CB ── SB.
 */
describe('Risk register (lot P2-09)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let adminA: Account;
  let tokenA: string;
  let tokenB: string;
  const id = {} as Record<'C1' | 'S1' | 'S2' | 'CB' | 'SB', string>;
  /** Manages and validates the risks of the whole tenant. */
  let manager: string;
  /** Manages the risks of S1, validates nothing. */
  let managerS1: string;
  /** Reads and validates the risks of S1. */
  let validatorS1: string;
  /** Manages and validates the risks of S2. */
  let managerS2: string;
  /** Reads the risks of S1. */
  let readerS1: string;
  /** Manages the actions of S1 and reads its risks. */
  let capaS1: string;
  let capaS1Account: Account;
  /** Holds nothing. */
  let nobody: string;
  /** The tenant matrix and its published version. */
  let tenantMatrix: { id: string; versionId: string };

  const server = () => request(app.getHttpServer());
  const http = (token: string) => {
    const auth = { Authorization: `Bearer ${token}` };
    return {
      get: (url: string) => server().get(`/api/v1${url}`).set(auth),
      post: (url: string, body: object = {}) => server().post(`/api/v1${url}`).set(auth).send(body),
      patch: (url: string, body: object) => server().patch(`/api/v1${url}`).set(auth).send(body),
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
  ): Promise<string> {
    counter += 1;
    return tokenOf(
      await addUser(owner, adminA, `risk-user${String(counter)}`, { permissions, scope }),
    );
  }
  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, adminA.tenantId, async () => (await owner.query<T>(sql, values)).rows);

  /** Creates the matrix of a place and publishes its first version. */
  async function publishMatrix(definition: RiskMatrixDefinition, siteId?: string) {
    const created = (
      await http(tokenA)
        .post('/risk-matrices', { definition, ...(siteId ? { siteId } : {}) })
        .expect(201)
    ).body as { id: string; versions: { id: string }[] };
    const versionId = created.versions[0]?.id ?? '';
    await http(tokenA)
      .post(`/risk-matrices/${created.id}/versions/${versionId}/transitions`, {
        action: 'publish',
        version: 1,
      })
      .expect(200);
    return { id: created.id, versionId };
  }

  async function createRisk(token: string, siteId: string, hazard = 'DÉMO Chute de hauteur') {
    return (
      await http(token)
        .post('/risks', {
          siteId,
          activity: 'DÉMO Maintenance des bras de chargement',
          hazard,
          consequences: 'DÉMO Blessure grave',
        })
        .expect(201)
    ).body as RiskBody;
  }
  const getRisk = async (token: string, riskId: string) =>
    (await http(token).get(`/risks/${riskId}`).expect(200)).body as RiskBody;
  const draftFor = async (token: string, riskId: string) =>
    (await http(token).post(`/risks/${riskId}/assessments`, {}).expect(201)).body as AssessmentBody;
  const getAssessment = async (token: string, a: { riskId: string; id: string }) =>
    (await http(token).get(`/risks/${a.riskId}/assessments/${a.id}`).expect(200))
      .body as AssessmentBody;
  async function rate(
    token: string,
    a: AssessmentBody,
    initial: ReturnType<typeof rating>,
    residual: ReturnType<typeof rating>,
    measures: object[] = [MEASURE],
  ): Promise<AssessmentBody> {
    return (
      await http(token)
        .patch(`/risks/${a.riskId}/assessments/${a.id}`, {
          version: a.version,
          initial,
          residual,
          measures,
        })
        .expect(200)
    ).body as AssessmentBody;
  }
  const validate = (token: string, a: AssessmentBody) =>
    http(token).post(`/risks/${a.riskId}/assessments/${a.id}/transitions`, {
      action: 'validate',
      version: a.version,
    });
  /** A risk of S1 with a validated assessment. */
  async function assessedOnS1(): Promise<{ risk: RiskBody; assessment: AssessmentBody }> {
    const risk = await createRisk(managerS1, id.S1, 'DÉMO Coincement');
    const draft = await rate(
      managerS1,
      await draftFor(managerS1, risk.id),
      rating(4, 4),
      rating(1, 2),
    );
    const assessment = (await validate(validatorS1, draft).expect(200)).body as AssessmentBody;
    return { risk, assessment };
  }

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'risk-alpha', { administrator: true });
    const adminB = await seedAccount(owner, 'risk-bravo', { administrator: true });
    app = await createTestApp();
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

    tenantMatrix = await publishMatrix(matrix(5, 9));
    await publishMatrix(matrix(4, 4), id.S2);

    const s1 = { type: 'site', id: id.S1 } as const;
    const s2 = { type: 'site', id: id.S2 } as const;
    manager = await accountWith([READ, MANAGE, VALIDATE]);
    managerS1 = await accountWith([READ, MANAGE], s1);
    validatorS1 = await accountWith([READ, VALIDATE], s1);
    managerS2 = await accountWith([READ, MANAGE, VALIDATE], s2);
    readerS1 = await accountWith([READ], s1);
    capaS1Account = await addUser(owner, adminA, 'risk-capa', {
      permissions: [READ, PERMISSIONS.CAPA_READ, PERMISSIONS.CAPA_MANAGE],
      scope: s1,
    });
    capaS1 = await tokenOf(capaS1Account);
    nobody = await accountWith([]);
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  // ------------------------------------------------------------ the register

  describe('register', () => {
    it('a manager of S1 records a risk, numbered by the server, on S1 only', async () => {
      const risk = await createRisk(managerS1, id.S1);
      expect(risk).toMatchObject({
        status: 'ACTIVE',
        siteId: id.S1,
        initialLevel: null,
        residualLevel: null,
        canManage: true,
        assessments: [],
        availableActions: ['archive'],
      });
      expect(risk.number).toMatch(/^RSK-\d{4}$/);
      const elsewhere = await http(managerS1)
        .post('/risks', {
          siteId: id.S2,
          activity: 'DÉMO x',
          hazard: 'DÉMO y',
          consequences: 'DÉMO z',
        })
        .expect(404);
      expect(elsewhere.body).toMatchObject({ code: 'NOT_FOUND' });
      const sites = (await http(managerS1).get('/risks/creation-sites').expect(200)).body as {
        id: string;
      }[];
      expect(sites.map((item) => item.id)).toEqual([id.S1]);
    });

    it('a change needs the version read, and is audited', async () => {
      const risk = await createRisk(managerS1, id.S1, 'DÉMO Glissade');
      const stale = await http(managerS1)
        .patch(`/risks/${risk.id}`, { version: risk.version + 1, hazard: 'DÉMO Chute' })
        .expect(409);
      expect(reasonOf(stale.body)).toBe('stale_version');
      const changed = (
        await http(managerS1)
          .patch(`/risks/${risk.id}`, { version: risk.version, hazard: 'DÉMO Chute de plain-pied' })
          .expect(200)
      ).body as RiskBody;
      expect(changed).toMatchObject({
        hazard: 'DÉMO Chute de plain-pied',
        version: risk.version + 1,
      });
      const history = (await http(readerS1).get(`/risks/${risk.id}/history`).expect(200)).body as {
        action: string;
      }[];
      expect(history.map((entry) => entry.action)).toEqual(['risk.created', 'risk.updated']);
    });

    it('archiving needs a reason; an archived risk is read-only until restored', async () => {
      const risk = await createRisk(managerS1, id.S1, 'DÉMO Bruit');
      const move = (body: object) => http(managerS1).post(`/risks/${risk.id}/transitions`, body);
      expect(
        reasonOf((await move({ action: 'archive', version: risk.version }).expect(400)).body),
      ).toBe('reason_required');
      const archived = (
        await move({
          action: 'archive',
          version: risk.version,
          reason: 'DÉMO Activité arrêtée',
        }).expect(200)
      ).body as RiskBody;
      expect(archived).toMatchObject({
        status: 'ARCHIVED',
        canManage: false,
        availableActions: ['restore'],
      });
      expect(
        reasonOf(
          (
            await http(managerS1)
              .patch(`/risks/${risk.id}`, { version: archived.version, hazard: 'DÉMO x' })
              .expect(409)
          ).body,
        ),
      ).toBe('not_editable');
      expect(
        reasonOf(
          (await http(managerS1).post(`/risks/${risk.id}/assessments`, {}).expect(409)).body,
        ),
      ).toBe('not_editable');
      expect(
        await sqlState(() => sqlA(`UPDATE risks SET hazard = 'DÉMO x' WHERE id = $1`, [risk.id])),
      ).toBe('42501');
      const active = (await http(readerS1).get('/risks').expect(200)).body as { items: RiskBody[] };
      expect(active.items.map((item) => item.id)).not.toContain(risk.id);
      const listed = (await http(readerS1).get('/risks?status=ARCHIVED').expect(200)).body as {
        items: RiskBody[];
      };
      expect(listed.items.map((item) => item.id)).toEqual([risk.id]);
      const restored = (await move({ action: 'restore', version: archived.version }).expect(200))
        .body as RiskBody;
      expect(restored).toMatchObject({ status: 'ACTIVE', canManage: true });
    });

    it('a risk is never deleted, and its site never changes', async () => {
      const risk = await createRisk(managerS1, id.S1, 'DÉMO Poussière');
      expect(await sqlState(() => sqlA(`DELETE FROM risks WHERE id = $1`, [risk.id]))).toBe(
        '42501',
      );
      expect(
        await sqlState(() => sqlA(`UPDATE risks SET site_id = $2 WHERE id = $1`, [risk.id, id.S2])),
      ).toBe('42501');
    });
  });

  // ------------------------------------------------------------ assessments

  describe('assessment', () => {
    it('the server computes the levels from the matrix; a level sent is refused', async () => {
      const risk = await createRisk(managerS1, id.S1, 'DÉMO Brûlure');
      const draft = await draftFor(managerS1, risk.id);
      expect(draft).toMatchObject({
        number: 1,
        status: 'DRAFT',
        initialLevel: null,
        blockers: ['assessment_incomplete'],
        availableActions: [],
        canEdit: true,
        matrix: { versionId: tenantMatrix.versionId, number: 1, origin: 'tenant' },
      });
      const sentLevel = await http(managerS1)
        .patch(`/risks/${risk.id}/assessments/${draft.id}`, {
          version: draft.version,
          initial: { ...rating(1, 1), level: 'LOW' },
          residual: rating(1, 1),
          measures: [],
        })
        .expect(400);
      expect(sentLevel.body).toMatchObject({ code: 'VALIDATION_FAILED' });

      const rated = await rate(managerS1, draft, rating(5, 2), rating(1, 2), []);
      // 5 × 2 = 10 ≥ 9: HIGH; 1 × 2 = 2: LOW.
      expect(rated.initialLevel?.code).toBe('HIGH');
      expect(rated.residualLevel?.code).toBe('LOW');
      expect(rated.blockers).toEqual(['measures_required']);
      const [row] = await sqlA<{ initial_level: string; residual_level: string }>(
        `SELECT initial_level, residual_level FROM risk_assessments WHERE id = $1`,
        [draft.id],
      );
      expect(row).toEqual({ initial_level: 'HIGH', residual_level: 'LOW' });

      const outside = await http(managerS1)
        .patch(`/risks/${risk.id}/assessments/${draft.id}`, {
          version: rated.version,
          initial: rating(6, 1),
          residual: rating(1, 1),
          measures: [],
        })
        .expect(409);
      expect(reasonOf(outside.body)).toBe('rating_out_of_range');
    });

    it('a level demanding measures cannot be validated without one (service and database)', async () => {
      const risk = await createRisk(managerS1, id.S1, 'DÉMO Électrisation');
      const draft = await rate(
        managerS1,
        await draftFor(managerS1, risk.id),
        rating(5, 5),
        rating(1, 1),
        [],
      );
      const refused = await validate(validatorS1, draft).expect(409);
      expect(reasonOf(refused.body)).toBe('measures_required');
      // The database refuses it too.
      expect(
        await sqlState(() =>
          sqlA(
            `UPDATE risk_assessments SET status = 'VALIDATED', validated_at = now(), validated_by = $2
              WHERE id = $1`,
            [draft.id, adminA.userId],
          ),
        ),
      ).toBe('23514');
      // …and a level that is not the grid's.
      expect(
        await sqlState(() =>
          sqlA(
            `UPDATE risk_assessments SET status = 'VALIDATED', validated_at = now(), validated_by = $2,
                    measures = '[{"description":"x","status":"EXISTING"}]', initial_level = 'LOW'
              WHERE id = $1`,
            [draft.id, adminA.userId],
          ),
        ),
      ).toBe('23514');
    });

    it('validation needs risk:validate on the site; it fixes the matrix version', async () => {
      const risk = await createRisk(managerS1, id.S1, 'DÉMO Écrasement');
      const draft = await rate(
        managerS1,
        await draftFor(managerS1, risk.id),
        rating(4, 4),
        rating(1, 2),
      );
      expect(draft.blockers).toEqual([]);
      // The manager of S1 may not validate: not offered, refused.
      expect(draft.availableActions).toEqual([]);
      expect(reasonOf((await validate(managerS1, draft).expect(403)).body)).toBe(
        'transition_forbidden',
      );
      expect((await getAssessment(validatorS1, draft)).availableActions).toEqual(['validate']);

      const validated = (await validate(validatorS1, draft).expect(200)).body as AssessmentBody;
      expect(validated).toMatchObject({
        status: 'VALIDATED',
        canEdit: false,
        availableActions: [],
        matrix: { versionId: tenantMatrix.versionId },
        initialLevel: { code: 'HIGH' },
        residualLevel: { code: 'LOW' },
      });
      expect(validated.validatedBy).not.toBeNull();
      const after = await getRisk(readerS1, risk.id);
      expect(after.residualLevel?.code).toBe('LOW');
      const filtered = (await http(readerS1).get('/risks?residualLevel=LOW').expect(200)).body as {
        items: RiskBody[];
      };
      expect(filtered.items.map((item) => item.id)).toContain(risk.id);
      const unassessed = (await http(readerS1).get('/risks?unassessed=true').expect(200)).body as {
        items: RiskBody[];
      };
      expect(unassessed.items.map((item) => item.id)).not.toContain(risk.id);
    });

    it('a validated assessment is immutable (API and database), never deleted', async () => {
      const { assessment } = await assessedOnS1();
      const refused = await http(managerS1)
        .patch(`/risks/${assessment.riskId}/assessments/${assessment.id}`, {
          version: assessment.version,
          initial: rating(1, 1),
          residual: rating(1, 1),
          measures: [MEASURE],
        })
        .expect(409);
      expect(reasonOf(refused.body)).toBe('not_draft');
      expect(
        await sqlState(() =>
          sqlA(`UPDATE risk_assessments SET residual_level = 'HIGH' WHERE id = $1`, [
            assessment.id,
          ]),
        ),
      ).toBe('42501');
      expect(
        await sqlState(() => sqlA(`DELETE FROM risk_assessments WHERE id = $1`, [assessment.id])),
      ).toBe('42501');
      expect(
        await sqlState(() =>
          sqlA(
            `INSERT INTO risk_assessments (id, tenant_id, risk_id, number, status, created_by, validated_at, validated_by)
             VALUES ($1, $2, $3, 9, 'VALIDATED', $4, now(), $4)`,
            [uuidv7(), adminA.tenantId, assessment.riskId, adminA.userId],
          ),
        ),
      ).toBe('42501');
    });

    it('a new matrix version changes no validated assessment; reassessing supersedes it', async () => {
      const { risk, assessment } = await assessedOnS1();
      const second = await draftFor(managerS1, risk.id);
      expect(second).toMatchObject({
        number: 2,
        initial: rating(4, 4),
        residual: rating(1, 2),
        measures: [MEASURE],
      });
      expect(
        reasonOf(
          (await http(managerS1).post(`/risks/${risk.id}/assessments`, {}).expect(409)).body,
        ),
      ).toBe('draft_exists');

      // The tenant publishes v2, where everything from a score of 2 on is HIGH.
      const draftV2 = (
        await http(tokenA).post(`/risk-matrices/${tenantMatrix.id}/versions`, {}).expect(201)
      ).body as { id: string; version: number };
      await http(tokenA)
        .patch(`/risk-matrices/${tenantMatrix.id}/versions/${draftV2.id}`, {
          version: draftV2.version,
          definition: matrix(5, 2),
        })
        .expect(200);
      await http(tokenA)
        .post(`/risk-matrices/${tenantMatrix.id}/versions/${draftV2.id}/transitions`, {
          action: 'publish',
          version: draftV2.version + 1,
        })
        .expect(200);

      const first = await getAssessment(readerS1, assessment);
      expect(first).toMatchObject({
        status: 'VALIDATED',
        residualLevel: { code: 'LOW' },
        matrix: { versionId: tenantMatrix.versionId, number: 1 },
      });
      // The draft follows the matrix in force.
      const followed = await getAssessment(managerS1, second);
      expect(followed.matrix).toMatchObject({ versionId: draftV2.id, number: 2 });
      expect(followed.residualLevel?.code).toBe('HIGH');

      const validated = (await validate(validatorS1, followed).expect(200)).body as AssessmentBody;
      expect(validated).toMatchObject({ status: 'VALIDATED', matrix: { versionId: draftV2.id } });
      const superseded = await getAssessment(readerS1, assessment);
      expect(superseded).toMatchObject({ status: 'SUPERSEDED', residualLevel: { code: 'LOW' } });
      const after = await getRisk(readerS1, risk.id);
      expect(after.assessments.map((item) => [item.number, item.status])).toEqual([
        [2, 'VALIDATED'],
        [1, 'SUPERSEDED'],
      ]);
      expect(after.residualLevel?.code).toBe('HIGH');
      const history = (await http(readerS1).get(`/risks/${risk.id}/history`).expect(200)).body as {
        action: string;
        assessmentNumber: number | null;
      }[];
      expect(history.map((entry) => [entry.action, entry.assessmentNumber])).toEqual([
        ['risk.created', null],
        ['risk.assessment_created', 1],
        ['risk.assessment_updated', 1],
        ['risk.assessment_validated', 1],
        ['risk.assessment_created', 2],
        ['risk.assessment_superseded', 1],
        ['risk.assessment_validated', 2],
      ]);
      // The matrix version an assessment used can never disappear.
      expect(
        await sqlState(() =>
          sqlA(`DELETE FROM risk_matrix_versions WHERE id = $1`, [tenantMatrix.versionId]),
        ),
      ).toBe('42501');
    });

    it('on a site with a matrix of its own, the site matrix applies', async () => {
      const risk = await createRisk(managerS2, id.S2, 'DÉMO Chute d’objet');
      const draft = await rate(
        managerS2,
        await draftFor(managerS2, risk.id),
        rating(2, 2),
        rating(1, 1),
      );
      expect(draft.matrix).toMatchObject({ origin: 'site', number: 1 });
      // 4 × 4 matrix: a 5 is outside it.
      expect(
        reasonOf(
          (
            await http(managerS2)
              .patch(`/risks/${risk.id}/assessments/${draft.id}`, {
                version: draft.version,
                initial: rating(5, 1),
                residual: rating(1, 1),
                measures: [],
              })
              .expect(409)
          ).body,
        ),
      ).toBe('rating_out_of_range');
      expect(draft.initialLevel?.code).toBe('HIGH');
    });
  });

  // ------------------------------------------------------------ actions from a risk

  describe('actions from a risk', () => {
    it('an action is created from a risk the caller sees, with its reference', async () => {
      const risk = await createRisk(managerS1, id.S1, 'DÉMO Coupure');
      const action = (
        await http(capaS1)
          .post('/capa', {
            type: 'PREVENTIVE',
            priority: 'HIGH',
            title: 'DÉMO Poser un carter',
            source: { type: 'RISK', id: risk.id },
            ownerId: capaS1Account.userId,
            dueDate: '2099-01-01',
          })
          .expect(201)
      ).body as { siteId: string; source: { type: string; id: string; reference: string } };
      expect(action.siteId).toBe(id.S1);
      expect(action.source).toEqual({ type: 'RISK', id: risk.id, reference: risk.number });
      const listed = (
        await http(capaS1).get(`/capa?sourceType=RISK&sourceId=${risk.id}`).expect(200)
      ).body as { total: number };
      expect(listed.total).toBe(1);
    });

    it('source: a risk the caller does not see is the answer of an unknown risk', async () => {
      const onS2 = await createRisk(managerS2, id.S2, 'DÉMO Hors périmètre');
      const body = (riskId: string) => ({
        type: 'PREVENTIVE',
        priority: 'LOW',
        title: 'DÉMO x',
        source: { type: 'RISK', id: riskId },
        ownerId: adminA.userId,
        dueDate: '2099-01-01',
      });
      const hidden = await http(capaS1).post('/capa', body(onS2.id)).expect(404);
      const unknown = await http(capaS1).post('/capa', body(uuidv7())).expect(404);
      expect({ ...hidden.body, requestId: undefined }).toEqual({
        ...unknown.body,
        requestId: undefined,
      });

      const archived = await createRisk(managerS1, id.S1, 'DÉMO Archivé');
      await http(managerS1)
        .post(`/risks/${archived.id}/transitions`, {
          action: 'archive',
          version: archived.version,
          reason: 'DÉMO motif',
        })
        .expect(200);
      expect(reasonOf((await http(capaS1).post('/capa', body(archived.id)).expect(409)).body)).toBe(
        'source_closed',
      );
    });
  });

  // ------------------------------------------------------------ no matrix

  it('without a published matrix, an assessment cannot be validated', async () => {
    const risk = await createRisk(managerS1, id.S1, 'DÉMO Sans matrice');
    const draft = await rate(
      managerS1,
      await draftFor(managerS1, risk.id),
      rating(1, 1),
      rating(1, 1),
    );
    // The tenant retires its matrix: nothing applies on S1 any more.
    const current = (await http(tokenA).get(`/risk-matrices/${tenantMatrix.id}`).expect(200))
      .body as {
      published: { id: string };
    };
    const published = (
      await http(tokenA)
        .get(`/risk-matrices/${tenantMatrix.id}/versions/${current.published.id}`)
        .expect(200)
    ).body as { version: number };
    await http(tokenA)
      .post(`/risk-matrices/${tenantMatrix.id}/versions/${current.published.id}/transitions`, {
        action: 'retire',
        version: published.version,
        reason: 'DÉMO Révision',
      })
      .expect(200);
    const without = await getAssessment(validatorS1, draft);
    expect(without).toMatchObject({ matrix: null, blockers: ['no_matrix'], availableActions: [] });
    expect(reasonOf((await validate(validatorS1, without).expect(409)).body)).toBe('no_matrix');
  });

  // ------------------------------------------------------------ CC-1 / CC-2 / scope

  describe('isolation and permissions', () => {
    let onS1: RiskBody;
    let onS1Draft: AssessmentBody;
    let onS2: RiskBody;
    let onS2Draft: AssessmentBody;

    beforeAll(async () => {
      onS1 = await createRisk(managerS1, id.S1, 'DÉMO Isolation S1');
      onS1Draft = await draftFor(managerS1, onS1.id);
      onS2 = await createRisk(managerS2, id.S2, 'DÉMO Isolation S2');
      onS2Draft = await draftFor(managerS2, onS2.id);
    });

    const routes = (risk: RiskBody, draft: AssessmentBody): EndpointCase[] => [
      { method: 'get', url: `${BASE}/${risk.id}` },
      {
        method: 'patch',
        url: `${BASE}/${risk.id}`,
        body: { version: risk.version, hazard: 'DÉMO x' },
      },
      {
        method: 'post',
        url: `${BASE}/${risk.id}/transitions`,
        body: { action: 'archive', version: risk.version, reason: 'DÉMO x' },
      },
      { method: 'get', url: `${BASE}/${risk.id}/history` },
      { method: 'post', url: `${BASE}/${risk.id}/assessments`, body: {} },
      { method: 'get', url: `${BASE}/${risk.id}/assessments/${draft.id}` },
      {
        method: 'patch',
        url: `${BASE}/${risk.id}/assessments/${draft.id}`,
        body: {
          version: draft.version,
          initial: rating(1, 1),
          residual: rating(1, 1),
          measures: [],
        },
      },
      {
        method: 'post',
        url: `${BASE}/${risk.id}/assessments/${draft.id}/transitions`,
        body: { action: 'validate', version: draft.version },
      },
    ];

    const isValidation = (route: EndpointCase) =>
      route.url.includes('/assessments/') && route.url.endsWith('/transitions');

    it('CC-2: risk routes need risk:read, risk:manage or risk:validate', async () => {
      const all: EndpointCase[] = [
        { method: 'get', url: BASE },
        { method: 'get', url: `${BASE}/creation-sites` },
        {
          method: 'post',
          url: BASE,
          body: { siteId: id.S1, activity: 'DÉMO x', hazard: 'DÉMO y', consequences: 'DÉMO z' },
        },
        ...routes(onS1, onS1Draft),
      ];
      for (const route of all) await expectPermissionRequired(app, route, nobody);
      // Reading allows neither managing nor validating.
      for (const route of [
        { method: 'get' as const, url: `${BASE}/creation-sites` },
        {
          method: 'post' as const,
          url: BASE,
          body: { siteId: id.S1, activity: 'DÉMO x', hazard: 'DÉMO y', consequences: 'DÉMO z' },
        },
        ...routes(onS1, onS1Draft).filter(
          (route) => route.method !== 'get' && !isValidation(route),
        ),
      ]) {
        await expectPermissionRequired(app, route, readerS1);
      }
      // Validating is a transition: a reader reaches it, the state machine refuses.
      for (const route of routes(onS1, onS1Draft).filter(isValidation)) {
        const refused = await http(readerS1)
          .post(route.url.replace('/api/v1', ''), route.body ?? {})
          .expect(403);
        expect(reasonOf(refused.body)).toBe('transition_forbidden');
      }
    });

    it('CC-1: a user of another tenant gets the answer of an unknown risk', async () => {
      for (const route of routes(onS1, onS1Draft)) {
        await expectInvisibleAcrossTenants(
          app,
          route,
          route.url.replace(onS1.id, uuidv7()),
          tokenB,
        );
      }
      await expectListExcludes(app, BASE, tokenB, [onS1.id, onS2.id]);
      await http(tokenB)
        .post('/risks', {
          siteId: id.S1,
          activity: 'DÉMO x',
          hazard: 'DÉMO y',
          consequences: 'DÉMO z',
        })
        .expect(404);
      // An assessment of another risk is unknown under this one.
      await http(manager).get(`/risks/${onS2.id}/assessments/${onS1Draft.id}`).expect(404);
    });

    it('scope: a holder of S1 neither sees nor changes a risk of S2', async () => {
      for (const route of routes(onS2, onS2Draft)) {
        await expectInvisibleOutsideScope(
          app,
          route,
          route.url.replace(onS2.id, uuidv7()),
          managerS1,
        );
      }
      const visible = (await http(manager).get(`/risks?siteId=${id.S1}&pageSize=100`).expect(200))
        .body as { items: RiskBody[] };
      await expectListLimitedToScope(app, `${BASE}?siteId=${id.S1}&pageSize=100`, readerS1, {
        visibleIds: visible.items.map((item) => item.id),
        hiddenIds: [onS2.id],
      });
      await expectListExcludes(app, `${BASE}?pageSize=100`, readerS1, [onS2.id]);
    });
  });
});
