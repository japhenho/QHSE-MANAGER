import { Body, Controller, Get, HttpCode, Param, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type AccountLinkResponse,
  type ActivateAccountRequest,
  activateAccountSchema,
  type ChangePasswordRequest,
  changePasswordSchema,
  type ForgotPasswordRequest,
  forgotPasswordSchema,
  type InviteUserRequest,
  inviteUserSchema,
  PERMISSIONS,
  type ResetPasswordRequest,
  resetPasswordSchema,
  type UserSummary,
  uuidParamSchema,
} from '@qhse/shared';
import type { Request } from 'express';
import {
  type Actor,
  AuthenticatedOnly,
  CurrentActor,
  RequirePermission,
} from '../auth/access.decorators.js';
import { tooManyAttempts } from '../auth/auth.errors.js';
import { Public } from '../auth/public.decorator.js';
import { RateLimiter, type RateLimitRule } from '../auth/rate-limiter.service.js';
import { originOf } from '../auth/request-origin.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { SkipIdempotency } from '../idempotency/skip-idempotency.decorator.js';
import { UsersService } from './users.service.js';

const uuidParam = new ZodValidationPipe(uuidParamSchema);
const LINK_LIMIT: RateLimitRule = { name: 'account-link', limit: 20, windowSeconds: 60 };
const FORGOT_LIMIT: RateLimitRule = { name: 'password-forgot', limit: 5, windowSeconds: 60 };

/** Administration of the accounts of the tenant. */
@ApiTags('users')
@ApiBearerAuth()
@Controller('users')
export class UserAccountsController {
  constructor(private readonly users: UsersService) {}

  @Get(':userId')
  @RequirePermission(PERMISSIONS.USER_READ)
  @ApiOperation({ summary: 'One user of the tenant with their roles' })
  get(@Param('userId', uuidParam) userId: string): Promise<UserSummary> {
    return this.users.getUser(userId);
  }

  @Post('invitations')
  @SkipIdempotency()
  @RequirePermission(PERMISSIONS.USER_MANAGE)
  @ApiOperation({ summary: 'Invite a user: the account waits for its owner to choose a password' })
  invite(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(inviteUserSchema)) body: InviteUserRequest,
  ): Promise<AccountLinkResponse> {
    return this.users.invite(actor, body);
  }

  @Post(':userId/invitation')
  @HttpCode(200)
  @SkipIdempotency()
  @RequirePermission(PERMISSIONS.USER_MANAGE)
  @ApiOperation({ summary: 'Issue a new activation link (the previous one stops working)' })
  resend(
    @CurrentActor() actor: Actor,
    @Param('userId', uuidParam) userId: string,
  ): Promise<AccountLinkResponse> {
    return this.users.resendInvitation(actor, userId);
  }

  @Post(':userId/password-reset')
  @HttpCode(200)
  @SkipIdempotency()
  @RequirePermission(PERMISSIONS.USER_MANAGE)
  @ApiOperation({ summary: 'Issue a password reset link for an active account' })
  issueReset(
    @CurrentActor() actor: Actor,
    @Param('userId', uuidParam) userId: string,
  ): Promise<AccountLinkResponse> {
    return this.users.issuePasswordReset(actor, userId);
  }

  @Post(':userId/disable')
  @HttpCode(200)
  @RequirePermission(PERMISSIONS.USER_MANAGE)
  @ApiOperation({ summary: 'Disable an account: its sessions end at once (idempotent)' })
  disable(
    @CurrentActor() actor: Actor,
    @Param('userId', uuidParam) userId: string,
  ): Promise<UserSummary> {
    return this.users.disable(actor, userId);
  }

  @Post(':userId/enable')
  @HttpCode(200)
  @RequirePermission(PERMISSIONS.USER_MANAGE)
  @ApiOperation({ summary: 'Re-enable a disabled account (idempotent)' })
  enable(@Param('userId', uuidParam) userId: string): Promise<UserSummary> {
    return this.users.enable(userId);
  }
}

/** Links received by e-mail (or from an administrator), and one's own password. */
@ApiTags('auth')
@Controller('auth')
export class AccountController {
  constructor(
    private readonly users: UsersService,
    private readonly rateLimiter: RateLimiter,
  ) {}

  @Public()
  @Post('activate')
  @HttpCode(204)
  @ApiOperation({ summary: 'Activate an invited account by choosing its password' })
  async activate(
    @Body(new ZodValidationPipe(activateAccountSchema)) body: ActivateAccountRequest,
    @Req() request: Request,
  ): Promise<void> {
    this.limit(LINK_LIMIT, request);
    await this.users.activate(body, originOf(request));
  }

  @Public()
  @Post('password/forgot')
  @HttpCode(202)
  @ApiOperation({
    summary: 'Ask for a reset link by e-mail (same answer whether the account exists or not)',
  })
  async forgot(
    @Body(new ZodValidationPipe(forgotPasswordSchema)) body: ForgotPasswordRequest,
    @Req() request: Request,
  ): Promise<void> {
    this.limit(FORGOT_LIMIT, request);
    await this.users.forgotPassword(body, originOf(request));
  }

  @Public()
  @Post('password/reset')
  @HttpCode(204)
  @ApiOperation({ summary: 'Choose a new password with a reset link; every session ends' })
  async reset(
    @Body(new ZodValidationPipe(resetPasswordSchema)) body: ResetPasswordRequest,
    @Req() request: Request,
  ): Promise<void> {
    this.limit(LINK_LIMIT, request);
    await this.users.resetPassword(body, originOf(request));
  }

  @Post('password')
  @HttpCode(204)
  @AuthenticatedOnly()
  @ApiBearerAuth()
  @ApiOperation({ summary: "Change one's own password; the other sessions end" })
  changePassword(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(changePasswordSchema)) body: ChangePasswordRequest,
  ): Promise<void> {
    return this.users.changePassword(actor, body);
  }

  private limit(rule: RateLimitRule, request: Request): void {
    const wait = this.rateLimiter.consume(rule, request.ip ?? 'unknown');
    if (wait > 0) throw tooManyAttempts(wait);
  }
}
