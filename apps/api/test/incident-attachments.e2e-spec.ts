import { createHash } from 'node:crypto';
import {
  type DeviceSessionResponse,
  INCIDENT_ATTACHMENT_LIMIT,
  PERMISSIONS,
  type PermissionKey,
  utcToZonedLocal,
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

const ZONE = 'Africa/Brazzaville';
const SITE = { countryCode: 'CG', timeZone: ZONE, currencyCode: 'XAF' };
const { INCIDENT_READ: READ, INCIDENT_REPORT: REPORT, INCIDENT_QUALIFY: QUALIFY } = PERMISSIONS;
const BASE = '/api/v1/incidents';
const sha256 = (content: Buffer) => createHash('sha256').update(content).digest('hex');
/** A valid PDF whose content differs by `marker` (padding after %%EOF). */
const pdf = (marker: string) => Buffer.concat([SAMPLE_FILES.pdf(), Buffer.from(`%${marker}\n`)]);

interface IncidentBody {
  id: string;
  number: string;
  status: string;
  version: number;
}

interface AttachmentBody {
  id: string;
  caption: string | null;
  originalSizeBytes: number | null;
  file: { id: string; mediaType: string; sizeBytes: number; sha256: string; originalName: string };
  createdBy: { id: string; email: string };
  archivedAt: string | null;
  archivedBy: { id: string; email: string } | null;
  canRemove: boolean;
}

interface ListBody {
  items: AttachmentBody[];
  canAdd: boolean;
  limit: number;
}

/**
 * Attachments of an incident (lot P2-04).
 * Tenant A: C1 ── S1, S2; tenant B: CB ── SB.
 */
describe('incident attachments (lot P2-04)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let adminA: Account;
  let tokenA: string;
  let tokenB: string;
  const id = {} as Record<'C1' | 'S1' | 'S2' | 'CB' | 'SB', string>;
  const value = {} as Record<'nearMiss' | 'minor', string>;
  let reporterAccount: Account;
  let reporter: string;
  let colleague: string;
  let qualifier: string;

  const server = () => request(app.getHttpServer());
  const api = (token: string) => {
    const auth = { Authorization: `Bearer ${token}` };
    return {
      get: (url: string) => server().get(`${BASE}${url}`).set(auth),
      post: (url: string, body: object = {}) => server().post(`${BASE}${url}`).set(auth).send(body),
      put: (url: string, body: object) => server().put(`${BASE}${url}`).set(auth).send(body),
    };
  };
  const http = (token: string) => ({
    post: (url: string, body: object = {}) =>
      server().post(`/api/v1${url}`).set('Authorization', `Bearer ${token}`).send(body),
    get: (url: string) => server().get(`/api/v1${url}`).set('Authorization', `Bearer ${token}`),
  });
  const attach = (
    token: string,
    incidentId: string,
    content: Buffer,
    fields: {
      id?: string;
      caption?: string;
      originalSize?: number;
      name?: string;
      /** `X-Content-SHA256`, as announced by the client. */
      sha?: string;
    } = {},
  ) => {
    let req = server()
      .post(`${BASE}/${incidentId}/attachments`)
      .set('Authorization', `Bearer ${token}`);
    if (fields.sha !== undefined) req = req.set('X-Content-SHA256', fields.sha);
    if (fields.id) req = req.field('id', fields.id);
    if (fields.caption !== undefined) req = req.field('caption', fields.caption);
    if (fields.originalSize !== undefined) {
      req = req.field('originalSize', String(fields.originalSize));
    }
    return req.attach('file', content, { filename: fields.name ?? 'photo.png' });
  };
  const list = async (token: string, incidentId: string) =>
    (await api(token).get(`/${incidentId}/attachments`).expect(200)).body as ListBody;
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
  let counter = 0;
  async function accountWith(
    permissions: readonly PermissionKey[],
    scope?: { type: 'company' | 'site'; id: string },
  ): Promise<Account> {
    counter += 1;
    return addUser(owner, adminA, `attach-user${String(counter)}`, { permissions, scope });
  }
  const userWith = async (...args: Parameters<typeof accountWith>) =>
    tokenOf(await accountWith(...args));

  async function draft(token = reporter, siteId = id.S1): Promise<IncidentBody> {
    return (
      await api(token)
        .post('', {
          siteId,
          occurredAtLocal: utcToZonedLocal(new Date(Date.now() - 3_600_000), ZONE),
          eventTypeId: value.nearMiss,
          severityId: value.minor,
          title: 'Fuite sur raccord',
          description: 'Égouttures sous la pompe P-12.',
        })
        .expect(201)
    ).body as IncidentBody;
  }
  async function act(token: string, incident: IncidentBody, action: string, reason?: string) {
    return (
      await api(token)
        .post(`/${incident.id}/transitions`, {
          action,
          version: incident.version,
          ...(reason === undefined ? {} : { reason }),
        })
        .expect(200)
    ).body as IncidentBody;
  }
  const submitted = async (token = reporter, siteId = id.S1) =>
    act(token, await draft(token, siteId), 'submit');
  /** Reported by `reporter` on S1, closed by the administrator. */
  async function closed(): Promise<IncidentBody> {
    const reviewed = await act(tokenA, await submitted(), 'review');
    const qualified = (
      await api(tokenA)
        .put(`/${reviewed.id}/qualification`, {
          version: reviewed.version,
          eventTypeId: value.nearMiss,
          actualSeverityId: value.minor,
          potentialSeverityId: value.minor,
        })
        .expect(200)
    ).body as IncidentBody;
    return act(tokenA, await act(tokenA, qualified, 'propose_closure'), 'close');
  }

  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, adminA.tenantId, async () => (await owner.query<T>(sql, values)).rows);
  const auditOf = (incidentId: string, prefix = 'incident.attachment') =>
    sqlA<{ action: string; actor_user_id: string | null; metadata: Record<string, unknown> }>(
      `SELECT action, actor_user_id, metadata FROM audit_events
        WHERE resource_id = $1 AND action LIKE $2 ORDER BY occurred_at, id`,
      [incidentId, `${prefix}%`],
    );

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'attach-alpha', { administrator: true });
    const adminB = await seedAccount(owner, 'attach-bravo', { administrator: true });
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
    const classify = async (kind: 'EVENT_TYPE' | 'SEVERITY', code: string) =>
      (
        await http(tokenA)
          .post('/incident-classification/values', {
            kind,
            code,
            rank: 1,
            labels: { fr: code, en: code },
          })
          .expect(201)
      ).body.id as string;
    value.nearMiss = await classify('EVENT_TYPE', 'NEAR_MISS');
    value.minor = await classify('SEVERITY', 'MINOR');

    reporterAccount = await accountWith([READ, REPORT], { type: 'site', id: id.S1 });
    reporter = await tokenOf(reporterAccount);
    colleague = await userWith([READ, REPORT], { type: 'site', id: id.S1 });
    qualifier = await userWith([READ, QUALIFY], { type: 'site', id: id.S1 });
  });

  afterAll(async () => {
    await owner?.end();
    await app?.close();
  });

  // ------------------------------------------------------------ adding

  describe('adding', () => {
    it('attaches a photo with its caption and both weights, audited and in the history', async () => {
      const incident = await submitted();
      const photo = SAMPLE_FILES.png();
      const added = (
        await attach(reporter, incident.id, photo, {
          caption: '  Vue du raccord  ',
          originalSize: 4_200_000,
          name: 'IMG_0001.png',
        }).expect(201)
      ).body as AttachmentBody;
      expect(added).toMatchObject({
        caption: 'Vue du raccord',
        originalSizeBytes: 4_200_000,
        file: { mediaType: 'image/png', sizeBytes: photo.byteLength, sha256: sha256(photo) },
        createdBy: { id: reporterAccount.userId },
        archivedAt: null,
        canRemove: true,
      });

      const listed = await list(reporter, incident.id);
      expect(listed).toMatchObject({ canAdd: true, limit: INCIDENT_ATTACHMENT_LIMIT });
      expect(listed.items.map((item) => item.id)).toEqual([added.id]);

      const [event] = await auditOf(incident.id);
      expect(event).toMatchObject({
        action: 'incident.attachment_added',
        actor_user_id: reporterAccount.userId,
        metadata: {
          number: incident.number,
          attachmentId: added.id,
          fileId: added.file.id,
          sha256: sha256(photo),
          mediaType: 'image/png',
          sizeBytes: photo.byteLength,
          originalSizeBytes: 4_200_000,
        },
      });
      const history = (await api(reporter).get(`/${incident.id}/history`).expect(200)).body as {
        action: string;
      }[];
      expect(history.map((entry) => entry.action)).toContain('incident.attachment_added');
    });

    it('lets the reporter attach to their draft, which nobody else sees', async () => {
      const mine = await draft();
      const added = (await attach(reporter, mine.id, pdf('draft')).expect(201))
        .body as AttachmentBody;
      expect((await list(reporter, mine.id)).items.map((item) => item.id)).toEqual([added.id]);
      await api(colleague).get(`/${mine.id}/attachments`).expect(404);
      await attach(colleague, mine.id, pdf('other')).expect(404);
      await api(tokenA).post(`/${mine.id}/attachments/${added.id}/download-link`).expect(404);
    });

    it('a colleague reporting on the site adds a photo to a submitted incident', async () => {
      const incident = await submitted();
      await attach(colleague, incident.id, pdf('colleague')).expect(201);
      // Whoever only reads sees it, but may add nothing.
      const reader = await userWith([READ], { type: 'site', id: id.S1 });
      const seen = await list(reader, incident.id);
      expect(seen.canAdd).toBe(false);
      expect(seen.items).toHaveLength(1);
      expect(seen.items[0]?.canRemove).toBe(false);
    });

    it('a retried upload under the same identifier adds the attachment once', async () => {
      const incident = await submitted();
      const clientId = uuidv7();
      const content = pdf('retry');
      const first = (await attach(reporter, incident.id, content, { id: clientId }).expect(201))
        .body as AttachmentBody;
      const again = (await attach(reporter, incident.id, content, { id: clientId }).expect(201))
        .body as AttachmentBody;
      expect(again).toEqual(first);
      const [{ count }] = (await sqlA<{ count: string }>(
        'SELECT count(*) FROM incident_attachments WHERE incident_id = $1',
        [incident.id],
      )) as [{ count: string }];
      expect(count).toBe('1');
      expect(
        await sqlA('SELECT id FROM stored_files WHERE sha256 = $1', [sha256(content)]),
      ).toHaveLength(1);
      expect(await auditOf(incident.id)).toHaveLength(1);
      // The same identifier with another content, or on another incident: a conflict.
      const refused = await attach(reporter, incident.id, pdf('changed'), { id: clientId }).expect(
        409,
      );
      expect(refused.body.details).toEqual({ reason: 'id_taken' });
      const elsewhere = await submitted();
      await attach(reporter, elsewhere.id, content, { id: clientId }).expect(409);
    });

    it('recognises the type from the content and validates the fields', async () => {
      const incident = await submitted();
      const refused = await attach(reporter, incident.id, SAMPLE_FILES.windowsExecutable(), {
        name: 'photo.jpg',
      }).expect(415);
      expect(refused.body.details).toEqual({ reason: 'file_type_not_allowed' });
      await attach(reporter, incident.id, pdf('x'), { originalSize: 0 }).expect(400);
      await attach(reporter, incident.id, pdf('x'), { caption: 'x'.repeat(201) }).expect(400);
      expect((await list(reporter, incident.id)).items).toEqual([]);
      expect(
        await sqlA('SELECT id FROM stored_files WHERE sha256 = $1', [sha256(pdf('x'))]),
      ).toEqual([]);
    });

    it(`keeps at most ${String(INCIDENT_ATTACHMENT_LIMIT)} active attachments`, async () => {
      const incident = await submitted();
      const added: AttachmentBody[] = [];
      for (let index = 0; index < INCIDENT_ATTACHMENT_LIMIT; index += 1) {
        added.push(
          (await attach(reporter, incident.id, pdf(`limit-${String(index)}`)).expect(201))
            .body as AttachmentBody,
        );
      }
      expect((await list(reporter, incident.id)).canAdd).toBe(false);
      const refused = await attach(reporter, incident.id, pdf('one-too-many')).expect(409);
      expect(refused.body.details).toEqual({ reason: 'too_many_attachments' });
      // A removed attachment frees its place.
      await api(reporter)
        .post(`/${incident.id}/attachments/${added[0]?.id ?? ''}/archive`)
        .expect(200);
      await attach(reporter, incident.id, pdf('one-too-many')).expect(201);
    });
  });

  // ------------------------------------------------------------ removing and reading

  describe('removing and downloading', () => {
    it('its author removes it; it stays listed, traced and downloadable', async () => {
      const incident = await submitted();
      const content = pdf('remove');
      const added = (await attach(reporter, incident.id, content).expect(201))
        .body as AttachmentBody;
      // Another reporter of the site may not remove it.
      const view = await list(colleague, incident.id);
      expect(view.items[0]?.canRemove).toBe(false);
      await api(colleague).post(`/${incident.id}/attachments/${added.id}/archive`).expect(403);

      const removed = (
        await api(reporter).post(`/${incident.id}/attachments/${added.id}/archive`).expect(200)
      ).body as AttachmentBody;
      expect(removed).toMatchObject({
        archivedBy: { id: reporterAccount.userId },
        canRemove: false,
      });
      expect(removed.archivedAt).not.toBeNull();
      const again = await api(reporter)
        .post(`/${incident.id}/attachments/${added.id}/archive`)
        .expect(409);
      expect(again.body.details).toEqual({ reason: 'already_removed' });
      expect((await list(reporter, incident.id)).items).toMatchObject([{ id: added.id }]);

      const link = (
        await api(reporter)
          .post(`/${incident.id}/attachments/${added.id}/download-link`)
          .expect(200)
      ).body as { url: string; expiresAt: string };
      const fetched = await fetchContent(link.url).expect(200);
      expect(sha256(fetched.body as Buffer)).toBe(sha256(content));
      expect((await auditOf(incident.id)).map((event) => event.action)).toEqual([
        'incident.attachment_added',
        'incident.attachment_removed',
        'incident.attachment_download_link_issued',
      ]);
    });

    it('a qualifier of the site removes any attachment', async () => {
      const incident = await submitted();
      const added = (await attach(colleague, incident.id, pdf('qualifier')).expect(201))
        .body as AttachmentBody;
      expect((await list(qualifier, incident.id)).items[0]?.canRemove).toBe(true);
      await api(qualifier).post(`/${incident.id}/attachments/${added.id}/archive`).expect(200);
    });

    it('a file of an incident is never reached through /files', async () => {
      const incident = await submitted();
      const added = (await attach(reporter, incident.id, pdf('files')).expect(201))
        .body as AttachmentBody;
      const files = (await http(tokenA).get('/files?pageSize=100').expect(200)).body as {
        items: { id: string }[];
      };
      expect(files.items.map((item) => item.id)).not.toContain(added.file.id);
      await http(tokenA).get(`/files/${added.file.id}`).expect(404);
      await http(tokenA).post(`/files/${added.file.id}/download-link`).expect(404);
    });
  });

  // ------------------------------------------------------------ closed incidents

  describe('a closed or rejected incident', () => {
    it('takes no attachment change, and the database agrees', async () => {
      const done = await closed();
      // Attached while it could be, then rejected.
      const before = await submitted();
      const added = (await attach(reporter, before.id, pdf('before-close')).expect(201))
        .body as AttachmentBody;
      const rejected = await act(tokenA, before, 'reject', 'Doublon');

      for (const incident of [done, rejected]) {
        const refused = await attach(reporter, incident.id, pdf('late')).expect(409);
        expect(refused.body.details).toEqual({ reason: 'not_editable' });
        expect((await list(reporter, incident.id)).canAdd).toBe(false);
      }
      const removal = await api(tokenA)
        .post(`/${rejected.id}/attachments/${added.id}/archive`)
        .expect(409);
      expect(removal.body.details).toEqual({ reason: 'not_editable' });
      expect((await list(tokenA, rejected.id)).items[0]?.canRemove).toBe(false);

      // Directly in the database: the trigger refuses it too.
      const fileId = (
        await sqlA<{ id: string }>('SELECT file_id AS id FROM incident_attachments WHERE id = $1', [
          added.id,
        ])
      )[0]?.id;
      expect(
        await sqlState(() =>
          sqlA(
            'UPDATE incident_attachments SET archived_at = now(), archived_by = $2 WHERE id = $1',
            [added.id, adminA.userId],
          ),
        ),
      ).toBe('42501');
      // A new attachment row on the closed incident (its file reused: the trigger runs first).
      expect(
        await sqlState(() =>
          sqlA(
            `INSERT INTO incident_attachments (id, tenant_id, incident_id, file_id, created_by)
             VALUES ($1, $2, $3, $4, $5)`,
            [uuidv7(), adminA.tenantId, done.id, fileId, adminA.userId],
          ),
        ),
      ).toBe('42501');
    });

    it('the database refuses a deletion, a change, or a second removal', async () => {
      const incident = await submitted();
      const added = (await attach(reporter, incident.id, pdf('db')).expect(201))
        .body as AttachmentBody;
      expect(
        await sqlState(() => sqlA('DELETE FROM incident_attachments WHERE id = $1', [added.id])),
      ).toBe('42501');
      expect(
        await sqlState(() =>
          sqlA("UPDATE incident_attachments SET caption = 'autre' WHERE id = $1", [added.id]),
        ),
      ).toBe('42501');
      expect(
        await sqlState(() =>
          sqlA('UPDATE incident_attachments SET archived_at = now() WHERE id = $1', [added.id]),
        ),
      ).toBe('23514');
      await api(reporter).post(`/${incident.id}/attachments/${added.id}/archive`).expect(200);
      expect(
        await sqlState(() =>
          sqlA(
            'UPDATE incident_attachments SET archived_at = now(), archived_by = created_by WHERE id = $1',
            [added.id],
          ),
        ),
      ).toBe('42501');
    });
  });

  // ------------------------------------------------------------ content fingerprint (P5-05)

  describe('content fingerprint (lot P5-05)', () => {
    const fileCount = async () =>
      Number((await sqlA<{ n: string }>('SELECT count(*) AS n FROM stored_files'))[0]?.n);
    const reasonOf = (body: unknown) => (body as { details?: { reason?: string } }).details?.reason;

    it('a matching X-Content-SHA256, in either case, is accepted', async () => {
      const incident = await submitted();
      const photo = pdf('hash-ok');
      const added = (
        await attach(reporter, incident.id, photo, { sha: sha256(photo).toUpperCase() }).expect(201)
      ).body as AttachmentBody;
      expect(added.file.sha256).toBe(sha256(photo));
    });

    it('a different fingerprint stores nothing: no file, no attachment, no audit', async () => {
      const incident = await submitted();
      const files = await fileCount();
      const refused = await attach(reporter, incident.id, pdf('received'), {
        id: uuidv7(),
        sha: sha256(pdf('taken on the device')),
      }).expect(422);
      expect(refused.body).toMatchObject({ code: 'BAD_REQUEST' });
      expect(reasonOf(refused.body)).toBe('content_hash_mismatch');
      expect(await fileCount()).toBe(files);
      expect((await list(reporter, incident.id)).items).toHaveLength(0);
      expect(await auditOf(incident.id)).toEqual([]);
    });

    it('an unreadable fingerprint is refused, never ignored', async () => {
      const incident = await submitted();
      for (const sha of ['abc', 'z'.repeat(64), `${sha256(pdf('x'))}0`]) {
        const refused = await attach(reporter, incident.id, pdf('unreadable'), { sha }).expect(400);
        expect(reasonOf(refused.body)).toBe('content_hash_required');
      }
      expect((await list(reporter, incident.id)).items).toHaveLength(0);
    });

    describe('from a field device', () => {
      let session: DeviceSessionResponse;
      const receipts = (key: string) =>
        sqlA<{ outcome: string; http_status: number; error_reason: string | null }>(
          `SELECT outcome, http_status, error_reason FROM sync_receipts
            WHERE event_key = $1 ORDER BY received_at, id`,
          [key],
        );
      const fromDevice = (
        incidentId: string,
        content: Buffer,
        options: { id: string; key: string; sha?: string },
      ) => {
        let req = server()
          .post(`${BASE}/${incidentId}/attachments`)
          .set('Authorization', `Bearer ${session.accessToken}`)
          .set('X-Device-Id', session.deviceId)
          .set('Idempotency-Key', options.key);
        if (options.sha !== undefined) req = req.set('X-Content-SHA256', options.sha);
        return req.field('id', options.id).attach('file', content, { filename: 'photo.pdf' });
      };

      beforeAll(async () => {
        app.get(RateLimiter).reset();
        session = (
          await server()
            .post('/api/v1/auth/device/login')
            .send({
              organization: reporterAccount.organization,
              email: reporterAccount.email,
              password: reporterAccount.password,
              device: {
                id: uuidv7(),
                label: 'DÉMO Tablette',
                platform: 'ANDROID',
                appVersion: '0.1.0',
              },
            })
            .expect(200)
        ).body as DeviceSessionResponse;
      });

      it('must announce the fingerprint: refused, nothing stored, a refused receipt', async () => {
        const incident = await submitted();
        const files = await fileCount();
        const key = uuidv7();
        const refused = await fromDevice(incident.id, pdf('device-nohash'), {
          id: uuidv7(),
          key,
        }).expect(400);
        expect(reasonOf(refused.body)).toBe('content_hash_required');
        expect(await fileCount()).toBe(files);
        expect(await receipts(key)).toEqual([
          { outcome: 'REFUSED', http_status: 400, error_reason: 'content_hash_required' },
        ]);
      });

      it('a photo damaged on the way: nothing stored, no audit, a refused receipt', async () => {
        const incident = await submitted();
        const files = await fileCount();
        const key = uuidv7();
        await fromDevice(incident.id, pdf('damaged'), {
          id: uuidv7(),
          key,
          sha: sha256(pdf('as taken')),
        }).expect(422);
        expect(await fileCount()).toBe(files);
        expect(await auditOf(incident.id)).toEqual([]);
        expect(await receipts(key)).toEqual([
          { outcome: 'REFUSED', http_status: 422, error_reason: 'content_hash_mismatch' },
        ]);
      });

      it('sent again after a lost answer: one file, one audit, the second answer says replayed', async () => {
        const incident = await submitted();
        const photo = pdf('device-replay');
        const options = { id: uuidv7(), key: uuidv7(), sha: sha256(photo) };
        const files = await fileCount();
        const first = await fromDevice(incident.id, photo, options).expect(201);
        expect(first.headers['idempotent-replayed']).toBeUndefined();
        const again = await fromDevice(incident.id, photo, options).expect(201);
        expect(again.headers['idempotent-replayed']).toBe('true');
        expect(again.body).toEqual(first.body);
        expect(await fileCount()).toBe(files + 1);
        expect((await auditOf(incident.id)).map((row) => row.action)).toEqual([
          'incident.attachment_added',
        ]);
        expect((await receipts(options.key)).map((row) => row.outcome)).toEqual([
          'ACCEPTED',
          'REPLAYED',
        ]);
      });
    });

    describe('isolation and permissions of the upload with a fingerprint', () => {
      const photo = pdf('cc-hash');
      const sha = sha256(photo);

      it('CC-2: a reader without incident:report is refused even with a correct fingerprint', async () => {
        const incident = await submitted();
        const readerOnly = await userWith([READ]);
        await attach(readerOnly, incident.id, photo, { sha }).expect(403);
        const nobody = await userWith([]);
        await attach(nobody, incident.id, photo, { sha }).expect(403);
        expect((await list(reporter, incident.id)).items).toHaveLength(0);
      });

      it('CC-1: another tenant gets the answer of an unknown incident', async () => {
        const incident = await submitted();
        const foreign = await attach(tokenB, incident.id, photo, { sha }).expect(404);
        const unknown = await attach(tokenB, uuidv7(), photo, { sha }).expect(404);
        expect({ ...foreign.body, requestId: undefined }).toEqual({
          ...unknown.body,
          requestId: undefined,
        });
      });

      it('scope: a reporter of S1 gets 404 on an incident of S2', async () => {
        const onS2 = await submitted(tokenA, id.S2);
        await attach(reporter, onS2.id, photo, { sha }).expect(404);
        expect((await list(tokenA, onS2.id)).items).toHaveLength(0);
      });
    });
  });

  // ------------------------------------------------------------ CC-1 / CC-2 / scope

  describe('isolation and permissions', () => {
    let onS1: IncidentBody;
    let onS1File: AttachmentBody;
    let onS2: IncidentBody;
    let onS2File: AttachmentBody;

    beforeAll(async () => {
      onS1 = await submitted();
      onS1File = (await attach(reporter, onS1.id, pdf('cc-s1')).expect(201)).body as AttachmentBody;
      onS2 = await submitted(tokenA, id.S2);
      onS2File = (await attach(tokenA, onS2.id, pdf('cc-s2')).expect(201)).body as AttachmentBody;
    });

    const routes = (incident: IncidentBody, attachment: AttachmentBody): EndpointCase[] => [
      { method: 'get', url: `${BASE}/${incident.id}/attachments` },
      { method: 'post', url: `${BASE}/${incident.id}/attachments/${attachment.id}/archive` },
      { method: 'post', url: `${BASE}/${incident.id}/attachments/${attachment.id}/download-link` },
    ];

    it('CC-2: reading needs incident:read, adding incident:report', async () => {
      const nobody = await userWith([]);
      for (const route of routes(onS1, onS1File)) {
        await expectPermissionRequired(app, route, nobody);
      }
      const readerOnly = await userWith([READ]);
      await server()
        .post(`${BASE}/${onS1.id}/attachments`)
        .attach('file', pdf('anonymous'), { filename: 'a.pdf' })
        .expect(401);
      const refused = await attach(readerOnly, onS1.id, pdf('reader')).expect(403);
      expect(refused.body).toMatchObject({ code: 'FORBIDDEN' });
      expect((await list(reporter, onS1.id)).items).toHaveLength(1);
    });

    it('CC-1: a user of another tenant gets the answer of an unknown incident', async () => {
      for (const route of routes(onS1, onS1File)) {
        await expectInvisibleAcrossTenants(
          app,
          route,
          route.url.replace(onS1.id, uuidv7()),
          tokenB,
        );
      }
      const foreign = await attach(tokenB, onS1.id, pdf('foreign')).expect(404);
      const unknown = await attach(tokenB, uuidv7(), pdf('foreign')).expect(404);
      expect({ ...foreign.body, requestId: undefined }).toEqual({
        ...unknown.body,
        requestId: undefined,
      });
      // An attachment of another incident is unknown on this one.
      await api(tokenA).post(`/${onS2.id}/attachments/${onS1File.id}/download-link`).expect(404);
    });

    it('scope: a reporter of S1 neither sees nor adds to an incident of S2', async () => {
      for (const route of routes(onS2, onS2File)) {
        await expectInvisibleOutsideScope(
          app,
          route,
          route.url.replace(onS2.id, uuidv7()),
          reporter,
        );
      }
      await attach(reporter, onS2.id, pdf('scope')).expect(404);
      // Reading everywhere, reporting on S1 only: S2 is read, never added to.
      const account = await accountWith([READ]);
      await grantPermissions(owner, account, [REPORT], { type: 'site', id: id.S1 });
      const token = await tokenOf(account);
      expect((await list(token, onS2.id)).canAdd).toBe(false);
      await attach(token, onS2.id, pdf('scope-2')).expect(403);
      expect((await list(token, onS1.id)).canAdd).toBe(true);
    });
  });
});
