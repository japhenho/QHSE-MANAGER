import { z } from 'zod';
import { emailSchema, newPasswordSchema, organizationCodeSchema } from './auth';
import { SUPPORTED_LOCALES } from './locales';
import type { UserSummary } from './rbac';

/** Secret single-use token carried by an activation or reset link: `<tenant id>.<random>`. */
export const accountTokenSchema = z
  .string()
  .trim()
  .regex(/^[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/, 'must be a valid link token');

export const inviteUserSchema = z.strictObject({
  email: emailSchema,
  /** Language of the invitation e-mail and of the account; the inviter's by default. */
  locale: z.enum(SUPPORTED_LOCALES).optional(),
});
export type InviteUserRequest = z.infer<typeof inviteUserSchema>;

export const activateAccountSchema = z.strictObject({
  token: accountTokenSchema,
  password: newPasswordSchema,
});
export type ActivateAccountRequest = z.infer<typeof activateAccountSchema>;

export const forgotPasswordSchema = z.strictObject({
  organization: organizationCodeSchema,
  email: emailSchema,
});
export type ForgotPasswordRequest = z.infer<typeof forgotPasswordSchema>;

export const resetPasswordSchema = activateAccountSchema;
export type ResetPasswordRequest = ActivateAccountRequest;

export const changePasswordSchema = z.strictObject({
  currentPassword: z.string().min(1).max(256),
  newPassword: newPasswordSchema,
});
export type ChangePasswordRequest = z.infer<typeof changePasswordSchema>;

/**
 * A link to hand over to someone. Only present when no e-mail transport is configured
 * (decision D-03): the administrator then transmits it by their own means.
 */
export interface AccountLink {
  url: string;
  /** ISO 8601 UTC. */
  expiresAt: string;
}

/** Answer of an invitation, a new invitation or an administrator-initiated reset. */
export interface AccountLinkResponse {
  user: UserSummary;
  /** True when the link was sent by e-mail to the user. */
  emailSent: boolean;
  link: AccountLink | null;
}

/** Stable reasons carried in `details.reason` of user-management errors. */
export const USER_ERROR_REASONS = [
  'email_taken',
  'weak_password',
  'invalid_link',
  'not_invited',
  'self_disable',
  'last_administrator',
  'wrong_password',
] as const;
export type UserErrorReason = (typeof USER_ERROR_REASONS)[number];
