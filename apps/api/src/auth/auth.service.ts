import { Inject, Injectable } from '@nestjs/common';
import {
  type AuthSessionResponse,
  type CurrentUserResponse,
  type DeviceDescription,
  type DeviceLoginRequest,
  type DeviceSessionResponse,
  isLocale,
  type LoginRequest,
  type UpdateProfileRequest,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import { Clock } from '../common/clock.js';
import { ENV, type Env } from '../config/index.js';
import { type Grants, loadGrants } from '../rbac/access-scope.js';
import {
  type RequestOrigin,
  requireTenantContext,
  runInTenantContext,
  TenantDatabase,
  TenantResolver,
  type TenantTransaction,
  uuidv7,
} from '../tenancy/index.js';
import { AccessTokenService, type AccessTokenClaims } from './access-token.service.js';
import {
  deviceConflict,
  deviceRevoked,
  invalidCredentials,
  tooManyAttempts,
  unauthenticated,
} from './auth.errors.js';
import { DEFAULT_LOCKOUT_POLICY, lockSecondsAfter, MemoryLoginThrottle } from './login-throttle.js';
import { PasswordService } from './password.service.js';
import {
  formatRefreshCookie,
  generateRefreshToken,
  hashRefreshToken,
  parseRefreshCookie,
} from './refresh-token.js';

const DAY_MS = 24 * 3600 * 1000;

/** What the controller needs to answer and to set the refresh cookie. */
export interface IssuedSession {
  body: AuthSessionResponse;
  refreshCookie: string;
  refreshCookieMaxAgeSeconds: number;
}

/** A browser session (refresh cookie) or a field-device session (ADR 0011). */
type SessionKind = 'web' | 'device';

const UNIQUE_VIOLATION = 'P2002';
const isUniqueViolation = (error: unknown) =>
  typeof error === 'object' &&
  error !== null &&
  (error as { code?: unknown }).code === UNIQUE_VIOLATION;

type RefreshOutcome =
  | {
      kind: 'ok';
      userId: string;
      sessionId: string;
      deviceId: string | null;
      token: string;
      identity: CurrentUserResponse;
    }
  | { kind: 'rejected' };

/** What a live session grants, and the field device it belongs to (`null` for a browser). */
export interface SessionGrants {
  grants: Grants;
  deviceId: string | null;
}

@Injectable()
export class AuthService {
  private readonly policy = DEFAULT_LOCKOUT_POLICY;
  private readonly unknownTenantThrottle = new MemoryLoginThrottle(this.policy);

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly clock: Clock,
    private readonly db: TenantDatabase,
    private readonly tenants: TenantResolver,
    private readonly passwords: PasswordService,
    private readonly accessTokens: AccessTokenService,
    private readonly audit: AuditService,
  ) {}

  // ------------------------------------------------------------------ login

  async login(input: LoginRequest, origin: RequestOrigin): Promise<IssuedSession> {
    const { tenantId, userId, now } = await this.authenticate(input, origin);
    return runInTenantContext({ tenantId, userId, request: origin }, () =>
      this.db.run(async (tx) => {
        const sessionId = await this.openSession(tx, tenantId, userId, now, null);
        const token = await this.issueRefreshToken(tx, tenantId, sessionId, now, 'web');
        const identity = await this.loadIdentity(tx, tenantId, userId);
        return this.toIssuedSession(identity, { tenantId, userId, sessionId }, token);
      }),
    );
  }

  /**
   * Login of a field device (ADR 0011): same credential checks and same answers as the
   * browser login, then the device is registered (or refreshed) for this account and the
   * session is bound to it. A device id already used by another account, here or in
   * another tenant, gives the same `device_conflict`; a revoked device never logs in
   * again (the application draws a new id).
   */
  async deviceLogin(
    input: DeviceLoginRequest,
    origin: RequestOrigin,
  ): Promise<DeviceSessionResponse> {
    const { tenantId, userId, now } = await this.authenticate(input, origin);
    const issued = await runInTenantContext({ tenantId, userId, request: origin }, () =>
      this.db.run(async (tx) => {
        await this.registerDevice(tx, tenantId, userId, input.device, now);
        const sessionId = await this.openSession(tx, tenantId, userId, now, input.device.id);
        const token = await this.issueRefreshToken(tx, tenantId, sessionId, now, 'device');
        const identity = await this.loadIdentity(tx, tenantId, userId);
        return { identity, sessionId, token };
      }),
    );
    return this.toDeviceSession(
      issued.identity,
      { tenantId, userId, sessionId: issued.sessionId },
      issued.token,
      input.device.id,
    );
  }

  /**
   * Checks the credentials and the lockout. Every failure gives the same answer; the
   * failure counter and its audit event are committed before the error is thrown.
   */
  private async authenticate(
    input: LoginRequest,
    origin: RequestOrigin,
  ): Promise<{ tenantId: string; userId: string; now: Date }> {
    const { organization, email, password } = input;
    const now = this.clock.now();

    const tenantId = await this.tenants.resolveActiveTenantId(organization);
    if (tenantId === null) {
      // No tenant to keep a counter under: same policy, in memory, same answers.
      const key = `${organization}\n${email}`;
      const wait = this.unknownTenantThrottle.lockedFor(key, now);
      if (wait > 0) throw tooManyAttempts(wait);
      await this.passwords.verifyDummy(password);
      this.unknownTenantThrottle.registerFailure(key, now);
      throw invalidCredentials();
    }

    // Unit of work 1: read. The password is verified outside of any transaction, so no
    // pooled connection is held during the (deliberately slow) hash computation.
    const { throttle, user } = await runInTenantContext({ tenantId, request: origin }, () =>
      this.db.run(async (tx) => ({
        throttle: await tx.loginThrottle.findUnique({
          where: { tenantId_email: { tenantId, email } },
        }),
        user: await tx.user.findUnique({ where: { tenantId_email: { tenantId, email } } }),
      })),
    );

    if (throttle?.lockedUntil && throttle.lockedUntil > now) {
      throw tooManyAttempts(Math.ceil((throttle.lockedUntil.getTime() - now.getTime()) / 1000));
    }

    const loginAllowed =
      user !== null &&
      user.status === 'ACTIVE' &&
      user.archivedAt === null &&
      user.passwordHash !== null;
    let passwordMatches = false;
    if (loginAllowed && user.passwordHash !== null) {
      passwordMatches = await this.passwords.verify(user.passwordHash, password);
    } else {
      await this.passwords.verifyDummy(password);
    }

    if (!loginAllowed || !passwordMatches) {
      // Unit of work 2 (failure): committed BEFORE the error is thrown, otherwise the
      // counter and the audit event would be rolled back with it.
      await runInTenantContext({ tenantId, request: origin }, () =>
        this.db.run((tx) => this.registerFailure(tx, tenantId, email, user?.id ?? null, now)),
      );
      throw invalidCredentials();
    }
    return { tenantId, userId: user.id, now };
  }

  /** Opens a session (and resets the failure counter) in the login unit of work. */
  private async openSession(
    tx: TenantTransaction,
    tenantId: string,
    userId: string,
    now: Date,
    deviceId: string | null,
  ): Promise<string> {
    const user = await tx.user.findUnique({ where: { id: userId } });
    if (user) await tx.loginThrottle.deleteMany({ where: { email: user.email } });
    const sessionId = uuidv7();
    const maxDays =
      deviceId === null ? this.env.AUTH_SESSION_MAX_DAYS : this.env.AUTH_DEVICE_SESSION_MAX_DAYS;
    await tx.authSession.create({
      data: {
        id: sessionId,
        tenantId,
        userId,
        deviceId,
        expiresAt: new Date(now.getTime() + maxDays * DAY_MS),
      },
    });
    await this.audit.record(tx, {
      action: 'auth.login_succeeded',
      resource: { type: 'user', id: userId },
      metadata: deviceId === null ? { sessionId } : { sessionId, deviceId },
    });
    return sessionId;
  }

  private async registerDevice(
    tx: TenantTransaction,
    tenantId: string,
    userId: string,
    device: DeviceDescription,
    now: Date,
  ): Promise<void> {
    const existing = await tx.device.findUnique({ where: { id: device.id } });
    if (existing) {
      if (existing.userId !== userId) throw deviceConflict();
      if (existing.revokedAt !== null) throw deviceRevoked();
      await tx.device.update({
        where: { id: device.id },
        data: { label: device.label, appVersion: device.appVersion, lastSeenAt: now },
      });
      return;
    }
    try {
      await tx.device.create({
        data: {
          id: device.id,
          tenantId,
          userId,
          label: device.label,
          platform: device.platform,
          appVersion: device.appVersion,
          lastSeenAt: now,
        },
      });
    } catch (error) {
      // The id exists in another tenant (invisible here): same answer as above.
      if (isUniqueViolation(error)) throw deviceConflict();
      throw error;
    }
    await this.audit.record(tx, {
      action: 'device.registered',
      resource: { type: 'device', id: device.id },
      metadata: { platform: device.platform, appVersion: device.appVersion },
    });
  }

  private async registerFailure(
    tx: TenantTransaction,
    tenantId: string,
    email: string,
    knownUserId: string | null,
    now: Date,
  ): Promise<void> {
    const staleBefore = new Date(now.getTime() - this.policy.resetAfterSeconds * 1000);
    // Atomic increment: two simultaneous failures both count.
    const rows = await tx.$queryRaw<{ failed_count: number }[]>`
      INSERT INTO login_throttles (id, tenant_id, email, failed_count, last_failed_at)
      VALUES (${uuidv7()}::uuid, ${tenantId}::uuid, ${email}, 1, ${now})
      ON CONFLICT (tenant_id, email) DO UPDATE
        SET failed_count = CASE WHEN login_throttles.last_failed_at < ${staleBefore}
                                THEN 1 ELSE login_throttles.failed_count + 1 END,
            last_failed_at = EXCLUDED.last_failed_at
      RETURNING failed_count`;
    const failedCount = rows[0]?.failed_count ?? 1;
    const lockSeconds = lockSecondsAfter(failedCount, this.policy);
    await tx.loginThrottle.updateMany({
      where: { email },
      data: { lockedUntil: lockSeconds > 0 ? new Date(now.getTime() + lockSeconds * 1000) : null },
    });
    // Counters of e-mails nobody retried for a day are useless: keep the table small.
    await tx.loginThrottle.deleteMany({ where: { lastFailedAt: { lt: staleBefore } } });

    // Only failures on an existing account are business events (ADR 0003, § 7).
    if (knownUserId !== null) {
      await this.audit.record(tx, {
        action: lockSeconds > 0 ? 'auth.account_locked' : 'auth.login_failed',
        actor: 'system',
        resource: { type: 'user', id: knownUserId },
        metadata: { failedCount, lockSeconds },
      });
    }
  }

  // ---------------------------------------------------------------- refresh

  async refresh(cookieValue: string | undefined, origin: RequestOrigin): Promise<IssuedSession> {
    const parsed = parseRefreshCookie(cookieValue);
    if (!parsed) throw unauthenticated();
    const { tenantId, token } = parsed;
    const now = this.clock.now();

    const outcome = await runInTenantContext({ tenantId, request: origin }, () =>
      this.db.run((tx) => this.rotate(tx, tenantId, token, now, 'web')),
    );
    if (outcome.kind !== 'ok') throw unauthenticated();

    return this.toIssuedSession(
      outcome.identity,
      { tenantId, userId: outcome.userId, sessionId: outcome.sessionId },
      outcome.token,
    );
  }

  /** Rotation of a device refresh token, sent in the body (ADR 0011). */
  async deviceRefresh(refreshToken: string, origin: RequestOrigin): Promise<DeviceSessionResponse> {
    const parsed = parseRefreshCookie(refreshToken);
    if (!parsed) throw unauthenticated();
    const { tenantId, token } = parsed;
    const now = this.clock.now();

    const outcome = await runInTenantContext({ tenantId, request: origin }, () =>
      this.db.run((tx) => this.rotate(tx, tenantId, token, now, 'device')),
    );
    if (outcome.kind !== 'ok' || outcome.deviceId === null) throw unauthenticated();
    return this.toDeviceSession(
      outcome.identity,
      { tenantId, userId: outcome.userId, sessionId: outcome.sessionId },
      outcome.token,
      outcome.deviceId,
    );
  }

  /** Runs in one transaction; every rejection path COMMITS what it wrote (revocation, audit). */
  private async rotate(
    tx: TenantTransaction,
    tenantId: string,
    token: string,
    now: Date,
    kind: SessionKind,
  ): Promise<RefreshOutcome> {
    const tokenHash = hashRefreshToken(token);
    // Row lock: two requests presenting the same token are processed one after the other.
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM refresh_tokens WHERE token_hash = ${tokenHash} FOR UPDATE`;
    const tokenId = locked[0]?.id;
    if (tokenId === undefined) return { kind: 'rejected' };

    const current = await tx.refreshToken.findUnique({ where: { id: tokenId } });
    if (!current) return { kind: 'rejected' };
    const session = await tx.authSession.findUnique({ where: { id: current.sessionId } });
    if (!session || session.revokedAt !== null || session.expiresAt <= now)
      return { kind: 'rejected' };
    // A browser token is not a device token, and the other way round.
    if ((session.deviceId === null) !== (kind === 'web')) return { kind: 'rejected' };

    const user = await tx.user.findUnique({ where: { id: session.userId } });
    if (!user || user.status !== 'ACTIVE' || user.archivedAt !== null) {
      await this.revokeSession(tx, session.id, 'user_disabled', now);
      return { kind: 'rejected' };
    }

    if (current.usedAt !== null) {
      const graceMs = this.env.AUTH_REFRESH_GRACE_SECONDS * 1000;
      const withinGrace = graceMs > 0 && now.getTime() - current.usedAt.getTime() <= graceMs;
      if (!withinGrace) {
        // A token that was already exchanged is presented again: it may have been
        // stolen. The whole session is closed and the event is recorded.
        await this.revokeSession(tx, session.id, 'reuse_detected', now);
        await this.audit.record(tx, {
          action: 'auth.refresh_reuse_detected',
          actor: 'system',
          resource: { type: 'auth_session', id: session.id },
          metadata: { userId: user.id },
        });
        return { kind: 'rejected' };
      }
      // Within the grace window the response to the first exchange was probably lost
      // (poor connectivity): a new successor is issued instead of logging the user out.
    } else {
      if (current.expiresAt <= now) return { kind: 'rejected' };
      await tx.refreshToken.update({ where: { id: current.id }, data: { usedAt: now } });
    }

    if (session.deviceId !== null) {
      // The device sessions were revoked with the device; its last activity is kept.
      await tx.device.update({ where: { id: session.deviceId }, data: { lastSeenAt: now } });
    }
    const successor = await this.issueRefreshToken(tx, tenantId, session.id, now, kind);
    const identity = await this.loadIdentity(tx, tenantId, user.id);
    return {
      kind: 'ok',
      userId: user.id,
      sessionId: session.id,
      deviceId: session.deviceId,
      token: successor,
      identity,
    };
  }

  // ----------------------------------------------------------------- logout

  /** Idempotent: an unknown, expired or already revoked token is simply ignored. */
  logout(cookieValue: string | undefined, origin: RequestOrigin): Promise<void> {
    return this.endSession(cookieValue, origin, 'web');
  }

  /** Logout of a device session: the device stays registered. */
  deviceLogout(refreshToken: string, origin: RequestOrigin): Promise<void> {
    return this.endSession(refreshToken, origin, 'device');
  }

  private async endSession(
    cookieValue: string | undefined,
    origin: RequestOrigin,
    kind: SessionKind,
  ): Promise<void> {
    const parsed = parseRefreshCookie(cookieValue);
    if (!parsed) return;
    const { tenantId, token } = parsed;
    const now = this.clock.now();

    const session = await runInTenantContext({ tenantId, request: origin }, () =>
      this.db.run(async (tx) => {
        const row = await tx.refreshToken.findUnique({
          where: { tokenHash: hashRefreshToken(token) },
        });
        return row ? tx.authSession.findUnique({ where: { id: row.sessionId } }) : null;
      }),
    );
    if (!session || session.revokedAt !== null) return;
    if ((session.deviceId === null) !== (kind === 'web')) return;

    await runInTenantContext({ tenantId, userId: session.userId, request: origin }, () =>
      this.db.run(async (tx) => {
        const revoked = await this.revokeSession(tx, session.id, 'logout', now);
        if (revoked) {
          await this.audit.record(tx, {
            action: 'auth.logout',
            resource: { type: 'auth_session', id: session.id },
          });
        }
      }),
    );
  }

  // ------------------------------------------------- per-request validation

  /**
   * Grants (permissions and their scopes) of the user of an access token, or null when its session is no longer
   * usable. Read on every request so that a logout, a revocation, a disabled account or
   * a removed role takes effect at once, without waiting for the token to expire.
   */
  async loadSessionGrants(claims: AccessTokenClaims): Promise<SessionGrants | null> {
    const now = this.clock.now();
    return runInTenantContext({ tenantId: claims.tenantId }, () =>
      this.db.run(async (tx) => {
        const session = await tx.authSession.findUnique({ where: { id: claims.sessionId } });
        if (!session || session.userId !== claims.userId) return null;
        if (session.revokedAt !== null || session.expiresAt <= now) return null;
        const user = await tx.user.findUnique({ where: { id: claims.userId } });
        if (user === null || user.status !== 'ACTIVE' || user.archivedAt !== null) return null;
        return { grants: await loadGrants(tx, claims.userId), deviceId: session.deviceId };
      }),
    );
  }

  /**
   * Changes the profile of the signed-in user (their language). Only ever their own row:
   * the user comes from the session, never from the request.
   */
  updateProfile(userId: string, input: UpdateProfileRequest): Promise<CurrentUserResponse> {
    const { tenantId } = requireTenantContext();
    return this.db.run(async (tx) => {
      const before = await tx.user.findUnique({ where: { id: userId } });
      if (!before) throw unauthenticated();
      if (before.locale !== input.locale) {
        await tx.user.update({ where: { id: userId }, data: { locale: input.locale } });
        await this.audit.record(tx, {
          action: 'user.profile_updated',
          resource: { type: 'user', id: userId },
          metadata: { locale: input.locale },
        });
      }
      return this.loadIdentity(tx, tenantId, userId);
    });
  }

  /** Identity of the current context (the tenant context must already be established). */
  currentIdentity(tenantId: string, userId: string): Promise<CurrentUserResponse> {
    return this.db.run((tx) => this.loadIdentity(tx, tenantId, userId));
  }

  // ---------------------------------------------------------------- helpers

  private async issueRefreshToken(
    tx: TenantTransaction,
    tenantId: string,
    sessionId: string,
    now: Date,
    kind: SessionKind,
  ): Promise<string> {
    const token = generateRefreshToken();
    await tx.refreshToken.create({
      data: {
        id: uuidv7(),
        tenantId,
        sessionId,
        tokenHash: hashRefreshToken(token),
        expiresAt: new Date(now.getTime() + this.idleDays(kind) * DAY_MS),
      },
    });
    return token;
  }

  private idleDays(kind: SessionKind): number {
    return kind === 'web'
      ? this.env.AUTH_REFRESH_IDLE_DAYS
      : this.env.AUTH_DEVICE_REFRESH_IDLE_DAYS;
  }

  private async revokeSession(
    tx: TenantTransaction,
    sessionId: string,
    reason: string,
    now: Date,
  ): Promise<boolean> {
    const { count } = await tx.authSession.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: now, revokedReason: reason },
    });
    return count > 0;
  }

  private async loadIdentity(
    tx: TenantTransaction,
    tenantId: string,
    userId: string,
  ): Promise<CurrentUserResponse> {
    const [user, tenant] = [
      await tx.user.findUnique({ where: { id: userId } }),
      await tx.tenant.findUnique({ where: { id: tenantId } }),
    ];
    if (!user || !tenant) throw unauthenticated();
    const grants = await loadGrants(tx, userId);
    return {
      user: { id: user.id, email: user.email, locale: isLocale(user.locale) ? user.locale : null },
      tenant: { id: tenant.id, slug: tenant.slug, name: tenant.name },
      permissions: [...grants.tenantWide()].sort(),
      permissionsAnywhere: [...grants.anywhere()].sort(),
    };
  }

  private async toIssuedSession(
    identity: CurrentUserResponse,
    claims: AccessTokenClaims,
    refreshToken: string,
  ): Promise<IssuedSession> {
    return {
      body: {
        accessToken: await this.accessTokens.sign(claims),
        expiresIn: this.accessTokens.ttlSeconds,
        ...identity,
      },
      refreshCookie: formatRefreshCookie(claims.tenantId, refreshToken),
      refreshCookieMaxAgeSeconds: this.env.AUTH_REFRESH_IDLE_DAYS * 24 * 3600,
    };
  }

  private async toDeviceSession(
    identity: CurrentUserResponse,
    claims: AccessTokenClaims,
    refreshToken: string,
    deviceId: string,
  ): Promise<DeviceSessionResponse> {
    return {
      accessToken: await this.accessTokens.sign(claims),
      expiresIn: this.accessTokens.ttlSeconds,
      ...identity,
      refreshToken: formatRefreshCookie(claims.tenantId, refreshToken),
      refreshExpiresIn: this.idleDays('device') * 24 * 3600,
      deviceId,
    };
  }
}
