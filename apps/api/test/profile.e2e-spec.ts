import type pg from 'pg';
import request from 'supertest';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { uuidv7 } from '../src/tenancy/index.js';
import { createTestApp, type TestApp } from './create-test-app.js';
import { type Account, addUser, openSession, seedAccount } from './support/auth.js';
import { createOwnerClient, resetDatabase } from './support/db.js';
import { asTenant } from './support/tenants.js';

describe('profile: PATCH /auth/me (language preference)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let adminA: Account;
  let memberA: Account;
  let adminB: Account;

  const patch = (token: string | undefined, body: object) => {
    const call = request(app.getHttpServer()).patch('/api/v1/auth/me');
    return (token ? call.set('Authorization', `Bearer ${token}`) : call).send(body);
  };
  const me = (token: string) =>
    request(app.getHttpServer()).get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`);

  async function tokenOf(account: Account): Promise<string> {
    app.get(RateLimiter).reset();
    return (await openSession(app, account)).accessToken;
  }

  async function localeOf(account: Account): Promise<string | null> {
    return asTenant(owner, account.tenantId, async () => {
      const result = await owner.query<{ locale: string | null }>(
        'SELECT locale FROM users WHERE id = $1',
        [account.userId],
      );
      return result.rows[0]?.locale ?? null;
    });
  }

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'profile-alpha', { administrator: true });
    memberA = await addUser(owner, adminA, 'member');
    adminB = await seedAccount(owner, 'profile-bravo', { administrator: true });
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  it('a user without any role saves their language; it survives a new session', async () => {
    const token = await tokenOf(memberA);
    expect((await me(token).expect(200)).body.user.locale).toBeNull();

    const response = await patch(token, { locale: 'en' }).expect(200);
    expect(response.body.user).toEqual({ id: memberA.userId, email: memberA.email, locale: 'en' });

    // A new login returns the saved language.
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({
        organization: memberA.organization,
        email: memberA.email,
        password: memberA.password,
      })
      .expect(200);
    expect(login.body.user.locale).toBe('en');
  });

  it('records the change once in the audit log, and not when nothing changes', async () => {
    const token = await tokenOf(adminA);
    await patch(token, { locale: 'fr' }).expect(200);
    await patch(token, { locale: 'fr' }).expect(200);
    await patch(token, { locale: 'en' }).expect(200);

    const events = await asTenant(owner, adminA.tenantId, async () => {
      const result = await owner.query(
        `SELECT actor_user_id, metadata FROM audit_events WHERE action = 'user.profile_updated' AND resource_id = $1 ORDER BY occurred_at`,
        [adminA.userId],
      );
      return result.rows;
    });
    expect(events).toEqual([
      { actor_user_id: adminA.userId, metadata: { locale: 'fr' } },
      { actor_user_id: adminA.userId, metadata: { locale: 'en' } },
    ]);
  });

  it.each([
    [{ locale: 'pt' }, 'locale'],
    [{ locale: 'FR' }, 'locale'],
    [{ locale: '' }, 'locale'],
    [{}, 'locale'],
    [{ locale: 'fr', email: 'other@example.test' }, ''],
    [{ locale: 'fr', userId: uuidv7() }, ''],
  ])('validates the payload %j', async (body, path) => {
    const token = await tokenOf(memberA);
    const response = await patch(token, body).expect(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(response.body.details[0].path).toBe(path);
  });

  it('CC-2: refused without a valid session', async () => {
    const anonymous = await patch(undefined, { locale: 'en' }).expect(401);
    expect(anonymous.body).toMatchObject({ code: 'UNAUTHENTICATED' });
    await patch('not.a.token', { locale: 'en' }).expect(401);
  });

  it('CC-1: only ever changes the caller — never a user of the same tenant, nor of another tenant', async () => {
    const before = { member: await localeOf(memberA), admin: await localeOf(adminA) };
    const tokenB = await tokenOf(adminB);

    // Every attempt to name another user is rejected by the strict schema.
    await patch(tokenB, { locale: 'fr', userId: memberA.userId }).expect(400);
    await patch(tokenB, { locale: 'fr', tenantId: adminA.tenantId }).expect(400);
    // Headers and query parameters are not read either.
    await patch(tokenB, { locale: 'fr' })
      .set('X-Tenant-Id', adminA.tenantId)
      .query({ userId: memberA.userId })
      .expect(200);

    expect(await localeOf(adminB)).toBe('fr');
    expect({ member: await localeOf(memberA), admin: await localeOf(adminA) }).toEqual(before);
    expect((await me(tokenB).expect(200)).body.tenant.id).toBe(adminB.tenantId);
  });
});
