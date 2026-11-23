import { PERMISSIONS } from '@qhse/shared';
import type pg from 'pg';
import request from 'supertest';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { CaptureMailTransport } from '../src/mail/mail.transport.js';
import { uuidv7 } from '../src/tenancy/index.js';
import { createTestApp, type TestApp } from './create-test-app.js';
import {
  type Account,
  addUser,
  FakeClock,
  openSession,
  refresh,
  seedAccount,
} from './support/auth.js';
import { createOwnerClient, resetDatabase } from './support/db.js';
import {
  expectInvisibleAcrossTenants,
  expectPermissionRequired,
} from './support/endpoint-contract.js';
import { asTenant } from './support/tenants.js';

const STRONG = 'une phrase de passe solide';
const LINK =
  /^http:\/\/localhost:5173\/(activate|reset-password)#([0-9a-f-]{36}\.[A-Za-z0-9_-]{43})$/;

/** Token carried by a link (the part after "#"). */
const tokenOf = (url: string) => (LINK.exec(url)?.[2] as string) ?? '';

describe('user management (lot P1-08)', () => {
  /** No e-mail transport: links are handed to the administrator. */
  let app: TestApp;
  /** E-mail transport captured in memory. */
  let mailApp: TestApp;
  let mailbox: CaptureMailTransport;
  let clock: FakeClock;
  let owner: pg.Client;
  let adminA: Account;
  let adminB: Account;
  let tokenA: string;
  let tokenB: string;

  const as = (target: TestApp, token: string) => {
    const agent = request(target.getHttpServer());
    const auth = { Authorization: `Bearer ${token}` };
    return {
      get: (url: string) => agent.get(`/api/v1${url}`).set(auth),
      post: (url: string, body: object = {}) => agent.post(`/api/v1${url}`).set(auth).send(body),
    };
  };
  const anonymous = (target: TestApp) => ({
    post: (url: string, body: object) =>
      request(target.getHttpServer()).post(`/api/v1${url}`).send(body),
  });

  async function sessionOf(target: TestApp, account: Account) {
    target.get(RateLimiter).reset();
    return openSession(target, account);
  }
  const login = (
    target: TestApp,
    account: Pick<Account, 'organization' | 'email' | 'password'>,
  ) => {
    target.get(RateLimiter).reset();
    return request(target.getHttpServer()).post('/api/v1/auth/login').send({
      organization: account.organization,
      email: account.email,
      password: account.password,
    });
  };
  async function actionsFor(account: Pick<Account, 'tenantId'>, userId: string): Promise<string[]> {
    return asTenant(owner, account.tenantId, async () => {
      const result = await owner.query<{ action: string }>(
        'SELECT action FROM audit_events WHERE resource_id = $1 ORDER BY occurred_at',
        [userId],
      );
      return result.rows.map((row) => row.action);
    });
  }
  async function tokenRows(account: Pick<Account, 'tenantId'>) {
    return asTenant(
      owner,
      account.tenantId,
      async () => (await owner.query('SELECT * FROM account_tokens')).rows,
    );
  }

  /** Invites someone and activates the account; returns it as an `Account`. */
  async function invitedAndActivated(
    target: TestApp,
    token: string,
    tenant: Account,
    email: string,
  ) {
    const invitation = await as(target, token).post('/users/invitations', { email }).expect(201);
    // The link is in the answer without e-mail transport, in the captured e-mail otherwise.
    const url: string =
      invitation.body.link?.url ??
      (mailbox
        .lastTo(email)
        ?.text.split('\n')
        .find((line) => LINK.test(line)) as string);
    await anonymous(target)
      .post('/auth/activate', { token: tokenOf(url), password: STRONG })
      .expect(204);
    return { ...tenant, userId: invitation.body.user.id as string, email, password: STRONG };
  }

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'users-alpha', { administrator: true });
    adminB = await seedAccount(owner, 'users-bravo', { administrator: true });
    clock = new FakeClock();
    app = await createTestApp({}, { clock });
    mailbox = new CaptureMailTransport();
    mailApp = await createTestApp({}, { clock, mail: mailbox });
    tokenA = (await sessionOf(app, adminA)).accessToken;
    tokenB = (await sessionOf(app, adminB)).accessToken;
  });

  afterAll(async () => {
    await Promise.all([app.close(), mailApp.close()]);
    await owner.end();
  });

  beforeEach(() => {
    app.get(RateLimiter).reset();
    mailApp.get(RateLimiter).reset();
  });

  // ------------------------------------------------------------ invitation

  describe('invitation and activation', () => {
    it('without e-mail transport, the administrator receives the activation link', async () => {
      const invitation = await as(app, tokenA)
        .post('/users/invitations', { email: ' New.Hire@Users-Alpha.example.test ' })
        .expect(201);
      expect(invitation.body).toMatchObject({
        user: { email: 'new.hire@users-alpha.example.test', status: 'INVITED', assignments: [] },
        emailSent: false,
        link: { url: expect.stringMatching(LINK), expiresAt: expect.any(String) },
      });
      const hours = (Date.parse(invitation.body.link.expiresAt) - clock.now().getTime()) / 3600_000;
      expect(Math.round(hours)).toBe(72);

      // Invited: cannot log in yet.
      const pending = { ...adminA, email: 'new.hire@users-alpha.example.test', password: STRONG };
      await login(app, pending).expect(401);

      await anonymous(app)
        .post('/auth/activate', { token: tokenOf(invitation.body.link.url), password: STRONG })
        .expect(204);
      const signedIn = await login(app, pending).expect(200);
      expect(signedIn.body.user.email).toBe(pending.email);
      expect(
        (await as(app, tokenA).get(`/users/${invitation.body.user.id}`).expect(200)).body.status,
      ).toBe('ACTIVE');
      expect(await actionsFor(adminA, invitation.body.user.id)).toEqual([
        'user.invited',
        'auth.login_failed', // the attempt before activation
        'user.activated',
        'auth.login_succeeded',
      ]);
    });

    it('stores only a hash of the token', async () => {
      const invitation = await as(app, tokenA)
        .post('/users/invitations', { email: 'hashed@users-alpha.example.test' })
        .expect(201);
      const secret = tokenOf(invitation.body.link.url).split('.')[1] as string;
      const rows = await tokenRows(adminA);
      expect(JSON.stringify(rows)).not.toContain(secret);
      expect(rows.every((row) => /^[0-9a-f]{64}$/.test(row.token_hash))).toBe(true);
    });

    it('a link works once: the second use is refused', async () => {
      const invitation = await as(app, tokenA)
        .post('/users/invitations', { email: 'once@users-alpha.example.test' })
        .expect(201);
      const token = tokenOf(invitation.body.link.url);
      await anonymous(app).post('/auth/activate', { token, password: STRONG }).expect(204);
      const again = await anonymous(app)
        .post('/auth/activate', { token, password: 'une autre phrase solide' })
        .expect(400);
      expect(again.body).toMatchObject({
        code: 'BAD_REQUEST',
        details: { reason: 'invalid_link' },
      });
      await login(app, {
        ...adminA,
        email: 'once@users-alpha.example.test',
        password: STRONG,
      }).expect(200);
    });

    it('an expired link is refused, and a new invitation makes the old link useless', async () => {
      const first = await as(app, tokenA)
        .post('/users/invitations', { email: 'late@users-alpha.example.test' })
        .expect(201);
      const renewed = await as(app, tokenA)
        .post(`/users/${first.body.user.id}/invitation`)
        .expect(200);
      expect(renewed.body.link.url).not.toBe(first.body.link.url);
      // The first link was invalidated by the new invitation, although not expired.
      await anonymous(app)
        .post('/auth/activate', { token: tokenOf(first.body.link.url), password: STRONG })
        .expect(400);

      clock.advance(73 * 3600);
      try {
        await anonymous(app)
          .post('/auth/activate', { token: tokenOf(renewed.body.link.url), password: STRONG })
          .expect(400);
        const fresh = (await sessionOf(app, adminA)).accessToken;
        const third = await as(app, fresh)
          .post(`/users/${first.body.user.id}/invitation`)
          .expect(200);
        await anonymous(app)
          .post('/auth/activate', { token: tokenOf(third.body.link.url), password: STRONG })
          .expect(204);
      } finally {
        clock.advance(-73 * 3600);
      }
    });

    it('every unusable link gets the same answer', async () => {
      const reset = await as(app, tokenA)
        .post(`/users/${adminA.userId}/password-reset`)
        .expect(200);
      const answers = await Promise.all([
        anonymous(app).post('/auth/activate', {
          token: `${uuidv7()}.${'a'.repeat(43)}`,
          password: STRONG,
        }),
        anonymous(app).post('/auth/activate', {
          token: tokenOf(reset.body.link.url),
          password: STRONG,
        }), // a reset link
        anonymous(app).post('/auth/activate', {
          token: tokenOf(reset.body.link.url).replace(adminA.tenantId, adminB.tenantId),
          password: STRONG,
        }),
      ]);
      for (const answer of answers) {
        expect(answer.status).toBe(400);
        expect({ ...answer.body, requestId: undefined }).toEqual({
          code: 'BAD_REQUEST',
          message: 'This link is invalid or has expired',
          details: { reason: 'invalid_link' },
          requestId: undefined,
        });
      }
    });

    it('the password policy is applied on the server (400)', async () => {
      const invitation = await as(app, tokenA)
        .post('/users/invitations', { email: 'policy@users-alpha.example.test' })
        .expect(201);
      const token = tokenOf(invitation.body.link.url);
      for (const [password, problem] of [
        ['azertyuiop123', 'too_common'],
        ['policy-2026!', 'too_personal'],
      ] as const) {
        const response = await anonymous(app)
          .post('/auth/activate', { token, password })
          .expect(400);
        expect(response.body).toMatchObject({ details: { reason: 'weak_password', problem } });
      }
      const short = await anonymous(app)
        .post('/auth/activate', { token, password: 'court' })
        .expect(400);
      expect(short.body.code).toBe('VALIDATION_FAILED');
      // Refused attempts do not consume the link.
      await anonymous(app).post('/auth/activate', { token, password: STRONG }).expect(204);
    });

    it('the same e-mail is refused twice in a tenant, accepted in another tenant', async () => {
      const email = 'twice@shared.example.test';
      await as(app, tokenA).post('/users/invitations', { email }).expect(201);
      const duplicate = await as(app, tokenA)
        .post('/users/invitations', { email: email.toUpperCase() })
        .expect(409);
      expect(duplicate.body).toMatchObject({
        code: 'CONFLICT',
        details: { reason: 'email_taken' },
      });
      await as(app, tokenB).post('/users/invitations', { email }).expect(201);
    });

    it('a link is never kept by the idempotency mechanism', async () => {
      const key = `invite-key-${uuidv7()}`;
      await as(app, tokenA)
        .post('/users/invitations', { email: 'nokey@users-alpha.example.test' })
        .set('Idempotency-Key', key)
        .expect(201);
      const stored = await asTenant(
        owner,
        adminA.tenantId,
        async () =>
          (
            await owner.query('SELECT count(*)::int AS n FROM idempotency_keys WHERE key = $1', [
              key,
            ])
          ).rows[0]?.n,
      );
      expect(stored).toBe(0);
    });
  });

  // ---------------------------------------------------------------- e-mail

  describe('with an e-mail transport', () => {
    let tokenMailA: string;
    beforeAll(async () => {
      tokenMailA = (await sessionOf(mailApp, adminA)).accessToken;
    });

    it('sends the invitation in the language chosen for the user, and does not return the link', async () => {
      const invitation = await as(mailApp, tokenMailA)
        .post('/users/invitations', { email: 'english@users-alpha.example.test', locale: 'en' })
        .expect(201);
      expect(invitation.body).toMatchObject({ emailSent: true, link: null });

      const mail = mailbox.lastTo('english@users-alpha.example.test');
      expect(mail?.subject).toBe('Invitation to QHSE Manager — users-alpha (DEMO)');
      expect(mail?.text).toContain('expires in 72 hours');
      const url = mail?.text.split('\n').find((line) => LINK.test(line)) as string;
      await anonymous(mailApp)
        .post('/auth/activate', { token: tokenOf(url), password: STRONG })
        .expect(204);
    });

    it('in French by default', async () => {
      await as(mailApp, tokenMailA)
        .post('/users/invitations', { email: 'francais@users-alpha.example.test' })
        .expect(201);
      expect(mailbox.lastTo('francais@users-alpha.example.test')?.subject).toBe(
        'Invitation à QHSE Manager — users-alpha (DEMO)',
      );
    });

    it('"forgot password" answers the same whether the account exists or not, and e-mails a 1-hour link only to a real account', async () => {
      const user = await invitedAndActivated(
        mailApp,
        tokenMailA,
        adminA,
        'forgetful@users-alpha.example.test',
      );
      const before = mailbox.outbox.length;
      const answers = await Promise.all([
        anonymous(mailApp).post('/auth/password/forgot', {
          organization: 'users-alpha',
          email: user.email,
        }),
        anonymous(mailApp).post('/auth/password/forgot', {
          organization: 'users-alpha',
          email: 'nobody@users-alpha.example.test',
        }),
        anonymous(mailApp).post('/auth/password/forgot', {
          organization: 'no-such-org',
          email: user.email,
        }),
      ]);
      for (const answer of answers) {
        expect(answer.status).toBe(202);
        expect(answer.body).toEqual({});
      }
      await new Promise((resolve) => setTimeout(resolve, 50)); // the e-mail leaves after the answer
      expect(mailbox.outbox.length).toBe(before + 1);
      const mail = mailbox.lastTo(user.email);
      expect(mail?.subject).toBe('Réinitialisation de votre mot de passe QHSE Manager');
      expect(mail?.text).toContain('expire dans 1 heure(s)');

      // The reset link works once and ends every session.
      const session = await sessionOf(mailApp, user);
      const url = mail?.text.split('\n').find((line) => LINK.test(line)) as string;
      await anonymous(mailApp)
        .post('/auth/password/reset', { token: tokenOf(url), password: 'nouvelle phrase solide' })
        .expect(204);
      await refresh(mailApp, session.cookie).expect(401);
      await login(mailApp, user).expect(401);
      await login(mailApp, { ...user, password: 'nouvelle phrase solide' }).expect(200);
      await anonymous(mailApp)
        .post('/auth/password/reset', { token: tokenOf(url), password: 'encore une autre phrase' })
        .expect(400);
      expect(await actionsFor(adminA, user.userId)).toEqual(
        expect.arrayContaining(['auth.password_reset_requested', 'auth.password_reset']),
      );
    });

    it('without e-mail transport "forgot password" answers the same and issues nothing', async () => {
      const before = (await tokenRows(adminA)).length;
      await anonymous(app)
        .post('/auth/password/forgot', { organization: 'users-alpha', email: adminA.email })
        .expect(202);
      expect((await tokenRows(adminA)).length).toBe(before);
    });
  });

  // -------------------------------------------------- disable and password

  describe('disabling, enabling and passwords', () => {
    it('disabling ends every session at once; enabling lets the user back in', async () => {
      const user = await invitedAndActivated(
        app,
        tokenA,
        adminA,
        'worker@users-alpha.example.test',
      );
      const session = await sessionOf(app, user);

      const disabled = await as(app, tokenA).post(`/users/${user.userId}/disable`).expect(200);
      expect(disabled.body.status).toBe('DISABLED');
      await refresh(app, session.cookie).expect(401);
      await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${session.accessToken}`)
        .expect(401);
      await login(app, user).expect(401);
      await as(app, tokenA).post(`/users/${user.userId}/disable`).expect(200); // idempotent

      expect(
        (await as(app, tokenA).post(`/users/${user.userId}/enable`).expect(200)).body.status,
      ).toBe('ACTIVE');
      await login(app, user).expect(200);
      expect(await actionsFor(adminA, user.userId)).toEqual(
        expect.arrayContaining(['user.disabled', 'user.enabled']),
      );
    });

    it('disabling an invited account cancels its link; enabling it makes it invited again', async () => {
      const invitation = await as(app, tokenA)
        .post('/users/invitations', { email: 'cancelled@users-alpha.example.test' })
        .expect(201);
      await as(app, tokenA).post(`/users/${invitation.body.user.id}/disable`).expect(200);
      await anonymous(app)
        .post('/auth/activate', { token: tokenOf(invitation.body.link.url), password: STRONG })
        .expect(400);
      expect(
        (await as(app, tokenA).post(`/users/${invitation.body.user.id}/enable`).expect(200)).body
          .status,
      ).toBe('INVITED');
    });

    it('nobody disables their own account, and the last administrator cannot be disabled', async () => {
      const self = await as(app, tokenA).post(`/users/${adminA.userId}/disable`).expect(403);
      expect(self.body.details).toEqual({ reason: 'self_disable' });

      const manager = await addUser(owner, adminA, 'user-manager', {
        permissions: [PERMISSIONS.USER_MANAGE, PERMISSIONS.USER_READ],
      });
      const managerToken = (await sessionOf(app, manager)).accessToken;
      const last = await as(app, managerToken).post(`/users/${adminA.userId}/disable`).expect(409);
      expect(last.body.details).toEqual({ reason: 'last_administrator' });
    });

    it("changing one's password ends the other sessions, keeps the current one", async () => {
      const user = await invitedAndActivated(
        app,
        tokenA,
        adminA,
        'changer@users-alpha.example.test',
      );
      const current = await sessionOf(app, user);
      const other = await sessionOf(app, user);
      const change = (body: object) =>
        request(app.getHttpServer())
          .post('/api/v1/auth/password')
          .set('Authorization', `Bearer ${current.accessToken}`)
          .send(body);

      const wrong = await change({
        currentPassword: 'pas le bon mot de passe',
        newPassword: 'nouvelle phrase solide',
      }).expect(400);
      expect(wrong.body.details).toEqual({ reason: 'wrong_password' });
      const weak = await change({ currentPassword: STRONG, newPassword: 'qwertyuiop123' }).expect(
        400,
      );
      expect(weak.body.details).toMatchObject({ reason: 'weak_password' });

      await change({ currentPassword: STRONG, newPassword: 'nouvelle phrase solide' }).expect(204);
      await refresh(app, other.cookie).expect(401);
      await refresh(app, current.cookie).expect(200);
      await login(app, { ...user, password: 'nouvelle phrase solide' }).expect(200);
      expect(await actionsFor(adminA, user.userId)).toContain('auth.password_changed');
    });

    it('an administrator issues a 24-hour reset link for an active account', async () => {
      const user = await invitedAndActivated(app, tokenA, adminA, 'lost@users-alpha.example.test');
      const reset = await as(app, tokenA).post(`/users/${user.userId}/password-reset`).expect(200);
      expect(reset.body).toMatchObject({
        emailSent: false,
        link: { url: expect.stringContaining('/reset-password#') },
      });
      const hours = (Date.parse(reset.body.link.expiresAt) - clock.now().getTime()) / 3600_000;
      expect(Math.round(hours)).toBe(24);
      await anonymous(app)
        .post('/auth/password/reset', {
          token: tokenOf(reset.body.link.url),
          password: 'nouvelle phrase solide',
        })
        .expect(204);
      await login(app, { ...user, password: 'nouvelle phrase solide' }).expect(200);
    });
  });

  // ------------------------------------------------------------ CC-1 / CC-2

  describe('CC-1, CC-2 and rate limiting', () => {
    let invited: string;
    beforeAll(async () => {
      invited = (
        await as(app, tokenA)
          .post('/users/invitations', { email: 'cc@users-alpha.example.test' })
          .expect(201)
      ).body.user.id;
    });

    it('CC-2: 401 without a token, 403 without the permission, on every administration endpoint', async () => {
      const reader = await addUser(owner, adminA, 'reader', {
        permissions: [PERMISSIONS.USER_READ],
      });
      const readerToken = (await sessionOf(app, reader)).accessToken;
      const nobody = await addUser(owner, adminA, 'nobody');
      const nobodyToken = (await sessionOf(app, nobody)).accessToken;

      await expectPermissionRequired(
        app,
        { method: 'get', url: `/api/v1/users/${invited}` },
        nobodyToken,
      );
      for (const endpoint of [
        {
          method: 'post',
          url: '/api/v1/users/invitations',
          body: { email: 'x@users-alpha.example.test' },
        },
        { method: 'post', url: `/api/v1/users/${invited}/invitation` },
        { method: 'post', url: `/api/v1/users/${invited}/password-reset` },
        { method: 'post', url: `/api/v1/users/${invited}/disable` },
        { method: 'post', url: `/api/v1/users/${invited}/enable` },
      ] as const) {
        await expectPermissionRequired(app, endpoint, readerToken);
      }
      await request(app.getHttpServer())
        .post('/api/v1/auth/password')
        .send({ currentPassword: 'x', newPassword: STRONG })
        .expect(401);
    });

    it('CC-1: a user of tenant A does not exist for an administrator of tenant B', async () => {
      const unknown = uuidv7();
      for (const [endpoint, unknownUrl] of [
        [{ method: 'get', url: `/api/v1/users/${invited}` }, `/api/v1/users/${unknown}`],
        [
          { method: 'post', url: `/api/v1/users/${invited}/invitation` },
          `/api/v1/users/${unknown}/invitation`,
        ],
        [
          { method: 'post', url: `/api/v1/users/${invited}/password-reset` },
          `/api/v1/users/${unknown}/password-reset`,
        ],
        [
          { method: 'post', url: `/api/v1/users/${invited}/disable` },
          `/api/v1/users/${unknown}/disable`,
        ],
        [
          { method: 'post', url: `/api/v1/users/${invited}/enable` },
          `/api/v1/users/${unknown}/enable`,
        ],
      ] as const) {
        await expectInvisibleAcrossTenants(app, endpoint, unknownUrl, tokenB);
      }
      expect((await as(app, tokenA).get(`/users/${invited}`).expect(200)).body.status).toBe(
        'INVITED',
      );
    });

    it('public routes are rate-limited per address', async () => {
      for (let i = 0; i < 5; i += 1) {
        await anonymous(app)
          .post('/auth/password/forgot', {
            organization: 'users-alpha',
            email: `x${String(i)}@example.test`,
          })
          .expect(202);
      }
      const limited = await anonymous(app)
        .post('/auth/password/forgot', { organization: 'users-alpha', email: 'y@example.test' })
        .expect(429);
      expect(limited.body.code).toBe('RATE_LIMITED');

      for (let i = 0; i < 20; i += 1) {
        await anonymous(app)
          .post('/auth/activate', { token: `${uuidv7()}.${'b'.repeat(43)}`, password: STRONG })
          .expect(400);
      }
      await anonymous(app)
        .post('/auth/activate', { token: `${uuidv7()}.${'b'.repeat(43)}`, password: STRONG })
        .expect(429);
    });
  });
});
