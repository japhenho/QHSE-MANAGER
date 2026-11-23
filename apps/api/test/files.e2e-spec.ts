import { createHash } from 'node:crypto';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { PERMISSIONS } from '@qhse/shared';
import type pg from 'pg';
import request from 'supertest';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { uuidv7 } from '../src/tenancy/index.js';
import { createTestApp, type TestApp } from './create-test-app.js';
import { type Account, addUser, FakeClock, openSession, seedAccount } from './support/auth.js';
import { createOwnerClient, resetDatabase } from './support/db.js';
import {
  expectInvisibleAcrossTenants,
  expectListExcludes,
  expectPermissionRequired,
} from './support/endpoint-contract.js';
import { SAMPLE_FILES } from './support/sample-files.js';
import { asTenant } from './support/tenants.js';

const PDF = 'application/pdf';
const sha256 = (content: Buffer) => createHash('sha256').update(content).digest('hex');
const UNKNOWN_ID = '0193a000-0000-7000-8000-00000000abcd';
const CONTENT_URL =
  /^http:\/\/localhost:3000\/api\/v1\/files\/content\/([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/;

/** A valid PDF of exactly `size` bytes (padding in a comment after %%EOF). */
function pdfOfSize(size: number): Buffer {
  const base = SAMPLE_FILES.pdf();
  return Buffer.concat([base, Buffer.alloc(size - base.length, 0x25)]);
}

describe('files (lot P1-13)', () => {
  let app: TestApp;
  let clock: FakeClock;
  let owner: pg.Client;
  let adminA: Account;
  let adminB: Account;
  let tokenA: string;
  let tokenB: string;
  const logLines: string[] = [];
  // Set by the test setup (test/support/test-env.js) from the TEST_STORAGE_S3_* variables.
  const storage = {
    endpoint: process.env.STORAGE_S3_ENDPOINT as string,
    bucket: process.env.STORAGE_S3_BUCKET as string,
    accessKeyId: process.env.STORAGE_S3_ACCESS_KEY_ID as string,
    secretAccessKey: process.env.STORAGE_S3_SECRET_ACCESS_KEY as string,
  };
  const s3 = new S3Client({
    endpoint: storage.endpoint,
    region: 'us-east-1',
    forcePathStyle: true,
    credentials: { accessKeyId: storage.accessKeyId, secretAccessKey: storage.secretAccessKey },
  });

  const server = (target: TestApp = app) => request(target.getHttpServer());
  const upload = (
    token: string,
    content: Buffer,
    name: string,
    options: { id?: string; declaredType?: string; target?: TestApp } = {},
  ) => {
    let req = server(options.target).post('/api/v1/files').set('Authorization', `Bearer ${token}`);
    if (options.id) req = req.field('id', options.id);
    return req.attach('file', content, {
      filename: name,
      contentType: options.declaredType ?? 'application/octet-stream',
    });
  };
  const linkFor = (token: string, id: string) =>
    server().post(`/api/v1/files/${id}/download-link`).set('Authorization', `Bearer ${token}`);
  const fetchContent = (url: string, target: TestApp = app) => {
    target.get(RateLimiter).reset();
    return server(target)
      .get(new URL(url).pathname)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      });
  };

  async function rowsOf(account: Account) {
    return asTenant(owner, account.tenantId, async () => {
      const result = await owner.query<{ id: string; storage_key: string; original_name: string }>(
        'SELECT id, storage_key, original_name FROM stored_files ORDER BY created_at',
      );
      return result.rows;
    });
  }
  async function actionsFor(account: Account, fileId: string): Promise<string[]> {
    return asTenant(owner, account.tenantId, async () => {
      const result = await owner.query<{ action: string }>(
        'SELECT action FROM audit_events WHERE resource_id = $1 ORDER BY occurred_at',
        [fileId],
      );
      return result.rows.map((row) => row.action);
    });
  }

  beforeAll(async () => {
    await resetDatabase();
    clock = new FakeClock();
    app = await createTestApp(
      { LOG_LEVEL: 'info' },
      { clock, logStream: { write: (line) => void logLines.push(line) } },
    );
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'files-alpha', { administrator: true });
    adminB = await seedAccount(owner, 'files-beta', { administrator: true });
    app.get(RateLimiter).reset();
    tokenA = (await openSession(app, adminA)).accessToken;
    tokenB = (await openSession(app, adminB)).accessToken;
  });

  afterAll(async () => {
    await owner?.end();
    await app?.close();
    s3.destroy();
  });

  // ---------------------------------------------------------------- upload

  it('stores a PDF: type recognised from the content, hash, server-chosen key', async () => {
    const content = SAMPLE_FILES.pdf();
    const response = await upload(tokenA, content, 'Rapport mensuel.pdf', { declaredType: PDF });

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      originalName: 'Rapport mensuel.pdf',
      mediaType: PDF,
      sizeBytes: content.length,
      sha256: sha256(content),
      scanStatus: 'NOT_SCANNED',
      uploadedBy: { id: adminA.userId, email: adminA.email },
    });
    const id = response.body.id as string;

    const [row] = (await rowsOf(adminA)).filter((file) => file.id === id);
    expect(row?.storage_key).toMatch(
      new RegExp(`^tenants/${adminA.tenantId}/files/${id}/[0-9a-f-]{36}$`),
    );
    const stored = await s3.send(
      new GetObjectCommand({ Bucket: storage.bucket, Key: row?.storage_key }),
    );
    expect(Buffer.from(await (stored.Body?.transformToByteArray() ?? []))).toEqual(content);
    expect(await actionsFor(adminA, id)).toEqual(['file.uploaded']);
  });

  it.each([
    ['png', 'photo.png', 'image/png'],
    [
      'docx',
      'procédure.docx',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ],
  ] as const)('accepts a %s', async (sample, name, mediaType) => {
    const response = await upload(tokenA, SAMPLE_FILES[sample](), name);
    expect(response.status).toBe(201);
    expect(response.body.mediaType).toBe(mediaType);
  });

  it('refuses an executable renamed as a PDF, whatever type the client declares', async () => {
    const before = (await rowsOf(adminA)).length;
    for (const sample of ['windowsExecutable', 'linuxExecutable'] as const) {
      const response = await upload(tokenA, SAMPLE_FILES[sample](), 'facture.pdf', {
        declaredType: PDF,
      });
      expect(response.status).toBe(415);
      expect(response.body).toMatchObject({
        code: 'BAD_REQUEST',
        details: { reason: 'file_type_not_allowed' },
      });
    }
    expect(await rowsOf(adminA)).toHaveLength(before);
  });

  it.each(['html', 'zip', 'docm'] as const)('refuses a %s', async (sample) => {
    const response = await upload(tokenA, SAMPLE_FILES[sample](), `fichier.${sample}`);
    expect(response.status).toBe(415);
    expect(response.body.details).toEqual({ reason: 'file_type_not_allowed' });
  });

  it('keeps the name as cleaned metadata only, never as part of the storage key', async () => {
    const response = await upload(
      tokenA,
      SAMPLE_FILES.pdf(),
      '../../tenants/autre/..\\\\evil‮<script>.exe.pdf',
    );
    expect(response.status).toBe(201);
    expect(response.body.originalName).toBe('evil script .exe.pdf');
    const [row] = (await rowsOf(adminA)).filter((file) => file.id === response.body.id);
    expect(row?.storage_key).toMatch(
      new RegExp(`^tenants/${adminA.tenantId}/files/[0-9a-f-]{36}/[0-9a-f-]{36}$`),
    );
    expect(row?.storage_key).not.toContain('..');
    expect(row?.storage_key).not.toContain('evil');
  });

  it('refuses an empty file and a request without file', async () => {
    const empty = await upload(tokenA, Buffer.alloc(0), 'vide.pdf');
    expect(empty.status).toBe(400);
    expect(empty.body.details).toEqual({ reason: 'file_empty' });

    const missing = await server()
      .post('/api/v1/files')
      .set('Authorization', `Bearer ${tokenA}`)
      .field('id', uuidv7());
    expect(missing.status).toBe(400);
    expect(missing.body.details).toEqual({ reason: 'file_missing' });
  });

  describe('configured limits', () => {
    let limited: TestApp;
    let token: string;

    beforeAll(async () => {
      limited = await createTestApp({ FILE_MAX_BYTES: 1024, FILE_ALLOWED_TYPES: [PDF] });
      limited.get(RateLimiter).reset();
      token = (await openSession(limited, adminA)).accessToken;
    });
    afterAll(async () => {
      await limited?.close();
    });

    it('applies the maximum size on the server', async () => {
      const exact = await upload(token, pdfOfSize(1024), 'limite.pdf', { target: limited });
      expect(exact.status).toBe(201);

      const over = await upload(token, pdfOfSize(1025), 'trop-gros.pdf', { target: limited });
      expect(over.status).toBe(413);
      expect(over.body).toMatchObject({
        code: 'BAD_REQUEST',
        details: { reason: 'file_too_large' },
      });
    });

    it('applies the configured list of types and publishes it', async () => {
      const png = await upload(token, SAMPLE_FILES.png(), 'photo.png', { target: limited });
      expect(png.status).toBe(415);

      const policy = await server(limited)
        .get('/api/v1/files/policy')
        .set('Authorization', `Bearer ${token}`);
      expect(policy.status).toBe(200);
      expect(policy.body).toEqual({ maxBytes: 1024, allowedTypes: [PDF], scanEnabled: false });
    });
  });

  // --------------------------------------------------------- client id

  it('stores a retried upload once (same id, same content) and refuses another content', async () => {
    const id = uuidv7();
    const content = SAMPLE_FILES.pdf();
    const first = await upload(tokenA, content, 'essai.pdf', { id });
    const retried = await upload(tokenA, content, 'essai.pdf', { id });
    expect(first.status).toBe(201);
    expect(retried.status).toBe(201);
    expect(retried.body).toEqual(first.body);
    expect((await rowsOf(adminA)).filter((row) => row.id === id)).toHaveLength(1);
    expect(await actionsFor(adminA, id)).toEqual(['file.uploaded']);

    const other = await upload(tokenA, SAMPLE_FILES.png(), 'autre.png', { id });
    expect(other.status).toBe(409);
    expect(other.body.details).toEqual({ reason: 'id_taken' });

    // The same identifier in another tenant: an ordinary conflict, nothing revealed.
    const foreign = await upload(tokenB, content, 'essai.pdf', { id });
    expect(foreign.status).toBe(409);
    expect({ ...foreign.body, requestId: undefined }).toEqual({
      ...other.body,
      requestId: undefined,
    });
  });

  // ----------------------------------------------------------- download

  describe('download', () => {
    let fileId: string;
    const content = SAMPLE_FILES.pdf();

    beforeAll(async () => {
      fileId = (await upload(tokenA, content, 'Étude d’impact.pdf')).body.id as string;
    });

    it('goes through a short-lived signed link, issued after the permission check', async () => {
      const link = await linkFor(tokenA, fileId);
      expect(link.status).toBe(200);
      expect(link.body.url).toMatch(CONTENT_URL);
      const lifetime = new Date(link.body.expiresAt as string).getTime() - clock.now().getTime();
      expect(lifetime).toBeGreaterThan(290_000);
      expect(lifetime).toBeLessThanOrEqual(300_000);

      const downloaded = await fetchContent(link.body.url as string);
      expect(downloaded.status).toBe(200);
      expect(downloaded.body).toEqual(content);
      expect(downloaded.headers).toMatchObject({
        'content-type': PDF,
        'content-disposition':
          'attachment; filename="_tude d_impact.pdf"; filename*=UTF-8\'\'%C3%89tude%20d%E2%80%99impact.pdf',
        'x-content-type-options': 'nosniff',
        'cache-control': 'private, no-store',
      });
      expect(downloaded.headers['content-security-policy']).toContain('sandbox');
      expect(await actionsFor(adminA, fileId)).toEqual([
        'file.uploaded',
        'file.download_link_issued',
        'file.downloaded',
      ]);
    });

    it('refuses an expired link', async () => {
      const link = await linkFor(tokenA, fileId);
      clock.advance(301);
      try {
        const expired = await fetchContent(link.body.url as string);
        expect(expired.status).toBe(404);
      } finally {
        clock.advance(-301);
      }
    });

    it('refuses a forged or altered link with the answer given to an unknown one', async () => {
      const link = await linkFor(tokenA, fileId);
      const token = CONTENT_URL.exec(link.body.url as string)?.[1] as string;
      const [payload, signature] = token.split('.') as [string, string];
      const otherFile = Buffer.from(
        JSON.stringify({
          ...JSON.parse(Buffer.from(payload, 'base64url').toString()),
          f: UNKNOWN_ID,
        }),
      ).toString('base64url');

      const altered = await fetchContent(`http://x/api/v1/files/content/${otherFile}.${signature}`);
      const garbage = await fetchContent('http://x/api/v1/files/content/not-a-token');
      expect(altered.status).toBe(404);
      expect(garbage.status).toBe(404);
      const strip = (body: Buffer) => ({ ...JSON.parse(body.toString()), requestId: undefined });
      expect(strip(altered.body)).toEqual(strip(garbage.body));
    });

    it('never serves a file whose stored content no longer matches its hash', async () => {
      const tampered = (await upload(tokenA, SAMPLE_FILES.pdf(), 'altéré.pdf')).body.id as string;
      const [row] = (await rowsOf(adminA)).filter((file) => file.id === tampered);
      await s3.send(
        new PutObjectCommand({
          Bucket: storage.bucket,
          Key: row?.storage_key,
          Body: Buffer.concat([SAMPLE_FILES.pdf(), Buffer.from('%modifié')]),
        }),
      );

      const link = await linkFor(tokenA, tampered);
      const response = await fetchContent(link.body.url as string);
      expect(response.status).toBe(500);
      expect(JSON.parse(response.body.toString())).toMatchObject({ code: 'INTERNAL_ERROR' });
      expect(await actionsFor(adminA, tampered)).toEqual([
        'file.uploaded',
        'file.download_link_issued',
        'file.integrity_failed',
      ]);
    });

    it('limits the download route by address', async () => {
      const link = await linkFor(tokenA, fileId);
      app.get(RateLimiter).reset();
      const path = new URL(link.body.url as string).pathname;
      const statuses: number[] = [];
      for (let attempt = 0; attempt < 61; attempt += 1) {
        statuses.push((await server().get(path)).status);
      }
      expect(statuses.slice(0, 60).every((status) => status === 200)).toBe(true);
      expect(statuses[60]).toBe(429);
      app.get(RateLimiter).reset();
    });

    it('keeps download links out of the logs', async () => {
      logLines.length = 0;
      const link = await linkFor(tokenA, fileId);
      const token = CONTENT_URL.exec(link.body.url as string)?.[1] as string;
      await fetchContent(link.body.url as string);
      await fetchContent(`http://x/api/v1/files/content/${token}x`);
      expect(logLines.length).toBeGreaterThan(0);
      const signature = token.split('.')[1] as string;
      expect(logLines.join('\n')).not.toContain(signature);
      expect(logLines.join('\n')).not.toContain(token);
      expect(logLines.join('\n')).toContain('/files/content/[REDACTED]');
    });
  });

  // ------------------------------------------------------- CC-1 / CC-2

  describe('CC-1: a user of another tenant sees nothing of A', () => {
    let fileId: string;
    beforeAll(async () => {
      fileId = (await upload(tokenA, SAMPLE_FILES.pdf(), 'interne.pdf')).body.id as string;
    });

    it('metadata and download link: same answer as an unknown file', async () => {
      await expectInvisibleAcrossTenants(
        app,
        { method: 'get', url: `/api/v1/files/${fileId}` },
        `/api/v1/files/${UNKNOWN_ID}`,
        tokenB,
      );
      await expectInvisibleAcrossTenants(
        app,
        { method: 'post', url: `/api/v1/files/${fileId}/download-link` },
        `/api/v1/files/${UNKNOWN_ID}/download-link`,
        tokenB,
      );
    });

    it('list: none of the files of A', async () => {
      await upload(tokenB, SAMPLE_FILES.pdf(), 'beta.pdf');
      const ids = (await rowsOf(adminA)).map((row) => row.id);
      const list = await expectListExcludes(app, '/api/v1/files', tokenB, ids);
      expect(list.items.length).toBeGreaterThan(0);
    });
  });

  it('CC-2: every file route needs its permission', async () => {
    const fileId = (await upload(tokenA, SAMPLE_FILES.pdf(), 'droits.pdf')).body.id as string;
    const nobody = await addUser(owner, adminA, 'sans-droit');
    const uploader = await addUser(owner, adminA, 'deposant', {
      permissions: [PERMISSIONS.FILE_UPLOAD],
    });
    const reader = await addUser(owner, adminA, 'lecteur', {
      permissions: [PERMISSIONS.FILE_READ],
    });
    app.get(RateLimiter).reset();
    const tokenNobody = (await openSession(app, nobody)).accessToken;
    const tokenUploader = (await openSession(app, uploader)).accessToken;
    const tokenReader = (await openSession(app, reader)).accessToken;

    for (const url of ['/api/v1/files', `/api/v1/files/${fileId}`]) {
      await expectPermissionRequired(app, { method: 'get', url }, tokenUploader);
    }
    await expectPermissionRequired(
      app,
      { method: 'post', url: `/api/v1/files/${fileId}/download-link` },
      tokenUploader,
    );
    await expectPermissionRequired(
      app,
      { method: 'get', url: '/api/v1/files/policy' },
      tokenReader,
    );
    await expectPermissionRequired(app, { method: 'post', url: '/api/v1/files' }, tokenReader);
    await expectPermissionRequired(app, { method: 'get', url: '/api/v1/files' }, tokenNobody);

    expect((await upload(tokenUploader, SAMPLE_FILES.pdf(), 'ok.pdf')).status).toBe(201);
    expect((await linkFor(tokenReader, fileId)).status).toBe(200);
  });

  it('answers 503 when no storage is configured, and stores nothing', async () => {
    const without = await createTestApp({ STORAGE_DRIVER: 'none' });
    try {
      without.get(RateLimiter).reset();
      const token = (await openSession(without, adminA)).accessToken;
      const before = (await rowsOf(adminA)).length;
      const response = await upload(token, SAMPLE_FILES.pdf(), 'x.pdf', { target: without });
      expect(response.status).toBe(503);
      expect(response.body.code).toBe('SERVICE_UNAVAILABLE');
      expect(await rowsOf(adminA)).toHaveLength(before);
    } finally {
      await without.close();
    }
  });
});
