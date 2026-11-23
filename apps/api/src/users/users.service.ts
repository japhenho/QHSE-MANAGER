import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  type AccountLinkResponse,
  type ActivateAccountRequest,
  type ChangePasswordRequest,
  DEFAULT_LOCALE,
  ERROR_CODES,
  type ForgotPasswordRequest,
  type InviteUserRequest,
  isLocale,
  type Locale,
  type ResetPasswordRequest,
  type UserErrorReason,
  type UserSummary,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { PasswordService } from '../auth/password.service.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { ENV, type Env } from '../config/index.js';
import { MAIL_TRANSPORT, type MailMessage, type MailTransport } from '../mail/mail.transport.js';
import { invitationMail, passwordResetMail } from '../mail/templates.js';
import { toUserSummary, USER_SUMMARY_SELECT } from '../rbac/user-summary.js';
import {
  type RequestOrigin,
  requireTenantContext,
  runInTenantContext,
  TenantDatabase,
  TenantResolver,
  type TenantTransaction,
  uuidv7,
} from '../tenancy/index.js';
import { newAccountToken, readAccountToken } from './account-token.js';
import { checkPassword } from './password-policy.js';

const HOUR_MS = 3600 * 1000;
/** Validity of the links (ADR 0003, § 4: single use, short). */
const VALIDITY_HOURS = {
  invitation: 72,
  /** Reset requested by the user, delivered by e-mail. */
  selfReset: 1,
  /** Reset issued by an administrator, who hands the link over by other means. */
  adminReset: 24,
} as const;

type Purpose = 'ACTIVATION' | 'PASSWORD_RESET';

const userError = (
  code: 'CONFLICT' | 'BAD_REQUEST' | 'FORBIDDEN',
  reason: UserErrorReason,
  message: string,
  extra: object = {},
) => new AppException(ERROR_CODES[code], message, { details: { reason, ...extra } });
const notFound = () => new AppException(ERROR_CODES.NOT_FOUND, 'User not found');
/** One answer for every unusable link: unknown, used, expired, of another kind, of another tenant. */
const invalidLink = () =>
  userError('BAD_REQUEST', 'invalid_link', 'This link is invalid or has expired', {});

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(MAIL_TRANSPORT) private readonly mail: MailTransport,
    private readonly db: TenantDatabase,
    private readonly tenants: TenantResolver,
    private readonly passwords: PasswordService,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  // ------------------------------------------------------ administration

  getUser(userId: string): Promise<UserSummary> {
    return this.db.run((tx) => this.summary(tx, userId));
  }

  /**
   * Creates an account awaiting activation and issues its activation link. The link is
   * e-mailed when a transport is configured; otherwise it is returned to the
   * administrator, who hands it over (decision D-03 pending).
   */
  async invite(actor: Actor, input: InviteUserRequest): Promise<AccountLinkResponse> {
    const issued = await this.db.run(async (tx) => {
      if (await tx.user.findFirst({ where: { email: input.email } })) {
        throw userError('CONFLICT', 'email_taken', 'A user with this e-mail already exists');
      }
      const inviter = await tx.user.findUnique({ where: { id: actor.userId } });
      const locale: Locale =
        input.locale ?? (isLocale(inviter?.locale) ? inviter.locale : DEFAULT_LOCALE);
      const userId = uuidv7();
      await tx.user.create({
        data: {
          id: userId,
          tenantId: actor.tenantId,
          email: input.email,
          status: 'INVITED',
          locale,
        },
      });
      const link = await this.issueToken(
        tx,
        actor.tenantId,
        userId,
        'ACTIVATION',
        VALIDITY_HOURS.invitation,
      );
      await this.audit.record(tx, {
        action: 'user.invited',
        resource: { type: 'user', id: userId },
        metadata: { email: input.email, locale },
      });
      return {
        userId,
        email: input.email,
        locale,
        link,
        organizationName: await this.tenantName(tx),
      };
    });
    return this.deliver(issued, invitationMail, VALIDITY_HOURS.invitation);
  }

  /** New activation link for an account still awaiting activation; the previous one stops working. */
  async resendInvitation(actor: Actor, userId: string): Promise<AccountLinkResponse> {
    const issued = await this.db.run(async (tx) => {
      const user = await tx.user.findUnique({ where: { id: userId } });
      if (!user || user.archivedAt !== null) throw notFound();
      if (user.status !== 'INVITED') {
        throw userError('CONFLICT', 'not_invited', 'This account is not awaiting activation');
      }
      const link = await this.issueToken(
        tx,
        actor.tenantId,
        userId,
        'ACTIVATION',
        VALIDITY_HOURS.invitation,
      );
      await this.audit.record(tx, {
        action: 'user.invitation_renewed',
        resource: { type: 'user', id: userId },
      });
      return {
        userId,
        email: user.email,
        locale: this.localeOf(user.locale),
        link,
        organizationName: await this.tenantName(tx),
      };
    });
    return this.deliver(issued, invitationMail, VALIDITY_HOURS.invitation);
  }

  /** Reset link for an active account, issued by an administrator (lost password, no e-mail). */
  async issuePasswordReset(actor: Actor, userId: string): Promise<AccountLinkResponse> {
    const issued = await this.db.run(async (tx) => {
      const user = await tx.user.findUnique({ where: { id: userId } });
      if (!user || user.archivedAt !== null) throw notFound();
      if (user.status !== 'ACTIVE') {
        throw userError('CONFLICT', 'not_invited', 'Only an active account can reset its password');
      }
      const link = await this.issueToken(
        tx,
        actor.tenantId,
        userId,
        'PASSWORD_RESET',
        VALIDITY_HOURS.adminReset,
      );
      await this.audit.record(tx, {
        action: 'user.password_reset_issued',
        resource: { type: 'user', id: userId },
      });
      return {
        userId,
        email: user.email,
        locale: this.localeOf(user.locale),
        link,
        organizationName: await this.tenantName(tx),
      };
    });
    return this.deliver(issued, passwordResetMail, VALIDITY_HOURS.adminReset);
  }

  /** Disables an account at once: every session ends, every pending link stops working. */
  disable(actor: Actor, userId: string): Promise<UserSummary> {
    if (userId === actor.userId) {
      return Promise.reject(
        userError('FORBIDDEN', 'self_disable', 'You cannot disable your own account'),
      );
    }
    return this.db.run(async (tx) => {
      const user = await tx.user.findUnique({ where: { id: userId } });
      if (!user || user.archivedAt !== null) throw notFound();
      if (user.status !== 'DISABLED') {
        await this.assertNotLastAdministrator(tx, userId);
        const now = this.clock.now();
        await tx.user.update({
          where: { id: userId },
          data: { status: 'DISABLED', version: { increment: 1 } },
        });
        await this.revokeSessions(tx, userId, 'user_disabled', now);
        await tx.accountToken.updateMany({
          where: { userId, usedAt: null },
          data: { usedAt: now },
        });
        await this.audit.record(tx, {
          action: 'user.disabled',
          resource: { type: 'user', id: userId },
          transition: { from: user.status, to: 'DISABLED' },
        });
      }
      return this.summary(tx, userId);
    });
  }

  /** Re-enables an account; one that never chose a password goes back to "invited". */
  enable(userId: string): Promise<UserSummary> {
    return this.db.run(async (tx) => {
      const user = await tx.user.findUnique({ where: { id: userId } });
      if (!user || user.archivedAt !== null) throw notFound();
      if (user.status === 'DISABLED') {
        const to = user.passwordHash === null ? 'INVITED' : 'ACTIVE';
        await tx.user.update({
          where: { id: userId },
          data: { status: to, version: { increment: 1 } },
        });
        await this.audit.record(tx, {
          action: 'user.enabled',
          resource: { type: 'user', id: userId },
          transition: { from: 'DISABLED', to },
        });
      }
      return this.summary(tx, userId);
    });
  }

  // ------------------------------------------------- the user's own account

  /** Changes one's password. Every OTHER session of the user ends; the current one stays. */
  async changePassword(actor: Actor, input: ChangePasswordRequest): Promise<void> {
    const { user, organization } = await this.db.run(async (tx) => ({
      user: await tx.user.findUnique({ where: { id: actor.userId } }),
      organization: (await tx.tenant.findUnique({ where: { id: actor.tenantId } }))?.slug ?? '',
    }));
    if (
      !user?.passwordHash ||
      !(await this.passwords.verify(user.passwordHash, input.currentPassword))
    ) {
      throw userError('BAD_REQUEST', 'wrong_password', 'The current password is not correct');
    }
    this.assertStrong(input.newPassword, user.email, organization);
    const hash = await this.passwords.hash(input.newPassword);

    await this.db.run(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { passwordHash: hash } });
      await tx.authSession.updateMany({
        where: { userId: user.id, revokedAt: null, id: { not: actor.sessionId } },
        data: { revokedAt: this.clock.now(), revokedReason: 'password_changed' },
      });
      await this.audit.record(tx, {
        action: 'auth.password_changed',
        resource: { type: 'user', id: user.id },
      });
    });
  }

  // --------------------------------------------------------- public links

  /** Activation link: the invited user chooses their password. */
  activate(input: ActivateAccountRequest, origin: RequestOrigin): Promise<void> {
    return this.useLink(input.token, input.password, 'ACTIVATION', origin);
  }

  /** Reset link: a new password; every session of the user ends. */
  resetPassword(input: ResetPasswordRequest, origin: RequestOrigin): Promise<void> {
    return this.useLink(input.token, input.password, 'PASSWORD_RESET', origin);
  }

  /**
   * "Forgot password": always the same answer, whether the organisation and the account
   * exist or not. When they do, and an e-mail transport exists, a reset link is sent —
   * after the answer, so that the response time does not depend on the mail relay.
   */
  async forgotPassword(input: ForgotPasswordRequest, origin: RequestOrigin): Promise<void> {
    if (!this.mail.delivers) return; // Nobody could receive the link: nothing to issue.
    const tenantId = await this.tenants.resolveActiveTenantId(input.organization);
    if (tenantId === null) return;

    const issued = await runInTenantContext({ tenantId, request: origin }, () =>
      this.db.run(async (tx) => {
        const user = await tx.user.findFirst({ where: { email: input.email } });
        if (!user || user.status !== 'ACTIVE' || user.archivedAt !== null) return null;
        const link = await this.issueToken(
          tx,
          tenantId,
          user.id,
          'PASSWORD_RESET',
          VALIDITY_HOURS.selfReset,
        );
        await this.audit.record(tx, {
          action: 'auth.password_reset_requested',
          actor: 'system',
          resource: { type: 'user', id: user.id },
        });
        return {
          userId: user.id,
          email: user.email,
          locale: this.localeOf(user.locale),
          link,
          organizationName: await this.tenantName(tx),
        };
      }),
    );
    if (!issued) return;
    const message = passwordResetMail({
      to: issued.email,
      locale: issued.locale,
      organizationName: issued.organizationName,
      url: issued.link.url,
      validHours: VALIDITY_HOURS.selfReset,
    });
    void this.mail.send(message).catch((error: unknown) => {
      this.logger.error(
        { reason: error instanceof Error ? error.name : 'unknown' },
        'Password reset e-mail not sent',
      );
    });
  }

  // ---------------------------------------------------------------- helpers

  private async useLink(
    token: string,
    password: string,
    purpose: Purpose,
    origin: RequestOrigin,
  ): Promise<void> {
    const parsed = readAccountToken(token);
    if (!parsed) throw invalidLink();
    const { tenantId, hash } = parsed;
    const now = this.clock.now();
    const expectedStatus = purpose === 'ACTIVATION' ? 'INVITED' : 'ACTIVE';

    // Unit of work 1: read. The password is hashed outside of any transaction.
    const found = await runInTenantContext({ tenantId, request: origin }, () =>
      this.db.run(async (tx) => {
        const row = await tx.accountToken.findUnique({ where: { tokenHash: hash } });
        if (!row || row.purpose !== purpose || row.usedAt !== null || row.expiresAt <= now)
          return null;
        const user = await tx.user.findUnique({ where: { id: row.userId } });
        if (!user || user.status !== expectedStatus || user.archivedAt !== null) return null;
        const tenant = await tx.tenant.findUnique({ where: { id: tenantId } });
        return { tokenId: row.id, user, organization: tenant?.slug ?? '' };
      }),
    );
    if (!found) throw invalidLink();
    this.assertStrong(password, found.user.email, found.organization);
    const passwordHash = await this.passwords.hash(password);

    // Unit of work 2: write, as the user. The token is consumed by a conditional update:
    // two simultaneous uses of the same link cannot both succeed.
    await runInTenantContext({ tenantId, userId: found.user.id, request: origin }, () =>
      this.db.run(async (tx) => {
        const { count } = await tx.accountToken.updateMany({
          where: { id: found.tokenId, usedAt: null },
          data: { usedAt: now },
        });
        if (count === 0) throw invalidLink();
        await tx.accountToken.updateMany({
          where: { userId: found.user.id, purpose, usedAt: null },
          data: { usedAt: now },
        });
        await tx.user.update({
          where: { id: found.user.id },
          data: { passwordHash, status: 'ACTIVE', version: { increment: 1 } },
        });
        await tx.loginThrottle.deleteMany({ where: { email: found.user.email } });
        if (purpose === 'ACTIVATION') {
          await this.audit.record(tx, {
            action: 'user.activated',
            resource: { type: 'user', id: found.user.id },
            transition: { from: 'INVITED', to: 'ACTIVE' },
          });
        } else {
          await this.revokeSessions(tx, found.user.id, 'password_reset', now);
          await this.audit.record(tx, {
            action: 'auth.password_reset',
            resource: { type: 'user', id: found.user.id },
          });
        }
      }),
    );
  }

  /** Issues a link; the previous unused links of the same kind stop working. */
  private async issueToken(
    tx: TenantTransaction,
    tenantId: string,
    userId: string,
    purpose: Purpose,
    validHours: number,
  ): Promise<{ url: string; expiresAt: Date }> {
    const now = this.clock.now();
    await tx.accountToken.updateMany({
      where: { userId, purpose, usedAt: null },
      data: { usedAt: now },
    });
    const { token, hash } = newAccountToken(tenantId);
    const expiresAt = new Date(now.getTime() + validHours * HOUR_MS);
    await tx.accountToken.create({
      data: { id: uuidv7(), tenantId, userId, purpose, tokenHash: hash, expiresAt },
    });
    // The secret travels in the URL fragment: never sent to a server, never in access logs.
    const page = purpose === 'ACTIVATION' ? 'activate' : 'reset-password';
    return { url: `${this.env.WEB_APP_URL}/${page}#${token}`, expiresAt };
  }

  /** Sends the link by e-mail, or returns it when no transport delivers (or sending failed). */
  private async deliver(
    issued: {
      userId: string;
      email: string;
      locale: Locale;
      link: { url: string; expiresAt: Date };
      organizationName: string;
    },
    template: (mail: {
      to: string;
      locale: Locale;
      organizationName: string;
      url: string;
      validHours: number;
    }) => MailMessage,
    validHours: number,
  ): Promise<AccountLinkResponse> {
    let emailSent = false;
    if (this.mail.delivers) {
      try {
        await this.mail.send(
          template({
            to: issued.email,
            locale: issued.locale,
            organizationName: issued.organizationName,
            url: issued.link.url,
            validHours,
          }),
        );
        emailSent = true;
      } catch (error) {
        this.logger.error(
          { reason: error instanceof Error ? error.name : 'unknown' },
          'Account e-mail not sent',
        );
      }
    }
    const user = await this.db.run((tx) => this.summary(tx, issued.userId));
    return {
      user,
      emailSent,
      link: emailSent
        ? null
        : { url: issued.link.url, expiresAt: issued.link.expiresAt.toISOString() },
    };
  }

  private assertStrong(password: string, email: string, organization: string): void {
    const problem = checkPassword(password, { email, organization });
    if (problem) {
      throw userError('BAD_REQUEST', 'weak_password', 'This password is not accepted', { problem });
    }
  }

  private async assertNotLastAdministrator(tx: TenantTransaction, userId: string): Promise<void> {
    const adminRole = await tx.role.findFirst({ where: { isSystem: true } });
    if (!adminRole) return;
    await tx.$queryRaw`SELECT id FROM roles WHERE id = ${adminRole.id}::uuid FOR UPDATE`;
    const isTenantAdmin = await tx.roleAssignment.count({
      where: { userId, roleId: adminRole.id, scopeType: 'TENANT' },
    });
    if (isTenantAdmin === 0) return;
    const others = await tx.roleAssignment.count({
      where: {
        roleId: adminRole.id,
        scopeType: 'TENANT',
        userId: { not: userId },
        user: { status: 'ACTIVE', archivedAt: null },
      },
    });
    if (others === 0) {
      throw userError(
        'CONFLICT',
        'last_administrator',
        'A tenant must keep at least one active administrator',
      );
    }
  }

  private async revokeSessions(
    tx: TenantTransaction,
    userId: string,
    reason: string,
    now: Date,
  ): Promise<void> {
    await tx.authSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: now, revokedReason: reason },
    });
  }

  private async summary(tx: TenantTransaction, userId: string): Promise<UserSummary> {
    const user = await tx.user.findFirst({
      where: { id: userId, archivedAt: null },
      select: USER_SUMMARY_SELECT,
    });
    if (!user) throw notFound();
    return toUserSummary(user);
  }

  private async tenantName(tx: TenantTransaction): Promise<string> {
    const { tenantId } = requireTenantContext();
    return (await tx.tenant.findUnique({ where: { id: tenantId } }))?.name ?? '';
  }

  private localeOf(value: string | null): Locale {
    return isLocale(value) ? value : DEFAULT_LOCALE;
  }
}
