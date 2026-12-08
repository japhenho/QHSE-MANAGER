import {
  PERMISSIONS,
  type PermissionKey,
  type RiskMatrixDefinition,
  type TaskAnalysisContent,
} from '@qhse/shared';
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
const {
  TASK_ANALYSIS_READ: READ,
  TASK_ANALYSIS_MANAGE: MANAGE,
  TASK_ANALYSIS_VALIDATE: VALIDATE,
} = PERMISSIONS;
const BASE = '/api/v1/task-analyses';

const labels = (text: string) => ({ fr: `DÉMO ${text}`, en: `DEMO ${text}` });

/** A square matrix: LOW below a score of `high`, HIGH (measures required) from it on. */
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

interface Blocker {
  kind: string;
}
interface AnalysisBody {
  id: string;
  number: string;
  title: string;
  team: string;
  status: string;
  site: { id: string };
  steps: number;
  hazards: number;
  content: TaskAnalysisContent;
  matrix: { versionId: string; number: number; origin: string } | null;
  blockers: Blocker[];
  copiedFrom: { id: string; number: string } | null;
  createdBy: { id: string };
  submittedBy: { id: string } | null;
  validatedBy: { id: string } | null;
  retiredAt: string | null;
  version: number;
  availableActions: string[];
  canEdit: boolean;
}

const rating = (likelihood: number | null, severity: number | null) => ({ likelihood, severity });

/** One step, one hazard: rated 4 × 4 before, `residual` after, with one measure. */
function content(
  residual = rating(1, 2),
  justification: string | null = null,
): TaskAnalysisContent {
  return {
    steps: [
      {
        id: uuidv7(),
        description: 'DÉMO Consigner la ligne',
        hazards: [
          {
            id: uuidv7(),
            description: 'DÉMO Retour de pression',
            initial: rating(4, 4),
            measures: [{ description: 'DÉMO Purge et contrôle de pression nulle' }],
            residual,
            justification,
          },
        ],
      },
    ],
  };
}

/**
 * Task analyses (lot P3-04). Tenant A: C1 ── S1, S2, with a tenant matrix (5 × 5, HIGH
 * from 9) and a matrix of its own on S2 (4 × 4, HIGH from 4); tenant B: CB ── SB, no matrix.
 */
describe('Task analyses (lot P3-04)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let adminA: Account;
  let tokenA: string;
  let tokenB: string;
  const id = {} as Record<'C1' | 'S1' | 'S2' | 'CB' | 'SB', string>;
  /** Writes and validates the analyses of the whole tenant. */
  let manager: string;
  /** Writes the analyses of S1, validates nothing. */
  let managerS1: string;
  let managerS1Account: Account;
  /** Reads and validates the analyses of S1. */
  let validatorS1: string;
  /** Writes and validates the analyses of S2. */
  let managerS2: string;
  /** Reads the analyses of S1. */
  let readerS1: string;
  /** Holds nothing. */
  let nobody: string;
  let tenantVersionId: string;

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
  ): Promise<Account> {
    counter += 1;
    return addUser(owner, adminA, `jsa-user${String(counter)}`, { permissions, scope });
  }
  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, adminA.tenantId, async () => (await owner.query<T>(sql, values)).rows);

  async function publishMatrix(token: string, definition: RiskMatrixDefinition, siteId?: string) {
    const created = (
      await http(token)
        .post('/risk-matrices', { definition, ...(siteId ? { siteId } : {}) })
        .expect(201)
    ).body as { id: string; versions: { id: string }[] };
    const versionId = created.versions[0]?.id ?? '';
    await http(token)
      .post(`/risk-matrices/${created.id}/versions/${versionId}/transitions`, {
        action: 'publish',
        version: 1,
      })
      .expect(200);
    return versionId;
  }

  async function draft(token: string, siteId: string, body: object = {}) {
    return (
      await http(token)
        .post('/task-analyses', { siteId, title: 'DÉMO Remplacement de vanne', ...body })
        .expect(201)
    ).body as AnalysisBody;
  }
  async function write(token: string, analysis: AnalysisBody, body: object) {
    return (
      await http(token)
        .patch(`/task-analyses/${analysis.id}`, { version: analysis.version, ...body })
        .expect(200)
    ).body as AnalysisBody;
  }
  const move = (token: string, analysis: AnalysisBody, action: string, reason?: string) =>
    http(token).post(`/task-analyses/${analysis.id}/transitions`, {
      action,
      version: analysis.version,
      ...(reason ? { reason } : {}),
    });
  /** A complete analysis of S1, submitted by its author. */
  async function submittedOnS1(token = managerS1): Promise<AnalysisBody> {
    const written = await write(token, await draft(token, id.S1), { content: content() });
    return (await move(token, written, 'submit').expect(200)).body as AnalysisBody;
  }
  async function validatedOnS1(): Promise<AnalysisBody> {
    return (await move(validatorS1, await submittedOnS1(), 'validate').expect(200))
      .body as AnalysisBody;
  }

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'jsa-alpha', { administrator: true });
    const adminB = await seedAccount(owner, 'jsa-bravo', { administrator: true });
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

    tenantVersionId = await publishMatrix(tokenA, matrix(5, 9));
    await publishMatrix(tokenA, matrix(4, 4), id.S2);

    const s1 = { type: 'site', id: id.S1 } as const;
    const s2 = { type: 'site', id: id.S2 } as const;
    manager = await tokenOf(await accountWith([READ, MANAGE, VALIDATE]));
    managerS1Account = await accountWith([READ, MANAGE], s1);
    managerS1 = await tokenOf(managerS1Account);
    validatorS1 = await tokenOf(await accountWith([READ, VALIDATE], s1));
    managerS2 = await tokenOf(await accountWith([READ, MANAGE, VALIDATE], s2));
    readerS1 = await tokenOf(await accountWith([READ], s1));
    nobody = await tokenOf(await accountWith([]));
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  describe('writing', () => {
    it('a manager of S1 starts a draft, numbered by the server, on S1 only', async () => {
      const analysis = await draft(managerS1, id.S1, { team: 'DÉMO Équipe maintenance' });
      expect(analysis).toMatchObject({
        status: 'DRAFT',
        team: 'DÉMO Équipe maintenance',
        site: { id: id.S1 },
        content: { steps: [] },
        blockers: [{ kind: 'no_step' }],
        matrix: { versionId: tenantVersionId, origin: 'tenant' },
        copiedFrom: null,
        canEdit: true,
        // Nothing to submit while something is missing.
        availableActions: [],
      });
      expect(analysis.number).toMatch(/^JSA-\d{4}$/);
      const elsewhere = await http(managerS1)
        .post('/task-analyses', { siteId: id.S2, title: 'DÉMO x' })
        .expect(404);
      expect(elsewhere.body).toMatchObject({ code: 'NOT_FOUND' });
      const options = (await http(managerS1).get('/task-analyses/options').expect(200)).body as {
        sites: { id: string }[];
      };
      expect(options.sites.map((item) => item.id)).toEqual([id.S1]);
    });

    it('a retried creation gives the same draft back; another author gets id_taken', async () => {
      const clientId = uuidv7();
      const first = await draft(managerS1, id.S1, { id: clientId });
      const again = await draft(managerS1, id.S1, { id: clientId });
      expect(again).toMatchObject({ id: first.id, number: first.number });
      const taken = await http(manager)
        .post('/task-analyses', { id: clientId, siteId: id.S1, title: 'DÉMO x' })
        .expect(409);
      expect(reasonOf(taken.body)).toBe('id_taken');
    });

    it('blockers follow the content; a residual level demanding measures needs a justification', async () => {
      const analysis = await draft(managerS1, id.S1);
      // Residual 3 × 3 = 9: HIGH on the tenant matrix.
      const unjustified = await write(managerS1, analysis, { content: content(rating(3, 3)) });
      expect(unjustified).toMatchObject({ steps: 1, hazards: 1, availableActions: [] });
      expect(unjustified.blockers).toEqual([{ kind: 'justification', step: 1, hazard: 1 }]);
      const refused = await move(managerS1, unjustified, 'submit').expect(409);
      expect(reasonOf(refused.body)).toBe('blockers');
      const unrated = await write(managerS1, unjustified, {
        content: content(rating(null, 2)),
      });
      expect(unrated.blockers).toEqual([{ kind: 'rating', step: 1, hazard: 1, which: 'residual' }]);
      const justified = await write(managerS1, unrated, {
        content: content(rating(3, 3), 'DÉMO Travail sous surveillance permanente'),
      });
      expect(justified).toMatchObject({ blockers: [], availableActions: ['submit'] });
    });

    it('a change needs the version read; a sent level or an unknown field is refused', async () => {
      const analysis = await draft(managerS1, id.S1);
      const stale = await http(managerS1)
        .patch(`/task-analyses/${analysis.id}`, { version: analysis.version + 1, title: 'DÉMO y' })
        .expect(409);
      expect(reasonOf(stale.body)).toBe('stale_version');
      const withLevel = content();
      await http(managerS1)
        .patch(`/task-analyses/${analysis.id}`, {
          version: analysis.version,
          content: {
            steps: withLevel.steps.map((step) => ({
              ...step,
              hazards: step.hazards.map((hazard) => ({ ...hazard, level: 'LOW' })),
            })),
          },
        })
        .expect(400);
    });

    it('a draft on a site with its own matrix is rated on it', async () => {
      const analysis = await draft(managerS2, id.S2);
      expect(analysis.matrix).toMatchObject({ origin: 'site' });
      // 2 × 2 = 4: HIGH on the S2 matrix, LOW on the tenant one.
      const written = await write(managerS2, analysis, { content: content(rating(2, 2)) });
      expect(written.blockers).toEqual([{ kind: 'justification', step: 1, hazard: 1 }]);
    });

    it('without a published matrix on the site, nothing is submitted', async () => {
      const analysis = (
        await http(tokenB)
          .post('/task-analyses', { siteId: id.SB, title: 'DÉMO Sans matrice' })
          .expect(201)
      ).body as AnalysisBody;
      const written = (
        await http(tokenB)
          .patch(`/task-analyses/${analysis.id}`, { version: analysis.version, content: content() })
          .expect(200)
      ).body as AnalysisBody;
      expect(written).toMatchObject({ matrix: null, blockers: [{ kind: 'no_matrix' }] });
      const refused = await http(tokenB)
        .post(`/task-analyses/${analysis.id}/transitions`, {
          action: 'submit',
          version: written.version,
        })
        .expect(409);
      expect(reasonOf(refused.body)).toBe('blockers');
    });
  });

  describe('workflow', () => {
    it('submission fixes the matrix version; a submitted analysis is no longer edited', async () => {
      const submitted = await submittedOnS1();
      expect(submitted).toMatchObject({
        status: 'SUBMITTED',
        matrix: { versionId: tenantVersionId },
        submittedBy: { id: managerS1Account.userId },
        canEdit: false,
        availableActions: [],
      });
      const refused = await http(managerS1)
        .patch(`/task-analyses/${submitted.id}`, { version: submitted.version, title: 'DÉMO z' })
        .expect(409);
      expect(reasonOf(refused.body)).toBe('not_editable');
    });

    it('a validator of the site returns it with a reason: the draft follows the matrix again', async () => {
      const submitted = await submittedOnS1();
      const withoutReason = await move(validatorS1, submitted, 'return').expect(400);
      expect(reasonOf(withoutReason.body)).toBe('reason_required');
      const returned = (
        await move(
          validatorS1,
          submitted,
          'return',
          'DÉMO Étape de consignation incomplète',
        ).expect(200)
      ).body as AnalysisBody;
      expect(returned).toMatchObject({
        status: 'DRAFT',
        submittedBy: null,
        canEdit: false,
        availableActions: [],
      });
      const asAuthor = (await http(managerS1).get(`/task-analyses/${submitted.id}`).expect(200))
        .body as AnalysisBody;
      expect(asAuthor).toMatchObject({ canEdit: true, availableActions: ['submit'] });
      const history = (
        await http(readerS1).get(`/task-analyses/${submitted.id}/history`).expect(200)
      ).body as { action: string; reason: string | null }[];
      expect(history.at(-1)).toMatchObject({
        action: 'task_analysis.returned',
        reason: 'DÉMO Étape de consignation incomplète',
      });
    });

    it('neither the author nor the submitter validates (service and database)', async () => {
      const submitted = await submittedOnS1(manager);
      expect(submitted.availableActions).toEqual(['return']);
      const refused = await move(manager, submitted, 'validate').expect(403);
      expect(reasonOf(refused.body)).toBe('separation_of_duties');
      expect(
        await sqlState(() =>
          sqlA(
            `UPDATE task_analyses SET status = 'VALIDATED', validated_at = now(), validated_by = created_by
             WHERE id = $1`,
            [submitted.id],
          ),
        ),
      ).toBe('23514');
      const validated = (await move(validatorS1, submitted, 'validate').expect(200))
        .body as AnalysisBody;
      expect(validated).toMatchObject({ status: 'VALIDATED', availableActions: [] });
    });

    it('a validated analysis is retired with a reason, then changes no more', async () => {
      const validated = await validatedOnS1();
      const asManager = (await http(managerS1).get(`/task-analyses/${validated.id}`).expect(200))
        .body as AnalysisBody;
      expect(asManager.availableActions).toEqual(['retire']);
      expect(reasonOf((await move(managerS1, validated, 'retire').expect(400)).body)).toBe(
        'reason_required',
      );
      const retired = (
        await move(managerS1, validated, 'retire', 'DÉMO Mode opératoire remplacé').expect(200)
      ).body as AnalysisBody;
      expect(retired).toMatchObject({ status: 'RETIRED', availableActions: [], canEdit: false });
      expect(retired.retiredAt).not.toBeNull();
      expect(reasonOf((await move(managerS1, retired, 'retire', 'DÉMO x').expect(409)).body)).toBe(
        'transition_not_allowed',
      );
      const history = (
        await http(readerS1).get(`/task-analyses/${validated.id}/history`).expect(200)
      ).body as { action: string }[];
      expect(history.map((entry) => entry.action)).toEqual([
        'task_analysis.created',
        'task_analysis.updated',
        'task_analysis.submitted',
        'task_analysis.validated',
        'task_analysis.retired',
      ]);
    });

    it('the database refuses what the API refuses', async () => {
      const validated = await validatedOnS1();
      const empty = await draft(managerS1, id.S1);
      const refused = async (sql: string, values: unknown[]) =>
        expect(await sqlState(() => sqlA(sql, values))).toBe('23514');
      // A validated analysis is not edited, and nothing is deleted.
      await refused(`UPDATE task_analyses SET title = 'x' WHERE id = $1`, [validated.id]);
      await refused(`DELETE FROM task_analyses WHERE id = $1`, [empty.id]);
      // The number and the site never change.
      await refused(`UPDATE task_analyses SET number = 'JSA-9999' WHERE id = $1`, [empty.id]);
      // An analysis with something missing is not submitted.
      await refused(
        `UPDATE task_analyses SET status = 'SUBMITTED', matrix_version_id = $2,
           submitted_at = now(), submitted_by = created_by WHERE id = $1`,
        [empty.id, tenantVersionId],
      );
      // An analysis starts as a draft.
      await refused(
        `INSERT INTO task_analyses (id, tenant_id, number, site_id, title, content, status, created_by)
         VALUES ($1, $2, 'JSA-9998', $3, 'x', '{"steps":[]}', 'VALIDATED', $4)`,
        [uuidv7(), adminA.tenantId, id.S1, adminA.userId],
      );
    });
  });

  describe('copy', () => {
    it('a new draft starts from a validated analysis: its content, never its status', async () => {
      const validated = await validatedOnS1();
      const copy = await draft(managerS1, id.S1, {
        title: 'DÉMO Remplacement de vanne (révision)',
        copyOf: validated.id,
      });
      expect(copy).toMatchObject({
        status: 'DRAFT',
        content: validated.content,
        copiedFrom: { id: validated.id, number: validated.number },
        blockers: [],
        availableActions: ['submit'],
      });
      expect(copy.number).not.toBe(validated.number);
      const options = (await http(managerS1).get('/task-analyses/options').expect(200)).body as {
        copySources: { id: string }[];
      };
      expect(options.copySources.map((item) => item.id)).toContain(validated.id);
    });

    it('a draft is not copied; an analysis the caller does not see is unknown', async () => {
      const notValidated = await draft(managerS1, id.S1);
      const refused = await http(managerS1)
        .post('/task-analyses', { siteId: id.S1, title: 'DÉMO x', copyOf: notValidated.id })
        .expect(409);
      expect(reasonOf(refused.body)).toBe('not_copyable');
      const onS2 = await draft(managerS2, id.S2);
      await http(managerS1)
        .post('/task-analyses', { siteId: id.S1, title: 'DÉMO x', copyOf: onS2.id })
        .expect(404);
    });
  });

  describe('isolation and permissions', () => {
    let onS1: AnalysisBody;
    let onS2: AnalysisBody;

    beforeAll(async () => {
      onS1 = await submittedOnS1();
      onS2 = await draft(managerS2, id.S2);
    });

    const routes = (analysis: AnalysisBody): EndpointCase[] => [
      { method: 'get', url: `${BASE}/${analysis.id}` },
      { method: 'get', url: `${BASE}/${analysis.id}/history` },
      {
        method: 'patch',
        url: `${BASE}/${analysis.id}`,
        body: { version: analysis.version, title: 'DÉMO x' },
      },
      {
        method: 'post',
        url: `${BASE}/${analysis.id}/transitions`,
        body: { action: 'validate', version: analysis.version },
      },
    ];

    it('CC-2: task analysis routes need task-analysis:read, :manage or :validate', async () => {
      const creation: EndpointCase = {
        method: 'post',
        url: BASE,
        body: { siteId: id.S1, title: 'DÉMO x' },
      };
      const all: EndpointCase[] = [
        { method: 'get', url: BASE },
        { method: 'get', url: `${BASE}/options` },
        creation,
        ...routes(onS1),
      ];
      for (const route of all) await expectPermissionRequired(app, route, nobody);
      // Reading allows neither writing nor starting an analysis.
      for (const route of [
        { method: 'get' as const, url: `${BASE}/options` },
        creation,
        ...routes(onS1).filter((route) => route.method === 'patch'),
      ]) {
        await expectPermissionRequired(app, route, readerS1);
      }
      // Validating is a transition: a reader reaches it, the state machine refuses.
      const refused = await move(readerS1, onS1, 'validate').expect(403);
      expect(reasonOf(refused.body)).toBe('transition_forbidden');
    });

    it('CC-1: a user of another tenant gets the answer of an unknown analysis', async () => {
      for (const route of routes(onS1)) {
        await expectInvisibleAcrossTenants(
          app,
          route,
          route.url.replace(onS1.id, uuidv7()),
          tokenB,
        );
      }
      await expectListExcludes(app, BASE, tokenB, [onS1.id, onS2.id]);
      await http(tokenB).post('/task-analyses', { siteId: id.S1, title: 'DÉMO x' }).expect(404);
      await http(tokenB)
        .post('/task-analyses', { siteId: id.SB, title: 'DÉMO x', copyOf: onS1.id })
        .expect(404);
    });

    it('scope: a holder of S1 neither sees nor changes an analysis of S2', async () => {
      for (const route of routes(onS2)) {
        await expectInvisibleOutsideScope(
          app,
          route,
          route.url.replace(onS2.id, uuidv7()),
          managerS1,
        );
      }
      const visible = (
        await http(manager).get(`/task-analyses?siteId=${id.S1}&pageSize=100`).expect(200)
      ).body as { items: AnalysisBody[] };
      await expectListLimitedToScope(app, `${BASE}?siteId=${id.S1}&pageSize=100`, readerS1, {
        visibleIds: visible.items.map((item) => item.id),
        hiddenIds: [onS2.id],
      });
      await expectListExcludes(app, `${BASE}?pageSize=100`, readerS1, [onS2.id]);
    });
  });
});
