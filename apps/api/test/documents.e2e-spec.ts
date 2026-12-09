import { createHash } from 'node:crypto';
import { PERMISSIONS, type PermissionKey } from '@qhse/shared';
import type pg from 'pg';
import request from 'supertest';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { uuidv7 } from '../src/tenancy/index.js';
import { createTestApp, type TestApp } from './create-test-app.js';
import { type Account, addUser, openSession, seedAccount } from './support/auth.js';
import { createAppClient, createOwnerClient, resetDatabase } from './support/db.js';
import {
  expectInvisibleAcrossTenants,
  expectInvisibleOutsideScope,
  expectListExcludes,
  expectListLimitedToScope,
  expectPermissionRequired,
} from './support/endpoint-contract.js';
import { SAMPLE_FILES } from './support/sample-files.js';
import { asTenant, sqlState } from './support/tenants.js';

const SITE = { countryCode: 'CG', timeZone: 'Africa/Brazzaville', currencyCode: 'XAF' };
const DOCS = [PERMISSIONS.DOCUMENT_READ, PERMISSIONS.DOCUMENT_MANAGE] as const;
const sha256 = (content: Buffer) => createHash('sha256').update(content).digest('hex');

/** A valid PDF whose content differs by `marker` (padding after %%EOF). */
const pdf = (marker: string) => Buffer.concat([SAMPLE_FILES.pdf(), Buffer.from(`%${marker}\n`)]);

/**
 * Organisation of tenant A used by every test:
 *
 *   C1 ── S1, S2
 *   C2 ── S3
 *
 * Tenant B has its own company CB and site SB.
 */
describe('documents (lot P1-14)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let runtime: pg.Client;
  let adminA: Account;
  let adminB: Account;
  let tokenA: string;
  let tokenB: string;
  type Place = 'C1' | 'C2' | 'S1' | 'S2' | 'S3' | 'CB' | 'SB';
  const id = {} as Record<Place, string>;

  const server = () => request(app.getHttpServer());
  const api = (token: string) => {
    const auth = { Authorization: `Bearer ${token}` };
    return {
      get: (url: string) => server().get(`/api/v1${url}`).set(auth),
      post: (url: string, body: object = {}, headers: Record<string, string> = {}) =>
        server()
          .post(`/api/v1${url}`)
          .set({ ...auth, ...headers })
          .send(body),
    };
  };
  const addVersion = (
    token: string,
    documentId: string,
    content: Buffer,
    fields: { version: number; id?: string; changeNote?: string; name?: string },
  ) => {
    let req = server()
      .post(`/api/v1/documents/${documentId}/versions`)
      .set('Authorization', `Bearer ${token}`)
      .field('version', String(fields.version));
    if (fields.id) req = req.field('id', fields.id);
    if (fields.changeNote !== undefined) req = req.field('changeNote', fields.changeNote);
    return req.attach('file', content, {
      filename: fields.name ?? 'procedure.pdf',
      contentType: 'application/pdf',
    });
  };
  const fetchContent = (url: string) => {
    app.get(RateLimiter).reset();
    return server()
      .get(new URL(url).pathname)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      });
  };

  async function tokenOf(account: Account): Promise<string> {
    app.get(RateLimiter).reset();
    return (await openSession(app, account)).accessToken;
  }

  let userCounter = 0;
  async function userWith(
    permissions: readonly PermissionKey[],
    scope?: { type: 'company' | 'site' | 'department'; id: string },
  ): Promise<string> {
    userCounter += 1;
    const account = await addUser(owner, adminA, `doc-user${String(userCounter)}`, {
      permissions,
      scope,
    });
    return tokenOf(account);
  }

  function createDocument(
    token: string,
    body: { type?: string; title?: string; companyId: string; siteId?: string; id?: string },
  ) {
    return api(token).post('/documents', { type: 'PROCEDURE', title: 'Consignation', ...body });
  }

  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, adminA.tenantId, async () => (await owner.query<T>(sql, values)).rows);

  async function auditOf(documentId: string) {
    return sqlA<{ action: string; metadata: Record<string, unknown>; to_status: string | null }>(
      'SELECT action, metadata, to_status FROM audit_events WHERE resource_id = $1 ORDER BY occurred_at, id',
      [documentId],
    );
  }

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    runtime = createAppClient();
    await runtime.connect();
    adminA = await seedAccount(owner, 'docs-alpha', { administrator: true });
    adminB = await seedAccount(owner, 'docs-bravo', { administrator: true });
    app = await createTestApp();
    tokenA = await tokenOf(adminA);
    tokenB = await tokenOf(adminB);

    const company = async (token: string, code: string) =>
      (
        await api(token)
          .post('/companies', { code, name: `Company ${code}` })
          .expect(201)
      ).body.id;
    const site = async (token: string, companyId: string, code: string) =>
      (
        await api(token)
          .post('/sites', { companyId, code, name: `Site ${code}`, ...SITE })
          .expect(201)
      ).body.id;
    id.C1 = await company(tokenA, 'C1');
    id.C2 = await company(tokenA, 'C2');
    id.S1 = await site(tokenA, id.C1, 'S1');
    id.S2 = await site(tokenA, id.C1, 'S2');
    id.S3 = await site(tokenA, id.C2, 'S3');
    id.CB = await company(tokenB, 'CB');
    id.SB = await site(tokenB, id.CB, 'SB');
  });

  afterAll(async () => {
    await runtime?.end();
    await owner?.end();
    await app?.close();
  });

  // ------------------------------------------------------------ numbering

  describe('numbering', () => {
    it('gives each type its own sequence, with the number formatted by the server', async () => {
      const first = await createDocument(tokenA, { companyId: id.C1, siteId: id.S1 }).expect(201);
      const second = await createDocument(tokenA, { companyId: id.C1 }).expect(201);
      const form = await createDocument(tokenA, { type: 'FORM', companyId: id.C1 }).expect(201);

      expect([first.body.number, second.body.number, form.body.number]).toEqual([
        'PRO-0001',
        'PRO-0002',
        'FOR-0001',
      ]);
      expect(first.body).toMatchObject({
        type: 'PROCEDURE',
        title: 'Consignation',
        companyId: id.C1,
        companyName: 'Company C1',
        siteId: id.S1,
        siteName: 'Site S1',
        siteTimeZone: 'Africa/Brazzaville',
        version: 1,
        currentVersion: null,
        archivedAt: null,
        createdBy: { id: adminA.userId, email: adminA.email },
      });
      expect(second.body).toMatchObject({ siteId: null, siteName: null, siteTimeZone: null });
    });

    it('numbers each tenant on its own: tenant B also starts at 1', async () => {
      const response = await createDocument(tokenB, { companyId: id.CB }).expect(201);
      expect(response.body.number).toBe('PRO-0001');
    });

    it('never gives the same number twice under 50 concurrent creations', async () => {
      const responses = await Promise.all(
        Array.from({ length: 50 }, (_, index) =>
          createDocument(tokenA, {
            type: 'WORK_INSTRUCTION',
            title: `Instruction ${String(index)}`,
            companyId: id.C2,
          }),
        ),
      );
      expect(responses.map((response) => response.status)).toEqual(Array(50).fill(201));
      const numbers = responses.map((response) => response.body.number as string).sort();
      expect(numbers).toEqual(
        Array.from({ length: 50 }, (_, index) => `INS-${String(index + 1).padStart(4, '0')}`),
      );
    });

    it('gives the number back when the creation is rolled back', async () => {
      // The identifier exists in tenant B: the insert fails after the number was drawn.
      const foreignId = (await createDocument(tokenB, { type: 'POLICY', companyId: id.CB })).body
        .id as string;
      const before = await createDocument(tokenA, { type: 'POLICY', companyId: id.C1 }).expect(201);
      await createDocument(tokenA, { type: 'POLICY', companyId: id.C1, id: foreignId }).expect(409);
      const after = await createDocument(tokenA, { type: 'POLICY', companyId: id.C1 }).expect(201);

      expect([before.body.number, after.body.number]).toEqual(['POL-0001', 'POL-0002']);
    });

    it('never hands a number out again: the counter cannot go back, even for the owner', async () => {
      const error = await sqlState(() =>
        sqlA(`UPDATE number_sequences SET last_value = 0 WHERE sequence_key = 'document.POLICY'`),
      );
      expect(error).toBe('42501');
      const deleted = await sqlState(() => sqlA(`DELETE FROM number_sequences`));
      expect(deleted).toBe('42501');
    });

    it('keeps the number of an archived document; the next one gets a new number', async () => {
      const archived = await createDocument(tokenA, { type: 'OTHER', companyId: id.C1 }).expect(
        201,
      );
      await api(tokenA)
        .post(`/documents/${archived.body.id as string}/archive`)
        .expect(200);
      const next = await createDocument(tokenA, { type: 'OTHER', companyId: id.C1 }).expect(201);
      expect([archived.body.number, next.body.number]).toEqual(['DOC-0001', 'DOC-0002']);
      const identity = await sqlState(() =>
        sqlA(`UPDATE documents SET number = 'DOC-0099' WHERE id = $1`, [archived.body.id]),
      );
      expect(identity).toBe('42501');
    });

    it('applies the format stored for the tenant', async () => {
      await sqlA(
        `INSERT INTO number_sequences (tenant_id, sequence_key, prefix, padding)
         VALUES ($1, 'document.FORM', 'X', 1)
         ON CONFLICT (tenant_id, sequence_key) DO UPDATE SET prefix = 'FRM', padding = 6`,
        [adminA.tenantId],
      );
      const response = await createDocument(tokenA, { type: 'FORM', companyId: id.C1 }).expect(201);
      expect(response.body.number).toBe('FRM-000002');
    });
  });

  // ------------------------------------------------------------- creation

  describe('creation', () => {
    it('refuses a site of another company, an unknown place and an invalid body', async () => {
      const mismatch = await createDocument(tokenA, { companyId: id.C2, siteId: id.S1 }).expect(
        400,
      );
      expect(mismatch.body.details).toEqual({ reason: 'site_not_in_company' });
      await createDocument(tokenA, { companyId: uuidv7() }).expect(404);
      // A company of tenant B is unknown here.
      await createDocument(tokenA, { companyId: id.CB }).expect(404);
      await createDocument(tokenA, { companyId: id.C1, type: 'MEMO' }).expect(400);
      await createDocument(tokenA, { companyId: id.C1, title: ' ' }).expect(400);
    });

    it('refuses a document in an archived company', async () => {
      const company = (
        await api(tokenA).post('/companies', { code: 'OLD', name: 'Old company' }).expect(201)
      ).body.id as string;
      await api(tokenA).post(`/companies/${company}/archive`).expect(200);
      const response = await createDocument(tokenA, { companyId: company }).expect(409);
      expect(response.body.details).toEqual({ reason: 'parent_archived' });
    });

    it('replays a creation with the same client id and content, once, with one number', async () => {
      const clientId = uuidv7();
      const body = { companyId: id.C2, type: 'POLICY', title: 'Politique HSE', id: clientId };
      const first = await createDocument(tokenA, body).expect(201);
      const replay = await createDocument(tokenA, body).expect(201);
      expect(replay.body).toEqual(first.body);
      expect((await auditOf(clientId)).map((event) => event.action)).toEqual(['document.created']);

      const other = await createDocument(tokenA, { ...body, title: 'Autre titre' }).expect(409);
      // An identifier used in another tenant gets exactly the same answer.
      const foreign = await createDocument(tokenB, { ...body, companyId: id.CB }).expect(409);
      const strip = (value: Record<string, unknown>) => ({ ...value, requestId: undefined });
      expect(strip(foreign.body)).toEqual(strip(other.body));
      expect(other.body.details).toEqual({ reason: 'id_taken' });
    });

    it('replays a creation sent twice with the same idempotency key', async () => {
      const key = `doc-create-${uuidv7()}`;
      const body = { type: 'FORM', title: 'Permis de feu', companyId: id.C2 };
      const first = await api(tokenA).post('/documents', body, { 'Idempotency-Key': key });
      const again = await api(tokenA).post('/documents', body, { 'Idempotency-Key': key });
      expect([first.status, again.status]).toEqual([201, 201]);
      expect(again.headers['idempotent-replayed']).toBe('true');
      expect(again.body.number).toBe(first.body.number);
      const rows = await sqlA('SELECT id FROM documents WHERE title = $1', ['Permis de feu']);
      expect(rows).toHaveLength(1);
    });

    it('records the creation in the audit log', async () => {
      const created = await createDocument(tokenA, {
        companyId: id.C1,
        siteId: id.S2,
        title: 'Travail en hauteur',
      }).expect(201);
      expect(await auditOf(created.body.id)).toEqual([
        expect.objectContaining({
          action: 'document.created',
          metadata: expect.objectContaining({
            number: created.body.number,
            type: 'PROCEDURE',
            title: 'Travail en hauteur',
            companyId: id.C1,
            siteId: id.S2,
          }),
        }),
      ]);
    });
  });

  // ------------------------------------------------------------- versions

  describe('versions', () => {
    let documentId: string;
    const v1 = pdf('version-1');
    const v2 = pdf('version-2');
    let v1Id: string;
    let v2Id: string;
    let reviewer: Account;
    let approver: Account;
    let reviewerToken: string;
    let approverToken: string;

    /** The circuit of lot P3-13: submitted, reviewed and approved by two other people. */
    async function publish(versionId: string): Promise<{ version: number }> {
      const step = async (token: string, body: object) => {
        const { version } = (await api(tokenA).get(`/documents/${documentId}`).expect(200)).body;
        return (
          await api(token)
            .post(`/documents/${documentId}/versions/${versionId}/transitions`, {
              ...body,
              version,
            })
            .expect(200)
        ).body;
      };
      await step(tokenA, {
        action: 'submit',
        reviewerId: reviewer.userId,
        approverId: approver.userId,
      });
      await step(reviewerToken, { action: 'review' });
      return step(approverToken, { action: 'approve' });
    }

    beforeAll(async () => {
      documentId = (
        await createDocument(tokenA, { companyId: id.C1, siteId: id.S1, title: 'Versions' }).expect(
          201,
        )
      ).body.id;
      const signers = [PERMISSIONS.DOCUMENT_READ, PERMISSIONS.DOCUMENT_APPROVE] as const;
      reviewer = await addUser(owner, adminA, 'doc-reviewer', { permissions: signers });
      approver = await addUser(owner, adminA, 'doc-approver', { permissions: signers });
      reviewerToken = await tokenOf(reviewer);
      approverToken = await tokenOf(approver);
    });

    it('adds a first version as a draft; only its approval makes it current', async () => {
      const response = await addVersion(tokenA, documentId, v1, {
        version: 1,
        changeNote: 'Première émission',
        name: 'Consignation v1.pdf',
      }).expect(201);
      v1Id = response.body.id;
      expect(response.body).toMatchObject({
        versionNumber: 1,
        status: 'DRAFT',
        isCurrent: false,
        changeNote: 'Première émission',
        file: {
          originalName: 'Consignation v1.pdf',
          mediaType: 'application/pdf',
          sizeBytes: v1.length,
          sha256: sha256(v1),
        },
        createdBy: { id: adminA.userId, email: adminA.email },
      });
      const draft = await api(tokenA).get(`/documents/${documentId}`).expect(200);
      expect(draft.body).toMatchObject({
        version: 2,
        currentVersion: null,
        workingVersion: { id: v1Id, status: 'DRAFT' },
      });
      const published = await publish(v1Id);
      expect(published).toMatchObject({
        version: 5,
        currentVersion: { id: v1Id, status: 'PUBLISHED', isCurrent: true },
        workingVersion: null,
      });
    });

    it('refuses a version written against a stale document, and stores nothing', async () => {
      const filesBefore = await sqlA('SELECT id FROM stored_files');
      const response = await addVersion(tokenA, documentId, v2, { version: 1 }).expect(409);
      expect(response.body.details).toEqual({ reason: 'stale_version' });
      expect(await sqlA('SELECT id FROM stored_files')).toHaveLength(filesBefore.length);
    });

    it('adds a second version without altering the first one', async () => {
      const response = await addVersion(tokenA, documentId, v2, {
        version: 5,
        changeNote: '',
      }).expect(201);
      v2Id = response.body.id;
      expect(response.body).toMatchObject({ versionNumber: 2, isCurrent: false, changeNote: null });
      // The first version stays current while the second goes through its circuit.
      expect(
        (await api(tokenA).get(`/documents/${documentId}`).expect(200)).body.currentVersion.id,
      ).toBe(v1Id);
      await publish(v2Id);

      const list = await api(tokenA).get(`/documents/${documentId}/versions`).expect(200);
      expect(list.body.total).toBe(2);
      expect(
        list.body.items.map((item: { versionNumber: number; isCurrent: boolean }) => [
          item.versionNumber,
          item.isCurrent,
        ]),
      ).toEqual([
        [2, true],
        [1, false],
      ]);
      expect(list.body.items[1]).toMatchObject({
        id: v1Id,
        changeNote: 'Première émission',
        file: { sha256: sha256(v1) },
      });
      expect(
        (await api(tokenA).get(`/documents/${documentId}`).expect(200)).body.currentVersion.id,
      ).toBe(v2Id);
      const events = await auditOf(documentId);
      expect(
        events
          .filter((event) => event.action === 'document.version_added')
          .map((event) => event.metadata.versionNumber),
      ).toEqual([1, 2]);
      expect(
        events
          .filter((event) => event.action === 'document.version_published')
          .map((event) => [event.metadata.versionNumber, event.to_status]),
      ).toEqual([
        [1, 'PUBLISHED'],
        [2, 'PUBLISHED'],
      ]);
    });

    it('the database refuses to change or delete a published version, even for the runtime role', async () => {
      const attempts = [
        `UPDATE document_versions SET change_note = 'rewritten' WHERE id = '${v1Id}'`,
        `UPDATE document_versions SET file_id = (SELECT file_id FROM document_versions WHERE id = '${v2Id}') WHERE id = '${v1Id}'`,
        `DELETE FROM document_versions WHERE id = '${v1Id}'`,
        `UPDATE document_versions SET is_current = true WHERE id = '${v1Id}'`,
      ];
      for (const sql of attempts) {
        const error = await sqlState(() =>
          asTenant(runtime, adminA.tenantId, () => runtime.query(sql)),
        );
        expect([sql, error]).toEqual([sql, '42501']);
      }
    });

    it('the database keeps a single current version per document', async () => {
      const [current] = await sqlA<{ file_id: string; created_by: string }>(
        'SELECT file_id, created_by FROM document_versions WHERE id = $1',
        [v2Id],
      );
      // A version starts as a draft, never current (lot P3-13)...
      const asCurrent = await sqlState(() =>
        sqlA(
          `INSERT INTO document_versions
           (id, tenant_id, document_id, version_number, file_id, is_current, created_by)
         VALUES ($1, $2, $3, 99, $4, true, $5)`,
          [uuidv7(), adminA.tenantId, documentId, current?.file_id, current?.created_by],
        ),
      );
      expect(asCurrent).toBe('23514');
      // ...and the index still refuses a second current version.
      const second = await sqlState(() =>
        sqlA(
          `UPDATE document_versions SET is_current = true
            WHERE document_id = $1 AND version_number = 1`,
          [documentId],
        ),
      );
      expect(['42501', '23505']).toContain(second);
    });

    it('downloads an older version through a signed link, and traces it', async () => {
      const link = await api(tokenA)
        .post(`/documents/${documentId}/versions/${v1Id}/download-link`)
        .expect(200);
      const content = await fetchContent(link.body.url).expect(200);
      expect(Buffer.compare(content.body as Buffer, v1)).toBe(0);

      const events = await auditOf(documentId);
      expect(events.at(-1)).toMatchObject({
        action: 'document.download_link_issued',
        metadata: expect.objectContaining({ versionId: v1Id, versionNumber: 1 }),
      });
      const [file] = await sqlA<{ file_id: string }>(
        'SELECT file_id FROM document_versions WHERE id = $1',
        [v1Id],
      );
      const fileEvents = await sqlA<{ action: string }>(
        'SELECT action FROM audit_events WHERE resource_id = $1 ORDER BY occurred_at',
        [file?.file_id],
      );
      expect(fileEvents.map((event) => event.action)).toEqual(['file.uploaded', 'file.downloaded']);
    });

    it('a version of another document is unknown under this document', async () => {
      const other = (await createDocument(tokenA, { companyId: id.C1 }).expect(201)).body.id;
      await api(tokenA).post(`/documents/${other}/versions/${v1Id}/download-link`).expect(404);
    });

    it('stores a retried version once (same id, same content) and refuses another content', async () => {
      const current = (await api(tokenA).get(`/documents/${documentId}`).expect(200)).body;
      const versionId = uuidv7();
      const v3 = pdf('version-3');
      const first = await addVersion(tokenA, documentId, v3, {
        version: current.version,
        id: versionId,
      }).expect(201);
      // The answer was lost; the client retries with what it had read before.
      const retry = await addVersion(tokenA, documentId, v3, {
        version: current.version,
        id: versionId,
      }).expect(201);
      expect(retry.body).toEqual(first.body);
      const conflict = await addVersion(tokenA, documentId, pdf('other'), {
        version: current.version + 1,
        id: versionId,
      }).expect(409);
      expect(conflict.body.details).toEqual({ reason: 'id_taken' });
      const rows = await sqlA('SELECT id FROM document_versions WHERE document_id = $1', [
        documentId,
      ]);
      expect(rows).toHaveLength(3);
      // The draft is abandoned, so that the next test may add a version.
      const { version } = (await api(tokenA).get(`/documents/${documentId}`).expect(200)).body;
      await api(tokenA)
        .post(`/documents/${documentId}/versions/${versionId}/transitions`, {
          action: 'abandon',
          version,
          reason: 'Envoyée en double',
        })
        .expect(200);
    });

    it('adds one version when several are sent at once from the same document version', async () => {
      const current = (await api(tokenA).get(`/documents/${documentId}`).expect(200)).body;
      const responses = await Promise.all(
        [1, 2, 3].map((index) =>
          addVersion(tokenA, documentId, pdf(`race-${String(index)}`), {
            version: current.version,
          }),
        ),
      );
      expect(responses.map((response) => response.status).sort()).toEqual([201, 409, 409]);
      const drafts = await sqlA<{ version_number: number }>(
        `SELECT version_number FROM document_versions WHERE document_id = $1 AND status = 'DRAFT'`,
        [documentId],
      );
      expect(drafts).toEqual([{ version_number: 4 }]);
    });

    it('checks the content of a version like any upload', async () => {
      const current = (await api(tokenA).get(`/documents/${documentId}`).expect(200)).body;
      const refused = await addVersion(tokenA, documentId, SAMPLE_FILES.windowsExecutable(), {
        version: current.version,
        name: 'procedure.pdf',
      }).expect(415);
      expect(refused.body.details).toEqual({ reason: 'file_type_not_allowed' });
      const missing = await server()
        .post(`/api/v1/documents/${documentId}/versions`)
        .set('Authorization', `Bearer ${tokenA}`)
        .field('version', String(current.version))
        .expect(400);
      expect(missing.body.details).toEqual({ reason: 'file_missing' });
    });

    it('keeps the content of a version out of the files module', async () => {
      const [file] = await sqlA<{ file_id: string }>(
        'SELECT file_id FROM document_versions WHERE id = $1',
        [v1Id],
      );
      const fileId = file?.file_id as string;
      const list = await api(tokenA).get('/files?pageSize=100').expect(200);
      expect(JSON.stringify(list.body)).not.toContain(fileId);
      await api(tokenA).get(`/files/${fileId}`).expect(404);
      await api(tokenA).post(`/files/${fileId}/download-link`).expect(404);
    });
  });

  // ------------------------------------------------------------- archive

  describe('archiving', () => {
    it('archives and restores, hides archived documents by default, refuses new versions', async () => {
      const created = await createDocument(tokenA, {
        companyId: id.C1,
        title: 'À archiver',
      }).expect(201);
      const documentId = created.body.id as string;
      const archived = await api(tokenA).post(`/documents/${documentId}/archive`).expect(200);
      expect(archived.body.archivedAt).not.toBeNull();
      // Idempotent.
      await api(tokenA).post(`/documents/${documentId}/archive`).expect(200);

      const refused = await addVersion(tokenA, documentId, pdf('archived'), {
        version: archived.body.version,
      }).expect(409);
      expect(refused.body.details).toEqual({ reason: 'archived' });

      const active = await api(tokenA).get('/documents?pageSize=100').expect(200);
      expect(JSON.stringify(active.body)).not.toContain(documentId);
      const onlyArchived = await api(tokenA).get('/documents?status=archived').expect(200);
      expect(onlyArchived.body.items.map((item: { id: string }) => item.id)).toContain(documentId);

      const restored = await api(tokenA).post(`/documents/${documentId}/restore`).expect(200);
      expect(restored.body.archivedAt).toBeNull();
      expect((await auditOf(documentId)).map((event) => [event.action, event.to_status])).toEqual([
        ['document.created', null],
        ['document.archived', 'ARCHIVED'],
        ['document.restored', 'ACTIVE'],
      ]);
      const deleted = await sqlState(() =>
        asTenant(runtime, adminA.tenantId, () =>
          runtime.query('DELETE FROM documents WHERE id = $1', [documentId]),
        ),
      );
      expect(deleted).toBe('42501');
    });

    it('filters the list by type, place and text', async () => {
      const byType = await api(tokenA).get('/documents?type=FORM&pageSize=100').expect(200);
      expect(byType.body.items.every((item: { type: string }) => item.type === 'FORM')).toBe(true);
      const bySite = await api(tokenA).get(`/documents?siteId=${id.S2}`).expect(200);
      expect(bySite.body.items.map((item: { title: string }) => item.title)).toEqual([
        'Travail en hauteur',
      ]);
      const byNumber = await api(tokenA).get('/documents?search=pol-0002').expect(200);
      expect(byNumber.body.items.map((item: { number: string }) => item.number)).toEqual([
        'POL-0002',
      ]);
    });
  });

  // ----------------------------------------------------- CC-1, CC-2, scope

  describe('access', () => {
    let inS1: string;
    let inS2: string;
    let inC1: string;
    let inC2: string;
    let versionInS2: string;

    beforeAll(async () => {
      const make = async (companyId: string, siteId?: string) =>
        (await createDocument(tokenA, { companyId, siteId, title: 'Accès' }).expect(201)).body
          .id as string;
      inS1 = await make(id.C1, id.S1);
      inS2 = await make(id.C1, id.S2);
      inC1 = await make(id.C1);
      inC2 = await make(id.C2, id.S3);
      versionInS2 = (await addVersion(tokenA, inS2, pdf('s2'), { version: 1 }).expect(201)).body.id;
    });

    const routes = (documentId: string, versionId: string) => [
      { method: 'get' as const, url: `/api/v1/documents/${documentId}` },
      { method: 'get' as const, url: `/api/v1/documents/${documentId}/versions` },
      {
        method: 'post' as const,
        url: `/api/v1/documents/${documentId}/versions/${versionId}/download-link`,
      },
      { method: 'post' as const, url: `/api/v1/documents/${documentId}/archive` },
      { method: 'post' as const, url: `/api/v1/documents/${documentId}/restore` },
    ];

    it('CC-2: every route needs its permission', async () => {
      const nobody = await userWith([]);
      const readerOnly = await userWith([PERMISSIONS.DOCUMENT_READ]);
      await expectPermissionRequired(app, { method: 'get', url: '/api/v1/documents' }, nobody);
      await expectPermissionRequired(
        app,
        { method: 'post', url: '/api/v1/documents', body: { type: 'FORM' } },
        readerOnly,
      );
      await expectPermissionRequired(
        app,
        { method: 'post', url: `/api/v1/documents/${inS2}/versions` },
        readerOnly,
      );
      for (const route of routes(inS2, versionInS2)) {
        const token =
          route.url.endsWith('archive') || route.url.endsWith('restore') ? readerOnly : nobody;
        await expectPermissionRequired(app, route, token);
      }
    });

    it('CC-1: a user of another tenant gets the answer of an unknown document', async () => {
      for (const route of routes(inS2, versionInS2)) {
        await expectInvisibleAcrossTenants(app, route, route.url.replace(inS2, uuidv7()), tokenB);
      }
      // Adding a version: same answer as for an unknown document, nothing stored.
      const foreign = await addVersion(tokenB, inS2, pdf('foreign'), { version: 2 }).expect(404);
      const unknown = await addVersion(tokenB, uuidv7(), pdf('foreign'), { version: 2 }).expect(
        404,
      );
      expect({ ...foreign.body, requestId: undefined }).toEqual({
        ...unknown.body,
        requestId: undefined,
      });
      await expectListExcludes(app, '/api/v1/documents?status=all&pageSize=100', tokenB, [
        inS1,
        inS2,
        inC1,
        inC2,
      ]);
    });

    it('a role limited to site S1 sees and manages S1 only, not the company-wide documents', async () => {
      const token = await userWith(DOCS, { type: 'site', id: id.S1 });
      const visible = (
        await api(tokenA).get(`/documents?siteId=${id.S1}&pageSize=100`)
      ).body.items.map((item: { id: string }) => item.id);
      await expectListLimitedToScope(app, '/api/v1/documents?pageSize=100', token, {
        visibleIds: visible,
        hiddenIds: [inS2, inC1, inC2],
      });
      expect(visible).toContain(inS1);
      for (const route of routes(inS2, versionInS2)) {
        await expectInvisibleOutsideScope(app, route, route.url.replace(inS2, uuidv7()), token);
      }
      await addVersion(token, inS2, pdf('scope'), { version: 2 }).expect(404);
      await api(token).get(`/documents/${inC1}`).expect(404);

      // Creation: on its site only.
      await createDocument(token, { companyId: id.C1, siteId: id.S1 }).expect(201);
      await createDocument(token, { companyId: id.C1, siteId: id.S2 }).expect(404);
      await createDocument(token, { companyId: id.C1 }).expect(404);
      await addVersion(token, inS1, pdf('in-scope'), { version: 1 }).expect(201);
    });

    it('a role limited to company C1 sees its company-wide and site documents, not C2', async () => {
      const token = await userWith([PERMISSIONS.DOCUMENT_READ], { type: 'company', id: id.C1 });
      const list = await api(token).get('/documents?pageSize=100&status=all').expect(200);
      const ids = list.body.items.map((item: { id: string }) => item.id);
      expect(ids).toEqual(expect.arrayContaining([inS1, inS2, inC1]));
      expect(ids).not.toContain(inC2);
      expect(list.body.total).toBe(ids.length);
      await api(token).get(`/documents/${inC2}`).expect(404);
      // Reading does not allow creating: without the right anywhere, the route refuses.
      await createDocument(token, { companyId: id.C1 }).expect(403);
    });

    it('a role limited to a department covers no document', async () => {
      const department = (
        await api(tokenA).post('/departments', { siteId: id.S1, name: 'Maintenance' }).expect(201)
      ).body.id as string;
      const token = await userWith(DOCS, { type: 'department', id: department });
      const list = await api(token).get('/documents').expect(200);
      expect(list.body).toMatchObject({ items: [], total: 0 });
      await api(token).get(`/documents/${inS1}`).expect(404);
    });
  });
});
