import { addMonths, PERMISSIONS, type PermissionKey, todayIn } from '@qhse/shared';
import type pg from 'pg';
import request from 'supertest';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { uuidv7 } from '../src/tenancy/index.js';
import { createTestApp, type TestApp } from './create-test-app.js';
import { type Account, addUser, FakeClock, openSession, seedAccount } from './support/auth.js';
import { createAppClient, createOwnerClient, resetDatabase } from './support/db.js';
import {
  expectInvisibleAcrossTenants,
  expectInvisibleOutsideScope,
  expectPermissionRequired,
} from './support/endpoint-contract.js';
import { SAMPLE_FILES } from './support/sample-files.js';
import { asTenant, sqlState } from './support/tenants.js';

const ZONE = 'Africa/Brazzaville';
const SITE = { countryCode: 'CG', timeZone: ZONE, currencyCode: 'XAF' };
const DAY = 24 * 3600;
const { DOCUMENT_READ: READ, DOCUMENT_MANAGE: MANAGE, DOCUMENT_APPROVE: APPROVE } = PERMISSIONS;
const pdf = (marker: string) => Buffer.concat([SAMPLE_FILES.pdf(), Buffer.from(`%${marker}\n`)]);
const reasonOf = (body: unknown) => (body as { details?: { reason?: string } }).details?.reason;

/**
 * The validation circuit of a document version and its distribution (lot P3-13).
 *
 * Tenant A: company C1 with sites S1 and S2. The author manages documents on the whole
 * tenant; the reviewer and the approver read and approve them; a reader only reads; a
 * second approver ("bystander") is never named. Tenant B has its own company.
 */
describe('document circuit and distribution (lot P3-13)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let runtime: pg.Client;
  let clock: FakeClock;
  let adminA: Account;
  const id = {} as Record<'C1' | 'S1' | 'S2' | 'CB', string>;
  const accounts = new Map<string, Account>();
  const tokens = new Map<string, string>();
  let author: Account;
  let reviewer: Account;
  let approver: Account;
  let bystander: Account;
  let reader: Account;
  let readerS2: Account;
  let nobody: Account;
  let adminB: Account;

  const server = () => request(app.getHttpServer());
  const http = (account: Account) => {
    const auth = { Authorization: `Bearer ${tokens.get(account.userId) ?? ''}` };
    return {
      get: (url: string) => server().get(`/api/v1${url}`).set(auth),
      post: (url: string, body: object = {}) => server().post(`/api/v1${url}`).set(auth).send(body),
    };
  };
  const tokenOf = (account: Account) => tokens.get(account.userId) ?? '';

  async function login(account: Account): Promise<Account> {
    app.get(RateLimiter).reset();
    accounts.set(account.userId, account);
    tokens.set(account.userId, (await openSession(app, account)).accessToken);
    return account;
  }
  /** Moves the server clock; access tokens outlive no day: every account logs in again. */
  async function advance(seconds: number): Promise<void> {
    clock.advance(seconds);
    for (const account of accounts.values()) await login(account);
  }
  const user = async (
    name: string,
    permissions: readonly PermissionKey[],
    scope?: { type: 'site'; id: string },
  ) => login(await addUser(owner, adminA, name, { permissions, scope }));

  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, adminA.tenantId, async () => (await owner.query<T>(sql, values)).rows);
  const runtimeError = (sql: string, values: unknown[] = []) =>
    sqlState(() => asTenant(runtime, adminA.tenantId, () => runtime.query(sql, values)));

  async function createDocument(siteId: string = id.S1, title = 'Consignation'): Promise<string> {
    return (
      await http(author)
        .post('/documents', { type: 'PROCEDURE', title, companyId: id.C1, siteId })
        .expect(201)
    ).body.id as string;
  }
  const document = async (documentId: string, as: Account = author) =>
    (await http(as).get(`/documents/${documentId}`).expect(200)).body;
  async function addDraft(documentId: string, marker: string): Promise<string> {
    const { version } = await document(documentId);
    return (
      await server()
        .post(`/api/v1/documents/${documentId}/versions`)
        .set('Authorization', `Bearer ${tokenOf(author)}`)
        .field('version', String(version))
        .attach('file', pdf(marker), { filename: `${marker}.pdf`, contentType: 'application/pdf' })
        .expect(201)
    ).body.id as string;
  }
  /** A step of the circuit, against the document's latest version. */
  async function step(
    as: Account,
    documentId: string,
    versionId: string,
    body: object,
    status = 200,
  ): Promise<request.Response> {
    const { version } = await document(documentId);
    const response = await http(as).post(
      `/documents/${documentId}/versions/${versionId}/transitions`,
      { version, ...body },
    );
    expect([JSON.stringify(body), response.status]).toEqual([JSON.stringify(body), status]);
    return response;
  }
  const submission = (interval: number | null = null) => ({
    action: 'submit',
    reviewerId: reviewer.userId,
    approverId: approver.userId,
    ...(interval === null ? {} : { reviewIntervalMonths: interval }),
  });
  async function publish(documentId: string, versionId: string, interval: number | null = null) {
    await step(author, documentId, versionId, submission(interval), 200);
    await step(reviewer, documentId, versionId, { action: 'review' }, 200);
    return (await step(approver, documentId, versionId, { action: 'approve' }, 200)).body;
  }
  async function auditOf(documentId: string) {
    return sqlA<{ action: string; to_status: string | null; reason: string | null }>(
      `SELECT action, to_status, reason FROM audit_events
        WHERE resource_id = $1 AND action <> 'document.download_link_issued'
        ORDER BY occurred_at, id`,
      [documentId],
    );
  }

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    runtime = createAppClient();
    await runtime.connect();
    clock = new FakeClock();
    app = await createTestApp({}, { clock });
    adminA = await login(await seedAccount(owner, 'circuit-alpha', { administrator: true }));
    adminB = await login(await seedAccount(owner, 'circuit-bravo', { administrator: true }));
    const created = async (as: Account, url: string, body: object) =>
      (await http(as).post(url, body).expect(201)).body.id as string;
    id.C1 = await created(adminA, '/companies', { code: 'C1', name: 'Company C1' });
    id.S1 = await created(adminA, '/sites', { companyId: id.C1, code: 'S1', name: 'S1', ...SITE });
    id.S2 = await created(adminA, '/sites', { companyId: id.C1, code: 'S2', name: 'S2', ...SITE });
    id.CB = await created(adminB, '/companies', { code: 'CB', name: 'Company CB' });

    author = await user('author', [READ, MANAGE]);
    reviewer = await user('reviewer', [READ, APPROVE]);
    approver = await user('approver', [READ, APPROVE]);
    bystander = await user('bystander', [READ, APPROVE]);
    reader = await user('reader', [READ]);
    readerS2 = await user('reader-s2', [READ, MANAGE, APPROVE], { type: 'site', id: id.S2 });
    nobody = await user('nobody', []);
  });

  afterAll(async () => {
    await runtime?.end();
    await owner?.end();
    await app?.close();
  });

  describe('circuit', () => {
    it('submits, reviews and publishes; each step by the person named; returns carry a reason', async () => {
      const documentId = await createDocument();
      const versionId = await addDraft(documentId, 'circuit-1');

      // Submitting names two people allowed to approve, neither the author.
      const missing = await step(author, documentId, versionId, { action: 'submit' }, 400);
      expect(missing.body.code).toBe('VALIDATION_FAILED');
      const self = await step(
        author,
        documentId,
        versionId,
        {
          ...submission(),
          reviewerId: author.userId,
        },
        400,
      );
      expect(self.body.details).toMatchObject({
        reason: 'invalid_assignee',
        fields: ['reviewerId'],
      });
      const unable = await step(
        author,
        documentId,
        versionId,
        {
          ...submission(),
          approverId: reader.userId,
        },
        400,
      );
      expect(unable.body.details).toMatchObject({
        reason: 'invalid_assignee',
        fields: ['approverId'],
      });
      const outsider = await step(
        author,
        documentId,
        versionId,
        {
          ...submission(),
          approverId: readerS2.userId,
        },
        400,
      );
      expect(reasonOf(outsider.body)).toBe('invalid_assignee');

      const submitted = await step(author, documentId, versionId, submission(12), 200);
      expect(submitted.body.workingVersion).toMatchObject({
        status: 'IN_REVIEW',
        reviewer: { id: reviewer.userId },
        approver: { id: approver.userId },
        reviewIntervalMonths: 12,
      });
      expect(submitted.body.currentVersion).toBeNull();

      // Only the person named acts, at their step.
      const notNamed = await step(bystander, documentId, versionId, { action: 'review' }, 403);
      expect(reasonOf(notNamed.body)).toBe('not_assignee');
      const tooEarly = await step(approver, documentId, versionId, { action: 'approve' }, 409);
      expect(reasonOf(tooEarly.body)).toBe('transition_not_allowed');
      const reviewerView = await document(documentId, reviewer);
      expect(reviewerView.workingVersion.availableActions.sort()).toEqual(['return', 'review']);

      // The reviewer sends it back; a return needs a reason.
      const bare = await step(reviewer, documentId, versionId, { action: 'return' }, 400);
      expect(reasonOf(bare.body)).toBe('reason_required');
      await step(
        reviewer,
        documentId,
        versionId,
        {
          action: 'return',
          reason: 'Préciser le périmètre',
        },
        200,
      );
      expect((await document(documentId)).workingVersion.status).toBe('DRAFT');

      // Then the approver sends it back from approval.
      await step(author, documentId, versionId, submission(12), 200);
      await step(reviewer, documentId, versionId, { action: 'review' }, 200);
      await step(
        approver,
        documentId,
        versionId,
        {
          action: 'return',
          reason: 'Ajouter la référence',
        },
        200,
      );

      // Third time: published, current, its review due in twelve months on the site.
      await step(author, documentId, versionId, submission(12), 200);
      await step(reviewer, documentId, versionId, { action: 'review' }, 200);
      const approved = await step(approver, documentId, versionId, { action: 'approve' }, 200);
      expect(approved.body).toMatchObject({
        workingVersion: null,
        reviewDue: false,
        currentVersion: {
          id: versionId,
          status: 'PUBLISHED',
          isCurrent: true,
          reviewDueOn: addMonths(todayIn(ZONE, clock.now()), 12),
        },
      });

      expect(
        (await auditOf(documentId)).map((event) => [event.action, event.to_status, event.reason]),
      ).toEqual([
        ['document.created', null, null],
        ['document.version_added', null, null],
        ['document.version_submitted', 'IN_REVIEW', null],
        ['document.version_returned', 'DRAFT', 'Préciser le périmètre'],
        ['document.version_submitted', 'IN_REVIEW', null],
        ['document.version_reviewed', 'IN_APPROVAL', null],
        ['document.version_returned', 'DRAFT', 'Ajouter la référence'],
        ['document.version_submitted', 'IN_REVIEW', null],
        ['document.version_reviewed', 'IN_APPROVAL', null],
        ['document.version_published', 'PUBLISHED', null],
      ]);
      const history = await http(author).get(`/documents/${documentId}/history`).expect(200);
      expect(
        history.body
          .filter((entry: { reason: string | null }) => entry.reason !== null)
          .map((entry: { reason: string; actorEmail: string }) => [entry.reason, entry.actorEmail]),
      ).toEqual([
        ['Préciser le périmètre', reviewer.email],
        ['Ajouter la référence', approver.email],
      ]);
    });

    it('only an approved version becomes current; one version at a time; an abandoned draft is frozen', async () => {
      const documentId = await createDocument();
      const first = await addDraft(documentId, 'current-1');
      await publish(documentId, first);
      const second = await addDraft(documentId, 'current-2');

      // One version in its circuit at a time.
      const { version } = await document(documentId);
      const busy = await server()
        .post(`/api/v1/documents/${documentId}/versions`)
        .set('Authorization', `Bearer ${tokenOf(author)}`)
        .field('version', String(version))
        .attach('file', pdf('busy'), { filename: 'busy.pdf', contentType: 'application/pdf' })
        .expect(409);
      expect(busy.body.details).toMatchObject({ reason: 'version_in_progress', versionNumber: 2 });

      // In review, the first version is still the current one.
      await step(author, documentId, second, submission(), 200);
      expect((await document(documentId)).currentVersion.id).toBe(first);

      // The database repeats the rules, for the runtime role.
      expect(
        await runtimeError(`UPDATE document_versions SET status = 'PUBLISHED' WHERE id = $1`, [
          second,
        ]),
      ).toBe('23514');
      expect(
        await runtimeError(`UPDATE document_versions SET is_current = true WHERE id = $1`, [
          second,
        ]),
      ).toBe('23514');
      expect(
        await runtimeError(`UPDATE document_versions SET reviewer_id = $2 WHERE id = $1`, [
          second,
          bystander.userId,
        ]),
      ).toBe('23514');
      const third = await sqlA<{ status: string; reviewer_id: string }>(
        'SELECT status, reviewer_id FROM document_versions WHERE id = $1',
        [second],
      );
      expect(third).toEqual([{ status: 'IN_REVIEW', reviewer_id: reviewer.userId }]);

      // Back to the draft, abandoned with a reason; then frozen.
      await step(reviewer, documentId, second, { action: 'return', reason: 'À refaire' }, 200);
      const bare = await step(author, documentId, second, { action: 'abandon' }, 400);
      expect(reasonOf(bare.body)).toBe('reason_required');
      await step(author, documentId, second, { action: 'abandon', reason: 'Remplacée' }, 200);
      expect(
        await runtimeError(`UPDATE document_versions SET status = 'DRAFT' WHERE id = $1`, [second]),
      ).toBe('42501');
      // A new draft is possible again; the abandoned one keeps its number.
      const next = await addDraft(documentId, 'current-3');
      expect(
        await sqlA('SELECT version_number, status FROM document_versions WHERE id = $1', [next]),
      ).toEqual([{ version_number: 3, status: 'DRAFT' }]);

      // A draft whose author names themselves cannot leave the draft, even through SQL.
      expect(
        await runtimeError(
          `UPDATE document_versions
              SET status = 'IN_REVIEW', reviewer_id = created_by, approver_id = $2
            WHERE id = $1`,
          [next, approver.userId],
        ),
      ).toBe('23514');
    });

    it('a reader sees the published versions only, never the circuit', async () => {
      const documentId = await createDocument();
      const published = await addDraft(documentId, 'reader-1');
      await publish(documentId, published);
      const draft = await addDraft(documentId, 'reader-2');

      const view = await document(documentId, reader);
      expect(view).toMatchObject({
        workingVersion: null,
        canManage: false,
        currentVersion: { id: published },
      });
      const versions = await http(reader).get(`/documents/${documentId}/versions`).expect(200);
      expect(versions.body.items.map((item: { id: string }) => item.id)).toEqual([published]);
      await http(reader)
        .post(`/documents/${documentId}/versions/${draft}/download-link`)
        .expect(404);
      await http(reader)
        .post(`/documents/${documentId}/versions/${published}/download-link`)
        .expect(200);
      await step(reader, documentId, draft, submission(), 404);
      const history = await http(reader).get(`/documents/${documentId}/history`).expect(200);
      expect(history.body.map((entry: { action: string }) => entry.action)).toEqual([
        'document.created',
        'document.version_published',
      ]);

      // Those who work on it see the circuit, in the list too.
      const inProgress = await http(approver)
        .get('/documents?workflow=in_progress&pageSize=100')
        .expect(200);
      expect(inProgress.body.items.map((item: { id: string }) => item.id)).toContain(documentId);
      const forReader = await http(reader)
        .get('/documents?workflow=in_progress&pageSize=100')
        .expect(200);
      expect(forReader.body.total).toBe(0);
    });
  });

  describe('distribution', () => {
    it('distributes to readers, who acknowledge each published version once', async () => {
      const documentId = await createDocument(id.S1, 'Diffusion');
      const first = await addDraft(documentId, 'distribution-1');
      await publish(documentId, first);

      const approvers = await http(author)
        .get(`/documents/${documentId}/candidates?role=approver`)
        .expect(200);
      const approverIds = approvers.body.map((person: { id: string }) => person.id);
      expect(approverIds).toEqual(
        expect.arrayContaining([reviewer.userId, approver.userId, bystander.userId]),
      );
      expect(approverIds).not.toContain(reader.userId);
      expect(approverIds).not.toContain(readerS2.userId);
      const recipients = await http(author)
        .get(`/documents/${documentId}/candidates?role=recipient`)
        .expect(200);
      expect(recipients.body.map((person: { id: string }) => person.id)).toContain(reader.userId);

      const refused = await http(author)
        .post(`/documents/${documentId}/recipients`, { userIds: [reader.userId, nobody.userId] })
        .expect(400);
      expect(refused.body.details).toEqual({
        reason: 'invalid_recipient',
        userIds: [nobody.userId],
      });
      const added = await http(author)
        .post(`/documents/${documentId}/recipients`, { userIds: [reader.userId, reviewer.userId] })
        .expect(200);
      expect(added.body).toMatchObject({ currentVersionId: first, acknowledged: 0 });
      // Adding again changes nothing.
      await http(author)
        .post(`/documents/${documentId}/recipients`, { userIds: [reader.userId] })
        .expect(200);
      expect(
        await sqlA('SELECT id FROM document_recipients WHERE document_id = $1', [documentId]),
      ).toHaveLength(2);

      expect(await document(documentId, reader)).toMatchObject({
        isRecipient: true,
        acknowledgedAt: null,
      });
      const reading = await http(reader).get('/documents/reading-list').expect(200);
      expect(reading.body).toEqual([
        expect.objectContaining({ documentId, versionId: first, versionNumber: 1 }),
      ]);

      // Only the current version, only by a recipient, once.
      const wrong = await http(reader)
        .post(`/documents/${documentId}/acknowledgements`, { versionId: uuidv7() })
        .expect(409);
      expect(reasonOf(wrong.body)).toBe('not_current');
      const stranger = await http(bystander)
        .post(`/documents/${documentId}/acknowledgements`, { versionId: first })
        .expect(409);
      expect(reasonOf(stranger.body)).toBe('not_recipient');
      const acknowledged = await http(reader)
        .post(`/documents/${documentId}/acknowledgements`, { versionId: first })
        .expect(200);
      expect(acknowledged.body.acknowledgedAt).not.toBeNull();
      await http(reader)
        .post(`/documents/${documentId}/acknowledgements`, { versionId: first })
        .expect(200);
      expect(
        await sqlA('SELECT id FROM document_acknowledgements WHERE document_id = $1', [documentId]),
      ).toHaveLength(1);
      expect((await http(reader).get('/documents/reading-list').expect(200)).body).toEqual([]);

      // A new version calls for a new acknowledgement.
      const second = await addDraft(documentId, 'distribution-2');
      await publish(documentId, second);
      const again = await http(reader).get('/documents/reading-list').expect(200);
      expect(again.body.map((item: { versionId: string }) => item.versionId)).toEqual([second]);
      const view = await http(author).get(`/documents/${documentId}/recipients`).expect(200);
      expect(view.body).toMatchObject({ currentVersionId: second, acknowledged: 0 });
      expect(
        view.body.recipients.map((row: { user: { id: string } }) => row.user.id).sort(),
      ).toEqual([reader.userId, reviewer.userId].sort());

      // Removed: no longer asked; the journal keeps it all.
      await http(author)
        .post(`/documents/${documentId}/recipients/${reader.userId}/remove`)
        .expect(200);
      await http(author)
        .post(`/documents/${documentId}/recipients/${reader.userId}/remove`)
        .expect(404);
      expect((await http(reader).get('/documents/reading-list').expect(200)).body).toEqual([]);
      const history = await http(author).get(`/documents/${documentId}/history`).expect(200);
      expect(
        history.body
          .filter((entry: { userEmail: string | null }) => entry.userEmail === reader.email)
          .map((entry: { action: string }) => entry.action),
      ).toEqual(['document.recipient_added', 'document.recipient_removed']);
      expect(
        (await auditOf(documentId)).filter((event) => event.action === 'document.acknowledged'),
      ).toHaveLength(1);

      // The database: acknowledgements are append-only, recipients only removed.
      expect(await runtimeError('DELETE FROM document_acknowledgements')).toBe('42501');
      expect(await runtimeError('DELETE FROM document_recipients')).toBe('42501');
      expect(
        await runtimeError(
          `INSERT INTO document_acknowledgements (id, tenant_id, document_id, version_id, user_id)
           VALUES ($1, $2, $3, $4, $5)`,
          [uuidv7(), adminA.tenantId, documentId, second, bystander.userId],
        ),
      ).toBe('23514');
      expect(
        await runtimeError(
          `INSERT INTO document_acknowledgements (id, tenant_id, document_id, version_id, user_id)
           VALUES ($1, $2, $3, $4, $5)`,
          [uuidv7(), adminA.tenantId, documentId, first, reviewer.userId],
        ),
      ).toBe('23514');
    });
  });

  // ----------------------------------------------------- CC-1, CC-2, scope

  describe('access', () => {
    let documentId: string;
    let versionId: string;
    let draftId: string;

    beforeAll(async () => {
      documentId = await createDocument(id.S1, 'Accès');
      versionId = await addDraft(documentId, 'access-1');
      await publish(documentId, versionId);
      draftId = await addDraft(documentId, 'access-2');
      await http(author)
        .post(`/documents/${documentId}/recipients`, { userIds: [reader.userId] })
        .expect(200);
    });

    const routes = (doc: string) => ({
      read: [
        {
          method: 'post' as const,
          url: `/api/v1/documents/${doc}/versions/${draftId}/transitions`,
          body: { action: 'abandon', version: 1, reason: 'Pour voir' },
        },
        { method: 'get' as const, url: `/api/v1/documents/${doc}/history` },
        {
          method: 'post' as const,
          url: `/api/v1/documents/${doc}/acknowledgements`,
          body: { versionId },
        },
      ],
      manage: [
        { method: 'get' as const, url: `/api/v1/documents/${doc}/candidates?role=recipient` },
        { method: 'get' as const, url: `/api/v1/documents/${doc}/recipients` },
        {
          method: 'post' as const,
          url: `/api/v1/documents/${doc}/recipients`,
          body: { userIds: [reader.userId] },
        },
        {
          method: 'post' as const,
          url: `/api/v1/documents/${doc}/recipients/${reader.userId}/remove`,
        },
      ],
    });

    it('CC-2: circuit and distribution routes need their permission', async () => {
      const { read, manage } = routes(documentId);
      for (const route of read) await expectPermissionRequired(app, route, tokenOf(nobody));
      await expectPermissionRequired(
        app,
        { method: 'get', url: '/api/v1/documents/reading-list' },
        tokenOf(nobody),
      );
      for (const route of manage) await expectPermissionRequired(app, route, tokenOf(reader));
    });

    it('CC-1: a user of another tenant gets the answer of an unknown document', async () => {
      const { read, manage } = routes(documentId);
      for (const route of [...read, ...manage]) {
        await expectInvisibleAcrossTenants(
          app,
          route,
          route.url.replace(documentId, uuidv7()),
          tokenOf(adminB),
        );
      }
      expect((await http(adminB).get('/documents/reading-list').expect(200)).body).toEqual([]);
    });

    it('scope: a role on site S2 reaches nothing of a document of S1', async () => {
      const { read, manage } = routes(documentId);
      for (const route of [...read, ...manage]) {
        await expectInvisibleOutsideScope(
          app,
          route,
          route.url.replace(documentId, uuidv7()),
          tokenOf(readerS2),
        );
      }
      // Named nowhere on S1, they cannot be offered as reviewer of a document of S1.
      const candidates = await http(author)
        .get(`/documents/${documentId}/candidates?role=approver`)
        .expect(200);
      expect(candidates.body.map((person: { id: string }) => person.id)).not.toContain(
        readerS2.userId,
      );
      expect((await http(readerS2).get('/documents/reading-list').expect(200)).body).toEqual([]);
    });
  });

  describe('periodic review', () => {
    it('falls due on the site calendar; the list filters the documents due', async () => {
      const documentId = await createDocument(id.S2, 'Révision');
      const versionId = await addDraft(documentId, 'review-1');
      const published = await publish(documentId, versionId, 1);
      expect(published.currentVersion.reviewDueOn).toBe(addMonths(todayIn(ZONE, clock.now()), 1));
      const before = await http(author).get('/documents?review=due&pageSize=100').expect(200);
      expect(before.body.items.map((item: { id: string }) => item.id)).not.toContain(documentId);

      await advance(32 * DAY);
      const after = await http(author).get('/documents?review=due&pageSize=100').expect(200);
      expect(after.body.items.map((item: { id: string }) => item.id)).toContain(documentId);
      expect((await document(documentId)).reviewDue).toBe(true);
    });
  });
});
