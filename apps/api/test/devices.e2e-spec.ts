import { type DeviceSessionResponse, type DeviceView, PERMISSIONS } from '@qhse/shared';
import type pg from 'pg';
import request from 'supertest';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { uuidv7 } from '../src/tenancy/index.js';
import { createTestApp, type TestApp } from './create-test-app.js';
import {
  type Account,
  addUser,
  FakeClock,
  openSession,
  refresh,
  refreshCookieOf,
  seedAccount,
} from './support/auth.js';
import { createOwnerClient, resetDatabase } from './support/db.js';
import {
  expectInvisibleAcrossTenants,
  expectListExcludes,
  expectPermissionRequired,
} from './support/endpoint-contract.js';
import { asTenant, sqlState } from './support/tenants.js';

const API = '/api/v1';
const DAY = 24 * 3600;
const CHECK_VIOLATION = '23514';
const reasonOf = (body: unknown) => (body as { details?: { reason?: string } }).details?.reason;
const strip = (body: Record<string, unknown>) => ({ ...body, requestId: undefined });

/**
 * Field devices and their sessions (lot P5-01, ADR 0011): login with the refresh token
 * in the body, rotation and reuse, long sessions, revocation, own devices, isolation.
 */
describe('Devices (lot P5-01)', () => {
  let app: TestApp;
  let clock: FakeClock;
  let owner: pg.Client;
  let alpha: Account;
  let bravo: Account;
  /** A field agent of tenant A, without any role. */
  let agent: Account;
  /** Holds `device:manage` on the whole tenant A. */
  let managerA: Account;
  let managerB: Account;

  const server = () => request(app.getHttpServer());
  const bearer = (token: string) => ({
    get: (url: string) => server().get(`${API}${url}`).set('Authorization', `Bearer ${token}`),
    post: (url: string, body: object = {}) =>
      server().post(`${API}${url}`).set('Authorization', `Bearer ${token}`).send(body),
  });
  const describeDevice = (overrides: object = {}) => ({
    id: uuidv7(),
    label: 'DÉMO Tablette de quart',
    platform: 'ANDROID',
    appVersion: '0.1.0',
    ...overrides,
  });
  const deviceLogin = (account: Account, device: object, password = account.password) =>
    server()
      .post(`${API}/auth/device/login`)
      .send({ organization: account.organization, email: account.email, password, device });
  const deviceRefresh = (refreshToken: string) =>
    server().post(`${API}/auth/device/refresh`).send({ refreshToken });
  const sqlOf = <T extends pg.QueryResultRow>(
    account: Account,
    sql: string,
    values: unknown[] = [],
  ) => asTenant(owner, account.tenantId, async () => (await owner.query<T>(sql, values)).rows);
  const auditOf = (account: Account, action: string) =>
    sqlOf<{ resource_id: string; reason: string | null; metadata: Record<string, unknown> }>(
      account,
      'SELECT resource_id, reason, metadata FROM audit_events WHERE action = $1 ORDER BY occurred_at, id',
      [action],
    );
  async function signIn(account: Account, device: object = describeDevice()) {
    app.get(RateLimiter).reset();
    const res = await deviceLogin(account, device).expect(200);
    return res.body as DeviceSessionResponse;
  }
  const tokenOf = async (account: Account) => {
    app.get(RateLimiter).reset();
    return (await openSession(app, account)).accessToken;
  };

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    alpha = await seedAccount(owner, 'devices-alpha');
    bravo = await seedAccount(owner, 'devices-bravo');
    agent = await addUser(owner, alpha, 'agent');
    managerA = await addUser(owner, alpha, 'manager', { permissions: [PERMISSIONS.DEVICE_MANAGE] });
    managerB = await addUser(owner, bravo, 'manager', { permissions: [PERMISSIONS.DEVICE_MANAGE] });
    clock = new FakeClock();
    app = await createTestApp({}, { clock });
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  beforeEach(() => {
    app.get(RateLimiter).reset();
  });

  it('a device login registers the device and returns the refresh token in the body, never in a cookie', async () => {
    const device = describeDevice();
    const res = await deviceLogin(agent, device).expect(200);
    expect(refreshCookieOf(res)).toBeUndefined();
    expect(res.headers['cache-control']).toBe('no-store');
    const body = res.body as DeviceSessionResponse;
    expect(body).toMatchObject({ deviceId: device.id, refreshExpiresIn: 35 * DAY });
    expect(body.refreshToken.startsWith(`${alpha.tenantId}.`)).toBe(true);
    await bearer(body.accessToken).get('/auth/me').expect(200);

    const [row] = await sqlOf<{ user_id: string; label: string; revoked_at: Date | null }>(
      alpha,
      'SELECT user_id, label, revoked_at FROM devices WHERE id = $1',
      [device.id],
    );
    expect(row).toMatchObject({ user_id: agent.userId, label: device.label, revoked_at: null });
    const [session] = await sqlOf<{ expires_at: Date }>(
      alpha,
      'SELECT expires_at FROM auth_sessions WHERE device_id = $1',
      [device.id],
    );
    const days = ((session?.expires_at.getTime() ?? 0) - Date.now()) / (DAY * 1000);
    expect(days).toBeGreaterThan(44.9);
    expect(days).toBeLessThan(45.1);
    expect((await auditOf(alpha, 'device.registered')).map((e) => e.resource_id)).toContain(
      device.id,
    );

    // Logging in again on the same device updates it, without a second registration.
    await deviceLogin(agent, { ...device, appVersion: '0.2.0' }).expect(200);
    const registered = (await auditOf(alpha, 'device.registered')).filter(
      (event) => event.resource_id === device.id,
    );
    expect(registered).toHaveLength(1);
    const [updated] = await sqlOf<{ app_version: string }>(
      alpha,
      'SELECT app_version FROM devices WHERE id = $1',
      [device.id],
    );
    expect(updated?.app_version).toBe('0.2.0');
  });

  it('device login answers identically for an unknown organisation, an unknown account and a wrong password', async () => {
    const device = describeDevice();
    const answers = [];
    for (const [organization, email, password] of [
      ['devices-nowhere', agent.email, agent.password],
      [agent.organization, 'ghost@devices-alpha.example.test', agent.password],
      [agent.organization, agent.email, 'not-the-password'],
    ] as const) {
      app.get(RateLimiter).reset();
      const res = await server()
        .post(`${API}/auth/device/login`)
        .send({ organization, email, password, device })
        .expect(401);
      answers.push(strip(res.body as Record<string, unknown>));
    }
    expect(answers[1]).toEqual(answers[0]);
    expect(answers[2]).toEqual(answers[0]);
    // Nothing was registered by the refused logins.
    expect(await sqlOf(alpha, 'SELECT id FROM devices WHERE id = $1', [device.id])).toEqual([]);
  });

  it('a device refresh rotates the token; replaying a used token later revokes the session and is audited', async () => {
    const first = await signIn(agent);
    const second = (await deviceRefresh(first.refreshToken).expect(200))
      .body as DeviceSessionResponse;
    expect(second.refreshToken).not.toBe(first.refreshToken);
    expect(second.deviceId).toBe(first.deviceId);

    clock.advance(60);
    const reuse = await deviceRefresh(first.refreshToken).expect(401);
    expect(reuse.body).toMatchObject({ code: 'UNAUTHENTICATED' });
    // The whole session is closed: the successor is refused too.
    await deviceRefresh(second.refreshToken).expect(401);
    await bearer(second.accessToken).get('/auth/me').expect(401);
    const events = await auditOf(alpha, 'auth.refresh_reuse_detected');
    expect(events.length).toBeGreaterThan(0);
  });

  it('a browser token is refused by the device refresh, and a device token by the browser refresh', async () => {
    app.get(RateLimiter).reset();
    const browser = await openSession(app, agent);
    await deviceRefresh(browser.cookieValue).expect(401);
    const device = await signIn(agent);
    await refresh(app, `qhse_refresh=${device.refreshToken}`).expect(401);
    // Both stay usable through their own route.
    await refresh(app, browser.cookie).expect(200);
    await deviceRefresh(device.refreshToken).expect(200);
    // The device logout ignores a browser token, and the other way round.
    await server()
      .post(`${API}/auth/device/logout`)
      .send({ refreshToken: browser.cookieValue })
      .expect(204);
  });

  it('a device logout ends that session only; the device stays registered', async () => {
    const device = describeDevice();
    const session = await signIn(agent, device);
    await server()
      .post(`${API}/auth/device/logout`)
      .send({ refreshToken: session.refreshToken })
      .expect(204);
    await deviceRefresh(session.refreshToken).expect(401);
    await bearer(session.accessToken).get('/auth/me').expect(401);
    const [row] = await sqlOf<{ revoked_at: Date | null }>(
      alpha,
      'SELECT revoked_at FROM devices WHERE id = $1',
      [device.id],
    );
    expect(row?.revoked_at).toBeNull();
    await signIn(agent, device);
  });

  it('revoking a device ends its sessions at once; it never logs in again, and a new id does', async () => {
    const device = describeDevice();
    const one = await signIn(agent, device);
    const two = await signIn(agent, device);
    const manager = await tokenOf(managerA);
    const view = (await bearer(manager).get(`/devices/${device.id}`).expect(200))
      .body as DeviceView;
    expect(view).toMatchObject({ status: 'ACTIVE', user: { id: agent.userId } });

    const revoked = (
      await bearer(manager)
        .post(`/devices/${device.id}/revoke`, { version: view.version, reason: 'DÉMO perdu' })
        .expect(200)
    ).body as DeviceView;
    expect(revoked).toMatchObject({ status: 'REVOKED', revokedReason: 'DÉMO perdu' });

    for (const session of [one, two]) {
      await bearer(session.accessToken).get('/auth/me').expect(401);
      await deviceRefresh(session.refreshToken).expect(401);
    }
    const again = await deviceLogin(agent, device).expect(403);
    expect(reasonOf(again.body)).toBe('device_revoked');
    await signIn(agent, describeDevice());

    const [event] = (await auditOf(alpha, 'device.revoked')).filter(
      (entry) => entry.resource_id === device.id,
    );
    expect(event).toMatchObject({ reason: 'DÉMO perdu' });
    expect(event?.metadata).toMatchObject({ userId: agent.userId, sessionsRevoked: 2 });

    // A revoked device cannot be revoked twice; a stale version is refused.
    const twice = await bearer(manager)
      .post(`/devices/${device.id}/revoke`, { version: revoked.version, reason: 'Encore' })
      .expect(409);
    expect(reasonOf(twice.body)).toBe('device_revoked');
    const other = await signIn(agent);
    const stale = await bearer(manager)
      .post(`/devices/${other.deviceId}/revoke`, { version: 7, reason: 'DÉMO' })
      .expect(409);
    expect(reasonOf(stale.body)).toBe('stale_version');
  });

  it('the same device id under another account or another tenant gives the same device_conflict', async () => {
    const device = describeDevice();
    await signIn(agent, device);
    const answers = [];
    for (const account of [managerA, bravo]) {
      app.get(RateLimiter).reset();
      const res = await deviceLogin(account, device).expect(409);
      expect(reasonOf(res.body)).toBe('device_conflict');
      answers.push(strip(res.body as Record<string, unknown>));
    }
    expect(answers[1]).toEqual(answers[0]);
    const [row] = await sqlOf<{ user_id: string }>(
      alpha,
      'SELECT user_id FROM devices WHERE id = $1',
      [device.id],
    );
    expect(row?.user_id).toBe(agent.userId);
  });

  it("my devices: the owner lists and revokes their own; another account's device is 404", async () => {
    const own = await signIn(agent);
    const foreign = await signIn(managerA);
    const mine = (await bearer(own.accessToken).get('/devices/mine').expect(200))
      .body as DeviceView[];
    expect(mine.every((entry) => entry.user.id === agent.userId)).toBe(true);
    expect(mine.map((entry) => entry.id)).toContain(own.deviceId);
    expect(mine.map((entry) => entry.id)).not.toContain(foreign.deviceId);

    const missing = await bearer(own.accessToken)
      .post(`/devices/mine/${uuidv7()}/revoke`, { version: 1, reason: 'DÉMO' })
      .expect(404);
    const hidden = await bearer(own.accessToken)
      .post(`/devices/mine/${foreign.deviceId}/revoke`, { version: 1, reason: 'DÉMO' })
      .expect(404);
    expect(strip(hidden.body as Record<string, unknown>)).toEqual(
      strip(missing.body as Record<string, unknown>),
    );

    const done = await bearer(own.accessToken)
      .post(`/devices/mine/${own.deviceId}/revoke`, { version: 1, reason: 'DÉMO remplacé' })
      .expect(200);
    expect(done.body).toMatchObject({ status: 'REVOKED' });
    await bearer(own.accessToken).get('/auth/me').expect(401);
    await bearer(foreign.accessToken).get('/auth/me').expect(200);
  });

  it('CC-2: the device routes refuse an anonymous caller and a caller without device:manage', async () => {
    const device = await signIn(agent);
    const plain = await tokenOf(agent);
    for (const endpoint of [
      { method: 'get', url: `${API}/devices` },
      { method: 'get', url: `${API}/devices/${device.deviceId}` },
      {
        method: 'post',
        url: `${API}/devices/${device.deviceId}/revoke`,
        body: { version: 1, reason: 'DÉMO' },
      },
    ] as const) {
      await expectPermissionRequired(app, endpoint, plain);
    }
    for (const endpoint of [
      { method: 'get', url: `${API}/devices/mine` },
      { method: 'post', url: `${API}/devices/mine/${device.deviceId}/revoke` },
    ] as const) {
      const anonymous = await server()[endpoint.method](endpoint.url).expect(401);
      expect(anonymous.body).toMatchObject({ code: 'UNAUTHENTICATED' });
    }
    // Nothing was revoked by the refused calls.
    await bearer(device.accessToken).get('/auth/me').expect(200);
  });

  it('CC-1: a device of tenant A does not exist for a device manager of tenant B', async () => {
    const device = await signIn(agent);
    const b = await tokenOf(managerB);
    for (const endpoint of [
      { method: 'get', url: `${API}/devices/${device.deviceId}` },
      {
        method: 'post',
        url: `${API}/devices/${device.deviceId}/revoke`,
        body: { version: 1, reason: 'DÉMO' },
      },
    ] as const) {
      const unknown = endpoint.url.replace(device.deviceId, uuidv7());
      await expectInvisibleAcrossTenants(app, endpoint, unknown, b);
    }
    await expectListExcludes(app, `${API}/devices`, b, [device.deviceId, agent.userId]);
    const mineB = (await bearer(b).get('/devices/mine').expect(200)).body as DeviceView[];
    expect(JSON.stringify(mineB).includes(device.deviceId)).toBe(false);
    // Still usable on the side of A.
    await bearer(device.accessToken).get('/auth/me').expect(200);
  });

  it('the device list of the tenant filters by status, account and text', async () => {
    const manager = await tokenOf(managerA);
    const all = (await bearer(manager).get('/devices?pageSize=100').expect(200)).body as {
      items: DeviceView[];
      total: number;
    };
    expect(all.total).toBe(all.items.length);
    expect(all.items.every((entry) => entry.user.id !== bravo.userId)).toBe(true);
    const revoked = (await bearer(manager).get('/devices?status=REVOKED').expect(200)).body as {
      items: DeviceView[];
    };
    expect(revoked.items.length).toBeGreaterThan(0);
    expect(revoked.items.every((entry) => entry.status === 'REVOKED')).toBe(true);
    const ofManager = (
      await bearer(manager).get(`/devices?userId=${managerA.userId}&pageSize=100`).expect(200)
    ).body as { items: DeviceView[] };
    expect(ofManager.items.every((entry) => entry.user.id === managerA.userId)).toBe(true);
    const byText = (await bearer(manager).get('/devices?search=AGENT@').expect(200)).body as {
      items: DeviceView[];
    };
    expect(byText.items.length).toBeGreaterThan(0);
    expect(byText.items.every((entry) => entry.user.id === agent.userId)).toBe(true);
  });

  it('the database refuses to delete a device, change its owner, reopen a revoked one or bind a session to another account', async () => {
    const active = await signIn(agent);
    const [revoked] = await sqlOf<{ id: string }>(
      alpha,
      'SELECT id FROM devices WHERE revoked_at IS NOT NULL LIMIT 1',
    );
    expect(
      await sqlState(() => sqlOf(alpha, 'DELETE FROM devices WHERE id = $1', [active.deviceId])),
    ).toBe(CHECK_VIOLATION);
    expect(
      await sqlState(() =>
        sqlOf(alpha, 'UPDATE devices SET user_id = $2 WHERE id = $1', [
          active.deviceId,
          managerA.userId,
        ]),
      ),
    ).toBe(CHECK_VIOLATION);
    expect(
      await sqlState(() =>
        sqlOf(
          alpha,
          'UPDATE devices SET revoked_at = NULL, revoked_by = NULL, revoked_reason = NULL WHERE id = $1',
          [revoked?.id],
        ),
      ),
    ).toBe(CHECK_VIOLATION);
    expect(
      await sqlState(() =>
        sqlOf(
          alpha,
          `INSERT INTO auth_sessions (id, tenant_id, user_id, device_id, expires_at)
           VALUES ($1, $2, $3, $4, now() + interval '1 day')`,
          [uuidv7(), alpha.tenantId, managerA.userId, active.deviceId],
        ),
      ),
    ).toBe(CHECK_VIOLATION);
  });

  // Moves the clock: kept last.
  it('a device session outlives a browser session: alive after 30 idle days, ended after 36 more', async () => {
    const session = await signIn(agent);
    app.get(RateLimiter).reset();
    const browser = await openSession(app, agent);
    clock.advance(30 * DAY);
    await refresh(app, browser.cookie).expect(401);
    const next = (await deviceRefresh(session.refreshToken).expect(200))
      .body as DeviceSessionResponse;
    clock.advance(36 * DAY);
    await deviceRefresh(next.refreshToken).expect(401);
  });
});
