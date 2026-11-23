import type {
  AccountLinkResponse,
  ActivateAccountRequest,
  ChangePasswordRequest,
  ForgotPasswordRequest,
  InviteUserRequest,
  UserSummary,
} from '@qhse/shared';
import { apiFetch } from '../../lib/api';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseLinkResponse(data: unknown): AccountLinkResponse {
  if (!isRecord(data) || !isRecord(data['user']) || typeof data['emailSent'] !== 'boolean') {
    throw new TypeError('account link response');
  }
  return data as unknown as AccountLinkResponse;
}

function parseUser(data: unknown): UserSummary {
  if (!isRecord(data) || typeof data['id'] !== 'string') throw new TypeError('user');
  return data as unknown as UserSummary;
}

// Public routes: no access token, no session renewal.
const PUBLIC = { method: 'POST', authenticated: false } as const;

export const activateAccount = (body: ActivateAccountRequest) =>
  apiFetch('/auth/activate', { ...PUBLIC, body });
export const resetPassword = (body: ActivateAccountRequest) =>
  apiFetch('/auth/password/reset', { ...PUBLIC, body });
export const forgotPassword = (body: ForgotPasswordRequest) =>
  apiFetch('/auth/password/forgot', { ...PUBLIC, body });

export const changePassword = (body: ChangePasswordRequest) =>
  apiFetch('/auth/password', { method: 'POST', body });

export const inviteUser = (body: InviteUserRequest) =>
  apiFetch('/users/invitations', { method: 'POST', body, parse: parseLinkResponse });
export const resendInvitation = (userId: string) =>
  apiFetch(`/users/${userId}/invitation`, { method: 'POST', parse: parseLinkResponse });
export const issuePasswordReset = (userId: string) =>
  apiFetch(`/users/${userId}/password-reset`, { method: 'POST', parse: parseLinkResponse });
export const setUserEnabled = (userId: string, enabled: boolean, idempotencyKey: string) =>
  apiFetch(`/users/${userId}/${enabled ? 'enable' : 'disable'}`, {
    method: 'POST',
    idempotencyKey,
    parse: parseUser,
  });
