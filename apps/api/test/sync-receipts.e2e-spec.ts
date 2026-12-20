import { type DeviceSessionResponse, PERMISSIONS, type SyncReceiptView } from '@qhse/shared';
import type pg from 'pg';
import request from 'supertest';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { uuidv7 } from '../src/tenancy/index.js';
import { createTestApp, type TestApp } from './create-test-app.js';
import { type Account, addUser, openSession, seedAccount } from './support/auth.js';
import { createOwnerClient, resetDatabase } from './support/db.js';
import { expectListExcludes, expectPermissionRequired } from './support/endpoint-contract.js';
import { asTenant, sqlState } from './support/tenants.js';

const API = '/api/v1';
const CHECK_VIOLATION = '23514';
const RECORDED_AT = '2026-12-19T14:05:00+01:00';
const reasonOf = (body: unknown) => (body as { details?: { reason?: string } }).details?.reason;

interface ReceiptRow {
  id: string;
  user_id: string;
  device_id: string;
  event_key: string | null;
  method: string;
  route: string;
  client_recorded_at: Date | null;
  outcome: string;
  http_status: number;
  error_code: string | null;
  error_reason: string | null;
}

/**
 * Sync log (lot P5-02, ADR 0012, § 2): every write a field device sends leaves exactly
 * one receipt (accepted, replayed, refused, conflict), refusals included, with
 * references only; the log is read and exported with dedicated permissions.
 */
describe('Sync receipts (lot P5-02)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let alpha: Account;
  let bravo: Account;
  /** A field agent of tenant A who manages the organisation and the worked hours. */
  let agent: Account;
  /** Holds `sync-log:read` on the whole tenant A. */
  let readerA: Account;
  /** Holds `sync-log:read` and `sync-log:export` on the whole tenant A. */
  let exporterA: Account;
  let readerB: Account;
  let session: DeviceSessionResponse;

  const server = () => request(app.getHttpServer());
  const bearer = (token: string) => ({
    get: (url: string) => server().get(`${API}${url}`).set('Authorization', `Bearer ${token}`),
  });
  /** A request as the device sends it: its id, its event key, its local time. */
  const fromDevice = (
    method: 'get' | 'post' | 'patch',
    url: string,
    options: {
      body?: object;
      key?: string | null;
      deviceId?: string;
      token?: string;
    } = {},
  ) => {
    const agent = server();
    let call = agent[method](`${API}${url}`)
      .set('Authorization', `Bearer ${options.token ?? session.accessToken}`)
      .set('X-Device-Id', options.deviceId ?? session.deviceId)
      .set('X-Client-Recorded-At', RECORDED_AT);
    if (options.key !== null) call = call.set('Idempotency-Key', options.key ?? uuidv7());
    return options.body ? call.send(options.body) : call;
  };
  const sqlOf = <T extends pg.QueryResultRow>(
    account: Account,
    sql: string,
    values: unknown[] = [],
  ) => asTenant(owner, account.tenantId, async () => (await owner.query<T>(sql, values)).rows);
  const receiptsOf = (account: Account) =>
    sqlOf<ReceiptRow>(account, 'SELECT * FROM sync_receipts ORDER BY received_at, id');
  /** Runs one device call and returns the receipts it left. */
  async function receiptsLeftBy(
    account: Account,
    call: () => Promise<request.Response>,
  ): Promise<{ response: request.Response; receipts: ReceiptRow[] }> {
    const before = new Set((await receiptsOf(account)).map((row) => row.id));
    const response = await call();
    const receipts = (await receiptsOf(account)).filter((row) => !before.has(row.id));
    return { response, receipts };
  }
  const companyCountOf = async (code: string) =>
    (
      await sqlOf<{ n: string }>(alpha, 'SELECT count(*) AS n FROM companies WHERE code = $1', [
        code,
      ])
    )[0]?.n;
  async function signInDevice(account: Account): Promise<DeviceSessionResponse> {
    app.get(RateLimiter).reset();
    const res = await server()
      .post(`${API}/auth/device/login`)
      .send({
        organization: account.organization,
        email: account.email,
        password: account.password,
        device: { id: uuidv7(), label: 'DÉMO Tablette', platform: 'ANDROID', appVersion: '0.1.0' },
      })
      .expect(200);
    return res.body as DeviceSessionResponse;
  }
  const tokenOf = async (account: Account) => {
    app.get(RateLimiter).reset();
    return (await openSession(app, account)).accessToken;
  };
  const company = (code: string, id: string = uuidv7()) => ({
    id,
    code,
    name: `DÉMO Société ${code}`,
  });

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    alpha = await seedAccount(owner, 'sync-alpha');
    bravo = await seedAccount(owner, 'sync-bravo');
    agent = await addUser(owner, alpha, 'agent', {
      permissions: [PERMISSIONS.ORGANIZATION_MANAGE, PERMISSIONS.WORKED_HOURS_MANAGE],
    });
    readerA = await addUser(owner, alpha, 'reader', { permissions: [PERMISSIONS.SYNC_LOG_READ] });
    exporterA = await addUser(owner, alpha, 'exporter', {
      permissions: [PERMISSIONS.SYNC_LOG_READ, PERMISSIONS.SYNC_LOG_EXPORT],
    });
    readerB = await addUser(owner, bravo, 'reader', {
      permissions: [PERMISSIONS.SYNC_LOG_READ, PERMISSIONS.SYNC_LOG_EXPORT],
    });
    app = await createTestApp();
    session = await signInDevice(agent);
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  it('an accepted write leaves one receipt in its unit of work, with references only', async () => {
    const key = `evt-${uuidv7()}`;
    const { response, receipts } = await receiptsLeftBy(alpha, () =>
      fromDevice('post', '/companies', { body: company('SYNC-OK'), key }),
    );
    expect(response.status).toBe(201);
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({
      user_id: agent.userId,
      device_id: session.deviceId,
      event_key: key,
      method: 'POST',
      route: '/api/v1/companies',
      outcome: 'ACCEPTED',
      http_status: 201,
      error_code: null,
      error_reason: null,
    });
    expect(receipts[0]?.client_recorded_at?.toISOString()).toBe('2026-12-19T13:05:00.000Z');
    // No body, no business data: neither the code nor the name of the company.
    const serialized = JSON.stringify(receipts[0]);
    expect(serialized.includes('SYNC-OK')).toBe(false);
    expect(serialized.includes('DÉMO Société')).toBe(false);
  });

  it('a replay of the same event leaves one REPLAYED receipt and writes nothing twice', async () => {
    const key = `evt-${uuidv7()}`;
    const body = company('SYNC-REPLAY');
    await fromDevice('post', '/companies', { body, key }).expect(201);
    const { response, receipts } = await receiptsLeftBy(alpha, () =>
      fromDevice('post', '/companies', { body, key }),
    );
    expect(response.status).toBe(201);
    expect(response.headers['idempotent-replayed']).toBe('true');
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({ event_key: key, outcome: 'REPLAYED', http_status: 201 });
    expect(await companyCountOf('SYNC-REPLAY')).toBe('1');
  });

  it('refusals (400, 404, 422) and a conflict (409) each leave exactly one receipt with its stable code', async () => {
    const taken = company('SYNC-TAKEN');
    await fromDevice('post', '/companies', { body: taken }).expect(201);

    const cases = [
      {
        call: () => fromDevice('post', '/companies', { body: { id: uuidv7(), code: '' } }),
        expected: { outcome: 'REFUSED', http_status: 400, error_code: 'VALIDATION_FAILED' },
      },
      {
        call: () =>
          fromDevice('patch', `/companies/${uuidv7()}`, { body: { version: 1, name: 'DÉMO' } }),
        expected: { outcome: 'REFUSED', http_status: 404, error_code: 'NOT_FOUND' },
      },
      {
        call: () => fromDevice('post', '/worked-hours/import', { body: { content: 'nonsense' } }),
        expected: {
          outcome: 'REFUSED',
          http_status: 422,
          error_reason: 'import_invalid',
        },
      },
      {
        call: () =>
          fromDevice('post', '/companies', { body: { ...taken, name: 'DÉMO Autre nom' } }),
        expected: {
          outcome: 'CONFLICT',
          http_status: 409,
          error_code: 'CONFLICT',
          error_reason: 'id_taken',
        },
      },
    ];
    for (const { call, expected } of cases) {
      const { response, receipts } = await receiptsLeftBy(alpha, call);
      expect([response.status, receipts.length]).toEqual([expected.http_status, 1]);
      expect(receipts[0]).toMatchObject({ ...expected, user_id: agent.userId });
      expect(receipts[0]?.error_code).toBe((response.body as { code: string }).code);
    }
    expect(await companyCountOf('SYNC-TAKEN')).toBe('1');
  });

  it('a right removed while the device was offline: the route refuses, the receipt says so, nothing is written', async () => {
    const field = await addUser(owner, alpha, 'field', {
      permissions: [PERMISSIONS.ORGANIZATION_MANAGE],
    });
    const device = await signInDevice(field);
    // The role is withdrawn while the device holds an event recorded offline.
    await sqlOf(alpha, 'DELETE FROM role_assignments WHERE user_id = $1', [field.userId]);

    const { response, receipts } = await receiptsLeftBy(alpha, () =>
      fromDevice('post', '/companies', {
        body: company('SYNC-OFFLINE'),
        token: device.accessToken,
        deviceId: device.deviceId,
      }),
    );
    expect(response.status).toBe(403);
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({
      user_id: field.userId,
      device_id: device.deviceId,
      outcome: 'REFUSED',
      http_status: 403,
      error_code: 'FORBIDDEN',
    });
    expect(await companyCountOf('SYNC-OFFLINE')).toBe('0');
    const audit = await sqlOf(
      alpha,
      `SELECT 1 FROM audit_events WHERE action = 'company.created' AND actor_user_id = $1`,
      [field.userId],
    );
    expect(audit).toHaveLength(0);
  });

  it('a write without its event key is refused with a receipt; a read leaves none', async () => {
    const missing = await receiptsLeftBy(alpha, () =>
      fromDevice('post', '/companies', { body: company('SYNC-NOKEY'), key: null }),
    );
    expect(missing.response.status).toBe(400);
    expect(reasonOf(missing.response.body)).toBe('idempotency_key_required');
    expect(missing.receipts).toHaveLength(1);
    expect(missing.receipts[0]).toMatchObject({
      event_key: null,
      outcome: 'REFUSED',
      error_reason: 'idempotency_key_required',
    });
    expect(await companyCountOf('SYNC-NOKEY')).toBe('0');

    // Reads are checked (the device must be the session's) but never recorded,
    // whether they are answered or refused.
    const read = await receiptsLeftBy(alpha, () => fromDevice('get', '/auth/me'));
    expect(read.response.status).toBe(200);
    expect(read.receipts).toHaveLength(0);
    const refusedRead = await receiptsLeftBy(alpha, () => fromDevice('get', '/companies'));
    expect(refusedRead.response.status).toBe(403);
    expect(refusedRead.receipts).toHaveLength(0);
  });

  it("a browser session or another device's session naming this device gets 401 device_revoked, and no receipt", async () => {
    const browser = await tokenOf(agent);
    const other = await signInDevice(agent);
    for (const call of [
      () => fromDevice('post', '/companies', { body: company('SYNC-WEB'), token: browser }),
      () =>
        fromDevice('post', '/companies', { body: company('SYNC-OTHER'), token: other.accessToken }),
      () => fromDevice('get', '/companies', { token: browser }),
      () => fromDevice('get', '/companies', { deviceId: uuidv7() }),
    ]) {
      const { response, receipts } = await receiptsLeftBy(alpha, call);
      expect(response.status).toBe(401);
      expect(response.body).toMatchObject({ code: 'UNAUTHENTICATED' });
      expect(reasonOf(response.body)).toBe('device_revoked');
      expect(receipts).toHaveLength(0);
    }
    expect(await companyCountOf('SYNC-WEB')).toBe('0');
    expect(await companyCountOf('SYNC-OTHER')).toBe('0');
  });

  it('the log lists receipts newest first and filters by device, user, outcome and period', async () => {
    const reader = await tokenOf(readerA);
    const all = (await bearer(reader).get('/sync-receipts?pageSize=100').expect(200)).body as {
      items: SyncReceiptView[];
      total: number;
    };
    expect(all.total).toBe((await receiptsOf(alpha)).length);
    expect(all.items[0]).toMatchObject({
      device: { id: expect.any(String), label: 'DÉMO Tablette' },
      user: { email: expect.any(String) },
    });
    const times = all.items.map((item) => item.receivedAt);
    expect([...times].sort().reverse()).toEqual(times);

    const conflicts = (await bearer(reader).get('/sync-receipts?outcome=CONFLICT').expect(200))
      .body as { items: SyncReceiptView[] };
    expect(conflicts.items.length).toBeGreaterThan(0);
    expect(conflicts.items.every((item) => item.outcome === 'CONFLICT')).toBe(true);

    const mine = (
      await bearer(reader)
        .get(`/sync-receipts?deviceId=${session.deviceId}&pageSize=100`)
        .expect(200)
    ).body as { items: SyncReceiptView[] };
    expect(mine.items.every((item) => item.device.id === session.deviceId)).toBe(true);
    const byUser = (await bearer(reader).get(`/sync-receipts?userId=${readerA.userId}`).expect(200))
      .body as { total: number };
    expect(byUser.total).toBe(0);

    const today = new Date().toISOString().slice(0, 10);
    const inPeriod = (
      await bearer(reader)
        .get(`/sync-receipts?receivedFrom=${today}&receivedTo=${today}&pageSize=1`)
        .expect(200)
    ).body as { total: number };
    expect(inPeriod.total).toBe(all.total);
    const before = (
      await bearer(reader)
        .get('/sync-receipts?receivedFrom=2000-01-01&receivedTo=2000-01-31')
        .expect(200)
    ).body as { total: number };
    expect(before.total).toBe(0);
    await bearer(reader)
      .get('/sync-receipts?receivedFrom=2026-12-20&receivedTo=2026-12-01')
      .expect(400);
  });

  it('the export holds the rows of the list, is audited, and needs sync-log:export', async () => {
    const reader = await tokenOf(readerA);
    const exporter = await tokenOf(exporterA);
    const list = (
      await bearer(exporter).get('/sync-receipts?outcome=REFUSED&pageSize=100').expect(200)
    ).body as { total: number };
    const csv = await bearer(exporter)
      .get('/sync-receipts/export?format=csv&locale=fr&outcome=REFUSED')
      .expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    const lines = csv.text
      .replace(/^\uFEFF/, '')
      .trim()
      .split(/\r?\n/);
    expect(lines[0]).toContain('Résultat');
    expect(lines).toHaveLength(list.total + 1);
    expect(lines.slice(1).every((line) => line.includes('Refusé'))).toBe(true);

    const audit = await sqlOf<{ metadata: { rows: number; filters: Record<string, unknown> } }>(
      alpha,
      `SELECT metadata FROM audit_events WHERE action = 'sync_log.exported' AND actor_user_id = $1`,
      [exporterA.userId],
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]?.metadata).toMatchObject({ rows: list.total, filters: { outcome: 'REFUSED' } });

    const refused = await bearer(reader).get('/sync-receipts/export?format=csv').expect(403);
    expect(refused.body).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('CC-2: the log routes refuse an anonymous caller and a caller without the permission', async () => {
    const plain = await tokenOf(agent);
    for (const url of [`${API}/sync-receipts`, `${API}/sync-receipts/export?format=csv`]) {
      await expectPermissionRequired(app, { method: 'get', url }, plain);
    }
  });

  it('CC-1: tenant B sees none of the receipts of tenant A, in its list or its export', async () => {
    const b = await tokenOf(readerB);
    const ids = (await receiptsOf(alpha)).map((row) => row.id);
    expect(ids.length).toBeGreaterThan(0);
    const listed = await expectListExcludes(app, `${API}/sync-receipts?pageSize=100`, b, [
      ...ids,
      session.deviceId,
      agent.userId,
    ]);
    expect(listed.total).toBe(0);
    const exported = await bearer(b).get('/sync-receipts/export?format=csv').expect(200);
    expect(exported.text.includes(session.deviceId)).toBe(false);
    expect(
      exported.text
        .replace(/^\uFEFF/, '')
        .trim()
        .split(/\r?\n/),
    ).toHaveLength(1);
    // Filtering by a device of A gives nothing either.
    const filtered = (
      await bearer(b).get(`/sync-receipts?deviceId=${session.deviceId}`).expect(200)
    ).body as { total: number };
    expect(filtered.total).toBe(0);
  });

  it('scope: sync-log permissions held on one company only open nothing', async () => {
    const [{ id: companyId } = { id: '' }] = await sqlOf<{ id: string }>(
      alpha,
      `SELECT id FROM companies WHERE code = 'SYNC-OK'`,
    );
    const scoped = await addUser(owner, alpha, 'scoped', {
      permissions: [PERMISSIONS.SYNC_LOG_READ, PERMISSIONS.SYNC_LOG_EXPORT],
      scope: { type: 'company', id: companyId },
    });
    const token = await tokenOf(scoped);
    await bearer(token).get('/sync-receipts').expect(403);
    await bearer(token).get('/sync-receipts/export?format=csv').expect(403);
  });

  it('the database keeps receipts append-only and bound to a device of their own user', async () => {
    const [row] = await receiptsOf(alpha);
    if (!row) throw new Error('no receipt');
    for (const sql of [
      `UPDATE sync_receipts SET outcome = 'ACCEPTED' WHERE id = $1`,
      'DELETE FROM sync_receipts WHERE id = $1',
    ]) {
      expect(await sqlState(() => sqlOf(alpha, sql, [row.id]))).toBe(CHECK_VIOLATION);
    }
    expect(
      await sqlState(() =>
        sqlOf(
          alpha,
          `INSERT INTO sync_receipts (id, tenant_id, user_id, device_id, method, route, received_at, outcome, http_status)
           VALUES ($1, $2, $3, $4, 'POST', '/api/v1/companies', now(), 'ACCEPTED', 201)`,
          [uuidv7(), alpha.tenantId, readerA.userId, session.deviceId],
        ),
      ),
    ).toBe(CHECK_VIOLATION);
  });
});
