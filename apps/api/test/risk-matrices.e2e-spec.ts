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
const { RISK_MATRIX_READ: READ, RISK_MATRIX_MANAGE: MANAGE } = PERMISSIONS;
const BASE = '/api/v1/risk-matrices';
const LEVELS = ['LOW', 'MEDIUM', 'HIGH', 'EXTREME'] as const;

const labels = (text: string) => ({ fr: `DÉMO ${text}`, en: `DEMO ${text}` });

/** A complete square matrix: the level grows with likelihood × severity. */
function complete(size: number, tag = ''): RiskMatrixDefinition {
  return {
    likelihood: Array.from({ length: size }, (_, i) => ({ labels: labels(`P${i + 1}${tag}`) })),
    severity: Array.from({ length: size }, (_, i) => ({ labels: labels(`G${i + 1}`) })),
    levels: [
      { code: 'LOW', labels: labels('faible'), color: 'green', requiresMeasures: false },
      { code: 'MEDIUM', labels: labels('moyen'), color: 'yellow', requiresMeasures: false },
      { code: 'HIGH', labels: labels('élevé'), color: 'orange', requiresMeasures: true },
      { code: 'EXTREME', labels: labels('extrême'), color: 'red', requiresMeasures: true },
    ],
    grid: Array.from({ length: size }, (_, l) =>
      Array.from({ length: size }, (_, s) => {
        const ratio = ((l + 1) * (s + 1)) / (size * size);
        return LEVELS[ratio <= 0.2 ? 0 : ratio <= 0.4 ? 1 : ratio <= 0.65 ? 2 : 3];
      }),
    ),
  };
}

/** The same matrix with two open cells and an English label missing. */
function incomplete(size: number): RiskMatrixDefinition {
  const definition = complete(size);
  definition.grid = definition.grid.map((row, l) =>
    row.map((cell, s) =>
      (l === 0 && s === size - 1) || (l === size - 1 && s === 0) ? null : cell,
    ),
  );
  definition.severity = definition.severity.map((step, s) =>
    s === 1 ? { labels: { ...step.labels, en: '' } } : step,
  );
  return definition;
}

interface VersionRef {
  id: string;
  number: number;
}
interface MatrixBody {
  id: string;
  site: { id: string; name: string } | null;
  published: (VersionRef & { publishedAt: string }) | null;
  draft: VersionRef | null;
  canManage: boolean;
  versions: (VersionRef & { status: string; createdBy: string | null })[];
}
interface VersionBody extends VersionRef {
  matrixId: string;
  status: string;
  definition: RiskMatrixDefinition;
  gaps: unknown[];
  version: number;
  availableActions: string[];
  canEdit: boolean;
  publishedAt: string | null;
  retiredAt: string | null;
}
interface HistoryBody {
  action: string;
  versionNumber: number | null;
  fromStatus: string | null;
  toStatus: string | null;
  reason: string | null;
}

/**
 * Risk matrices, configurable and versioned (lot P2-08).
 * Tenant A: C1 ── S1, S2; tenant B: CB ── SB.
 */
describe('Risk matrices (lot P2-08)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let adminA: Account;
  let tokenA: string;
  let tokenB: string;
  const id = {} as Record<'C1' | 'S1' | 'S2' | 'CB' | 'SB', string>;
  /** Manages the matrices of the whole tenant. */
  let tenantManager: string;
  /** Manages the matrices of S1. */
  let managerS1: string;
  /** Manages the matrices of S2. */
  let managerS2: string;
  /** Reads the matrices of S1 (and the tenant's). */
  let readerS1: string;
  /** Holds nothing. */
  let nobody: string;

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
    permissions?: readonly PermissionKey[],
    scope?: { type: 'company' | 'site'; id: string },
  ): Promise<Account> {
    counter += 1;
    return addUser(owner, adminA, `matrix-user${String(counter)}`, { permissions, scope });
  }

  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, adminA.tenantId, async () => (await owner.query<T>(sql, values)).rows);

  async function createMatrix(
    token: string,
    definition: RiskMatrixDefinition,
    siteId?: string,
  ): Promise<MatrixBody> {
    return (
      await http(token)
        .post('/risk-matrices', { definition, ...(siteId ? { siteId } : {}) })
        .expect(201)
    ).body as MatrixBody;
  }
  const versionOf = async (token: string, matrixId: string, versionId: string) =>
    (await http(token).get(`/risk-matrices/${matrixId}/versions/${versionId}`).expect(200))
      .body as VersionBody;
  async function draftOf(token: string, matrix: MatrixBody): Promise<VersionBody> {
    const ref = matrix.draft ?? matrix.versions.find((version) => version.status === 'DRAFT');
    if (!ref) throw new Error('no draft');
    return versionOf(token, matrix.id, ref.id);
  }
  async function move(
    token: string,
    version: VersionBody,
    action: string,
    reason?: string,
  ): Promise<VersionBody> {
    return (
      await http(token)
        .post(`/risk-matrices/${version.matrixId}/versions/${version.id}/transitions`, {
          action,
          version: version.version,
          ...(reason ? { reason } : {}),
        })
        .expect(200)
    ).body as VersionBody;
  }
  /** A matrix of S2 with a published version, created by the manager of S2. */
  async function publishedOnS2(): Promise<{ matrix: MatrixBody; version: VersionBody }> {
    const existing = (await http(managerS2).get('/risk-matrices?level=site').expect(200)).body as {
      items: MatrixBody[];
    };
    const found = existing.items.find((item) => item.site?.id === id.S2);
    const matrix = found
      ? ((await http(managerS2).get(`/risk-matrices/${found.id}`).expect(200)).body as MatrixBody)
      : await createMatrix(managerS2, complete(5, '-S2'), id.S2);
    const draft = matrix.draft && (await draftOf(managerS2, matrix));
    const version = draft
      ? await move(managerS2, draft, 'publish')
      : await versionOf(managerS2, matrix.id, matrix.published?.id ?? '');
    return { matrix, version };
  }

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'matrix-alpha', { administrator: true });
    const adminB = await seedAccount(owner, 'matrix-bravo', { administrator: true });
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

    const s1 = { type: 'site', id: id.S1 } as const;
    const s2 = { type: 'site', id: id.S2 } as const;
    tenantManager = await tokenOf(await accountWith([READ, MANAGE]));
    managerS1 = await tokenOf(await accountWith([READ, MANAGE], s1));
    managerS2 = await tokenOf(await accountWith([READ, MANAGE], s2));
    readerS1 = await tokenOf(await accountWith([READ], s1));
    nobody = await tokenOf(await accountWith([]));
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  // ------------------------------------------------------------ creation

  describe('creation', () => {
    let tenantMatrix: MatrixBody;

    it('a manager of the whole tenant creates the tenant matrix, with draft v1', async () => {
      tenantMatrix = await createMatrix(tenantManager, complete(5));
      expect(tenantMatrix).toMatchObject({
        site: null,
        published: null,
        draft: { number: 1 },
        canManage: true,
      });
      expect(tenantMatrix.versions.map((version) => [version.number, version.status])).toEqual([
        [1, 'DRAFT'],
      ]);
      const draft = await draftOf(tenantManager, tenantMatrix);
      expect(draft).toMatchObject({ status: 'DRAFT', gaps: [], canEdit: true });
      expect(draft.availableActions).toEqual(['publish']);
      expect(draft.definition.grid).toHaveLength(5);
    });

    it('one matrix per place: a second one for the tenant is refused', async () => {
      const again = await http(tenantManager)
        .post('/risk-matrices', { definition: complete(4) })
        .expect(409);
      expect(reasonOf(again.body)).toBe('matrix_exists');
      expect(again.body.details.matrixId).toBe(tenantMatrix.id);
      // The database refuses it too, whoever writes.
      expect(
        await sqlState(() =>
          sqlA(
            `INSERT INTO risk_matrices (id, tenant_id, site_id, created_by)
             VALUES ($1, $2, NULL, $3)`,
            [uuidv7(), adminA.tenantId, adminA.userId],
          ),
        ),
      ).toBe('23505');
    });

    it('the tenant matrix needs the permission on the whole tenant', async () => {
      const refused = await http(managerS1)
        .post('/risk-matrices', { definition: complete(4) })
        .expect(403);
      expect(reasonOf(refused.body)).toBe('outside_scope');
    });

    it('a manager of S1 creates the matrix of S1, not of S2', async () => {
      const ofS1 = await createMatrix(managerS1, incomplete(4), id.S1);
      expect(ofS1).toMatchObject({ site: { id: id.S1 }, canManage: true });
      const ofS2 = await http(managerS1)
        .post('/risk-matrices', { definition: complete(4), siteId: id.S2 })
        .expect(404);
      expect(ofS2.body).toMatchObject({ code: 'NOT_FOUND' });
    });

    it('offers the places still without a matrix, within the caller’s scope', async () => {
      const ofTenant = (await http(tenantManager).get('/risk-matrices/places').expect(200)).body;
      expect(ofTenant).toEqual({
        tenant: false,
        sites: [{ id: id.S2, name: 'Site S2', companyName: 'Company C1', timeZone: SITE.timeZone }],
      });
      expect((await http(managerS1).get('/risk-matrices/places').expect(200)).body).toEqual({
        tenant: false,
        sites: [],
      });
    });

    it('a retried creation gives the same matrix back; another author gets id_taken', async () => {
      const clientId = uuidv7();
      const first = await createMatrix(managerS2, complete(4, '-retry'), id.S2);
      const body = { id: clientId, definition: complete(4), siteId: id.S2 };
      // S2 now has a matrix: a new identifier for the same place is refused…
      expect(reasonOf((await http(managerS2).post('/risk-matrices', body).expect(409)).body)).toBe(
        'matrix_exists',
      );
      // …while the identifier of the existing matrix, by its author, answers it again.
      const replay = await http(managerS2)
        .post('/risk-matrices', { ...body, id: first.id })
        .expect(201);
      expect((replay.body as MatrixBody).id).toBe(first.id);
      const stolen = await http(tenantManager)
        .post('/risk-matrices', { ...body, id: first.id })
        .expect(409);
      expect(reasonOf(stolen.body)).toBe('id_taken');
    });
  });

  // ------------------------------------------------------------ publication

  describe('publication', () => {
    let matrix: MatrixBody;

    beforeAll(async () => {
      const list = (await http(managerS1).get('/risk-matrices?level=site').expect(200)).body as {
        items: MatrixBody[];
      };
      const found = list.items.find((item) => item.site?.id === id.S1);
      if (!found) throw new Error('no matrix on S1');
      matrix = (await http(managerS1).get(`/risk-matrices/${found.id}`).expect(200))
        .body as MatrixBody;
    });

    it('an incomplete 4 × 4 draft is not offered for publication, and refused with its gaps', async () => {
      const draft = await draftOf(managerS1, matrix);
      expect(draft.availableActions).toEqual([]);
      expect(draft.gaps).toEqual([
        { kind: 'label', part: 'severity', rank: 2, locale: 'en' },
        { kind: 'cell', likelihood: 1, severity: 4 },
        { kind: 'cell', likelihood: 4, severity: 1 },
      ]);
      const refused = await http(managerS1)
        .post(`/risk-matrices/${matrix.id}/versions/${draft.id}/transitions`, {
          action: 'publish',
          version: draft.version,
        })
        .expect(409);
      expect(reasonOf(refused.body)).toBe('matrix_incomplete');
      expect(refused.body.details.gaps).toHaveLength(3);
    });

    it('completing the draft needs the version read; then it is published', async () => {
      const draft = await draftOf(managerS1, matrix);
      const stale = await http(managerS1)
        .patch(`/risk-matrices/${matrix.id}/versions/${draft.id}`, {
          version: draft.version + 1,
          definition: complete(4),
        })
        .expect(409);
      expect(reasonOf(stale.body)).toBe('stale_version');

      const edited = (
        await http(managerS1)
          .patch(`/risk-matrices/${matrix.id}/versions/${draft.id}`, {
            version: draft.version,
            definition: complete(4),
          })
          .expect(200)
      ).body as VersionBody;
      expect(edited).toMatchObject({ gaps: [], availableActions: ['publish'] });
      expect(edited.version).toBe(draft.version + 1);

      const published = await move(managerS1, edited, 'publish');
      expect(published).toMatchObject({ status: 'PUBLISHED', canEdit: false, gaps: [] });
      expect(published.publishedAt).not.toBeNull();
      expect(published.availableActions).toEqual(['retire']);
    });

    it('a published version is immutable: the API and the database refuse a change', async () => {
      const current = (await http(managerS1).get(`/risk-matrices/${matrix.id}`).expect(200))
        .body as MatrixBody;
      const published = await versionOf(managerS1, matrix.id, current.published?.id ?? '');
      const refused = await http(managerS1)
        .patch(`/risk-matrices/${matrix.id}/versions/${published.id}`, {
          version: published.version,
          definition: complete(4, '-changed'),
        })
        .expect(409);
      expect(reasonOf(refused.body)).toBe('not_draft');
      expect(
        await sqlState(() =>
          sqlA(`UPDATE risk_matrix_versions SET definition = '{}'::jsonb WHERE id = $1`, [
            published.id,
          ]),
        ),
      ).toBe('42501');
      expect(
        await sqlState(() =>
          sqlA(`UPDATE risk_matrix_versions SET status = 'DRAFT' WHERE id = $1`, [published.id]),
        ),
      ).toBe('42501');
    });

    it('nothing is ever deleted, and a version is created as a draft only', async () => {
      expect(
        await sqlState(() =>
          sqlA(`DELETE FROM risk_matrix_versions WHERE matrix_id = $1`, [matrix.id]),
        ),
      ).toBe('42501');
      expect(
        await sqlState(() => sqlA(`DELETE FROM risk_matrices WHERE id = $1`, [matrix.id])),
      ).toBe('42501');
      expect(
        await sqlState(() =>
          sqlA(
            `INSERT INTO risk_matrix_versions
               (id, tenant_id, matrix_id, number, status, definition, created_by, published_at, published_by)
             VALUES ($1, $2, $3, 99, 'PUBLISHED', '{}'::jsonb, $4, now(), $4)`,
            [uuidv7(), adminA.tenantId, matrix.id, adminA.userId],
          ),
        ),
      ).toBe('42501');
    });

    it('the database refuses to publish a grid with an open cell', async () => {
      const draft = (await http(managerS1).post(`/risk-matrices/${matrix.id}/versions`).expect(201))
        .body as VersionBody;
      await http(managerS1)
        .patch(`/risk-matrices/${matrix.id}/versions/${draft.id}`, {
          version: draft.version,
          definition: incomplete(4),
        })
        .expect(200);
      expect(
        await sqlState(() =>
          sqlA(
            `UPDATE risk_matrix_versions
                SET status = 'PUBLISHED', published_at = now(), published_by = $2
              WHERE id = $1`,
            [draft.id, adminA.userId],
          ),
        ),
      ).toBe('23514');
    });
  });

  // ------------------------------------------------------------ versions

  describe('versions', () => {
    let matrix: MatrixBody;
    let v1: VersionBody;

    beforeAll(async () => {
      const list = (await http(tenantManager).get('/risk-matrices?level=tenant').expect(200))
        .body as { items: MatrixBody[] };
      matrix = (
        await http(tenantManager)
          .get(`/risk-matrices/${list.items[0]?.id ?? ''}`)
          .expect(200)
      ).body as MatrixBody;
      v1 = await move(tenantManager, await draftOf(tenantManager, matrix), 'publish');
    });

    it('a new draft copies the published version; only one draft at a time', async () => {
      const v2 = (
        await http(tenantManager).post(`/risk-matrices/${matrix.id}/versions`).expect(201)
      ).body as VersionBody;
      expect(v2).toMatchObject({ number: 2, status: 'DRAFT', canEdit: true });
      expect(v2.definition).toEqual(v1.definition);
      const again = await http(tenantManager)
        .post(`/risk-matrices/${matrix.id}/versions`)
        .expect(409);
      expect(reasonOf(again.body)).toBe('draft_exists');
    });

    it('publishing v2 retires v1, which keeps its content; one published version at a time', async () => {
      const fresh = (await http(tenantManager).get(`/risk-matrices/${matrix.id}`).expect(200))
        .body as MatrixBody;
      const v2 = await draftOf(tenantManager, fresh);
      const edited = (
        await http(tenantManager)
          .patch(`/risk-matrices/${matrix.id}/versions/${v2.id}`, {
            version: v2.version,
            definition: complete(4, '-v2'),
          })
          .expect(200)
      ).body as VersionBody;
      await move(tenantManager, edited, 'publish');

      const after = (await http(tenantManager).get(`/risk-matrices/${matrix.id}`).expect(200))
        .body as MatrixBody;
      expect(after.versions.map((version) => [version.number, version.status])).toEqual([
        [2, 'PUBLISHED'],
        [1, 'RETIRED'],
      ]);
      expect(after.published?.number).toBe(2);
      const old = await versionOf(tenantManager, matrix.id, v1.id);
      expect(old).toMatchObject({ status: 'RETIRED', availableActions: [], canEdit: false });
      expect(old.definition).toEqual(v1.definition);
      expect(old.definition.grid).toHaveLength(5);
    });

    it('the history tells each step, read from the audit log', async () => {
      const history = (
        await http(tenantManager).get(`/risk-matrices/${matrix.id}/history`).expect(200)
      ).body as HistoryBody[];
      expect(
        history.map((entry) => [
          entry.action,
          entry.versionNumber,
          entry.fromStatus,
          entry.toStatus,
        ]),
      ).toEqual([
        ['risk_matrix.created', 1, null, null],
        ['risk_matrix.version_published', 1, 'DRAFT', 'PUBLISHED'],
        ['risk_matrix.draft_created', 2, null, null],
        ['risk_matrix.draft_updated', 2, null, null],
        ['risk_matrix.version_retired', 1, 'PUBLISHED', 'RETIRED'],
        ['risk_matrix.version_published', 2, 'DRAFT', 'PUBLISHED'],
      ]);
    });

    it('retiring needs a reason; afterwards nothing is published until a new version', async () => {
      const fresh = (await http(tenantManager).get(`/risk-matrices/${matrix.id}`).expect(200))
        .body as MatrixBody;
      const v2 = await versionOf(tenantManager, matrix.id, fresh.published?.id ?? '');
      const missing = await http(tenantManager)
        .post(`/risk-matrices/${matrix.id}/versions/${v2.id}/transitions`, {
          action: 'retire',
          version: v2.version,
        })
        .expect(400);
      expect(reasonOf(missing.body)).toBe('reason_required');
      const retired = await move(tenantManager, v2, 'retire', 'DÉMO Matrice remplacée par site');
      expect(retired.status).toBe('RETIRED');
      const after = (await http(tenantManager).get(`/risk-matrices/${matrix.id}`).expect(200))
        .body as MatrixBody;
      expect(after.published).toBeNull();
      const history = (
        await http(tenantManager).get(`/risk-matrices/${matrix.id}/history`).expect(200)
      ).body as HistoryBody[];
      expect(history.at(-1)).toMatchObject({
        action: 'risk_matrix.version_retired',
        versionNumber: 2,
        reason: 'DÉMO Matrice remplacée par site',
      });

      // A new draft copies the latest version, and can be published again.
      const v3 = (
        await http(tenantManager).post(`/risk-matrices/${matrix.id}/versions`).expect(201)
      ).body as VersionBody;
      expect(v3.number).toBe(3);
      expect(v3.definition).toEqual(retired.definition);
      await move(tenantManager, v3, 'publish');
    });
  });

  // ------------------------------------------------------------ resolution

  describe('resolution on a site', () => {
    it('the site version wins; elsewhere the tenant version applies', async () => {
      const onS1 = (await http(readerS1).get(`/risk-matrices/resolved?siteId=${id.S1}`).expect(200))
        .body as { origin: string; version: VersionBody };
      expect(onS1.origin).toBe('site');
      expect(onS1.version.definition.grid).toHaveLength(4);

      // S2's matrix exists but has no published version yet: the tenant's applies.
      const list = (await http(managerS2).get('/risk-matrices?level=site').expect(200)).body as {
        items: MatrixBody[];
      };
      const ofS2 = list.items.find((item) => item.site?.id === id.S2);
      expect(ofS2?.published).toBeNull();
      const onS2 = (
        await http(managerS2).get(`/risk-matrices/resolved?siteId=${id.S2}`).expect(200)
      ).body as { origin: string; version: VersionBody };
      expect(onS2.origin).toBe('tenant');
      expect(onS2.version.number).toBe(3);

      const { version } = await publishedOnS2();
      const now = (await http(managerS2).get(`/risk-matrices/resolved?siteId=${id.S2}`).expect(200))
        .body as { origin: string; version: VersionBody };
      expect(now).toMatchObject({ origin: 'site', version: { id: version.id } });
    });

    it('a retired site version falls back to the tenant one', async () => {
      const { version } = await publishedOnS2();
      await move(managerS2, version, 'retire', 'DÉMO Retour à la matrice de l’entreprise');
      const onS2 = (
        await http(managerS2).get(`/risk-matrices/resolved?siteId=${id.S2}`).expect(200)
      ).body as { origin: string };
      expect(onS2.origin).toBe('tenant');
    });

    it('with nothing published anywhere, nothing applies', async () => {
      const admin = await seedAccount(owner, 'matrix-delta', { administrator: true });
      const token = await tokenOf(admin);
      const company = (await http(token).post('/companies', { code: 'CD', name: 'CD' }).expect(201))
        .body.id as string;
      const site = (
        await http(token)
          .post('/sites', { companyId: company, code: 'SD', name: 'SD', ...SITE })
          .expect(201)
      ).body.id as string;
      expect(
        (await http(token).get(`/risk-matrices/resolved?siteId=${site}`).expect(200)).body,
      ).toEqual({ origin: null, version: null });
    });
  });

  // ------------------------------------------------------------ readers

  describe('readers', () => {
    it('a reader of S1 sees the tenant matrix and S1’s, edits nothing', async () => {
      const all = (await http(tenantManager).get('/risk-matrices').expect(200)).body as {
        items: MatrixBody[];
      };
      const ofS2 = all.items.find((item) => item.site?.id === id.S2);
      const visible = all.items.filter((item) => item.site?.id !== id.S2).map((item) => item.id);
      await expectListLimitedToScope(app, `${BASE}`, readerS1, {
        visibleIds: visible,
        hiddenIds: [ofS2?.id ?? ''],
      });
      const mine = (await http(readerS1).get('/risk-matrices').expect(200)).body as {
        items: MatrixBody[];
      };
      expect(mine.items.every((item) => !item.canManage)).toBe(true);
      expect(mine.items[0]?.site).toBeNull();

      const ofS1 = mine.items.find((item) => item.site?.id === id.S1);
      const matrix = (
        await http(readerS1)
          .get(`/risk-matrices/${ofS1?.id ?? ''}`)
          .expect(200)
      ).body as MatrixBody;
      const published = await versionOf(readerS1, matrix.id, matrix.published?.id ?? '');
      expect(published).toMatchObject({ canEdit: false, availableActions: [] });
      await http(readerS1)
        .post(`/risk-matrices/${matrix.id}/versions/${published.id}/transitions`, {
          action: 'retire',
          version: published.version,
          reason: 'x',
        })
        .expect(403);
    });

    it('a manager of S1 reads the tenant matrix but cannot change it', async () => {
      const list = (await http(managerS1).get('/risk-matrices?level=tenant').expect(200)).body as {
        items: MatrixBody[];
      };
      const tenantMatrix = list.items[0];
      expect(tenantMatrix?.canManage).toBe(false);
      const refused = await http(managerS1)
        .post(`/risk-matrices/${tenantMatrix?.id ?? ''}/versions`)
        .expect(403);
      expect(refused.body).toMatchObject({ code: 'FORBIDDEN' });
      const version = await versionOf(
        managerS1,
        tenantMatrix?.id ?? '',
        tenantMatrix?.published?.id ?? '',
      );
      expect(version.availableActions).toEqual([]);
      await http(managerS1)
        .post(`/risk-matrices/${version.matrixId}/versions/${version.id}/transitions`, {
          action: 'retire',
          version: version.version,
          reason: 'x',
        })
        .expect(403);
    });
  });

  // ------------------------------------------------------------ CC-1 / CC-2 / scope

  describe('isolation and permissions', () => {
    let onS1: MatrixBody;
    let onS1Version: VersionBody;
    let onS2: MatrixBody;
    let onS2Version: VersionBody;

    beforeAll(async () => {
      const all = (await http(tenantManager).get('/risk-matrices?level=site').expect(200)).body as {
        items: MatrixBody[];
      };
      const find = async (siteId: string) => {
        const item = all.items.find((entry) => entry.site?.id === siteId);
        return (
          await http(tenantManager)
            .get(`/risk-matrices/${item?.id ?? ''}`)
            .expect(200)
        ).body as MatrixBody;
      };
      onS1 = await find(id.S1);
      onS2 = await find(id.S2);
      onS1Version = await versionOf(tenantManager, onS1.id, onS1.versions[0]?.id ?? '');
      onS2Version = await versionOf(tenantManager, onS2.id, onS2.versions[0]?.id ?? '');
    });

    const routes = (matrix: MatrixBody, version: VersionBody): EndpointCase[] => [
      { method: 'get', url: `${BASE}/${matrix.id}` },
      { method: 'get', url: `${BASE}/${matrix.id}/history` },
      { method: 'post', url: `${BASE}/${matrix.id}/versions`, body: {} },
      { method: 'get', url: `${BASE}/${matrix.id}/versions/${version.id}` },
      {
        method: 'patch',
        url: `${BASE}/${matrix.id}/versions/${version.id}`,
        body: { version: version.version, definition: complete(4) },
      },
      {
        method: 'post',
        url: `${BASE}/${matrix.id}/versions/${version.id}/transitions`,
        body: { action: 'publish', version: version.version },
      },
    ];

    it('CC-2: risk matrix routes need risk-matrix:read or risk-matrix:manage', async () => {
      const all: EndpointCase[] = [
        { method: 'get', url: BASE },
        { method: 'get', url: `${BASE}/places` },
        { method: 'get', url: `${BASE}/resolved?siteId=${id.S1}` },
        { method: 'post', url: BASE, body: { definition: complete(4) } },
        ...routes(onS1, onS1Version),
      ];
      for (const route of all) await expectPermissionRequired(app, route, nobody);
      // Reading does not allow managing.
      for (const route of [
        { method: 'get' as const, url: `${BASE}/places` },
        { method: 'post' as const, url: BASE, body: { definition: complete(4) } },
        ...routes(onS1, onS1Version).filter((route) => route.method !== 'get'),
      ]) {
        await expectPermissionRequired(app, route, readerS1);
      }
    });

    it('CC-1: a user of another tenant gets the answer of an unknown matrix', async () => {
      for (const route of routes(onS1, onS1Version)) {
        await expectInvisibleAcrossTenants(
          app,
          route,
          route.url.replace(onS1.id, uuidv7()),
          tokenB,
        );
      }
      await expectListExcludes(app, BASE, tokenB, [onS1.id, onS2.id]);
      const foreignSite = await http(tokenB)
        .get(`/risk-matrices/resolved?siteId=${id.S1}`)
        .expect(404);
      const unknownSite = await http(tokenB)
        .get(`/risk-matrices/resolved?siteId=${uuidv7()}`)
        .expect(404);
      expect({ ...foreignSite.body, requestId: undefined }).toEqual({
        ...unknownSite.body,
        requestId: undefined,
      });
      await http(tokenB)
        .post('/risk-matrices', { definition: complete(4), siteId: id.S1 })
        .expect(404);
      // A version of another matrix is unknown under this one.
      await http(tenantManager)
        .get(`/risk-matrices/${onS2.id}/versions/${onS1Version.id}`)
        .expect(404);
    });

    it('scope: a holder of S1 neither sees nor changes the matrix of S2', async () => {
      for (const route of routes(onS2, onS2Version)) {
        await expectInvisibleOutsideScope(
          app,
          route,
          route.url.replace(onS2.id, uuidv7()),
          managerS1,
        );
      }
      await http(readerS1).get(`/risk-matrices/resolved?siteId=${id.S2}`).expect(404);
      await expectListExcludes(app, BASE, readerS1, [onS2.id]);
    });
  });
});
