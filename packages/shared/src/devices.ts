import { z } from 'zod';
import { loginRequestSchema, type AuthSessionResponse } from './auth';
import { clientIdSchema } from './organization';
import { paginationQuerySchema } from './pagination';

/**
 * Field devices (ADR 0011, lot P5-01). A device registers when it logs in; its sessions
 * last longer than a browser's and its refresh token travels in the body, never in a
 * cookie. Revoking a device ends all its sessions.
 */

export const DEVICE_PLATFORMS = ['ANDROID'] as const;
export type DevicePlatform = (typeof DEVICE_PLATFORMS)[number];

export const DEVICE_LABEL_MAX_LENGTH = 80;
export const DEVICE_APP_VERSION_MAX_LENGTH = 40;
export const DEVICE_REVOKE_REASON_MAX_LENGTH = 500;

/** What a device says about itself at login. The id is drawn once by the device. */
export const deviceDescriptionSchema = z.strictObject({
  id: clientIdSchema,
  label: z.string().trim().min(1).max(DEVICE_LABEL_MAX_LENGTH),
  platform: z.enum(DEVICE_PLATFORMS),
  appVersion: z.string().trim().min(1).max(DEVICE_APP_VERSION_MAX_LENGTH),
});
export type DeviceDescription = z.infer<typeof deviceDescriptionSchema>;

/** `POST /auth/device/login`. */
export const deviceLoginRequestSchema = loginRequestSchema.extend({
  device: deviceDescriptionSchema,
});
export type DeviceLoginRequest = z.infer<typeof deviceLoginRequestSchema>;

/** Refresh token of a device session: `<tenant id>.<random>`, as for the web cookie. */
export const deviceRefreshTokenSchema = z
  .string()
  .regex(/^[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/, 'must be a valid refresh token');

/** `POST /auth/device/refresh` and `POST /auth/device/logout`. */
export const deviceRefreshRequestSchema = z.strictObject({
  refreshToken: deviceRefreshTokenSchema,
});
export type DeviceRefreshRequest = z.infer<typeof deviceRefreshRequestSchema>;

/** Answer of a device login or refresh. Keep `refreshToken` in the system secure store. */
export interface DeviceSessionResponse extends AuthSessionResponse {
  refreshToken: string;
  /** Seconds until the refresh token expires if it is not used. */
  refreshExpiresIn: number;
  deviceId: string;
}

/** `POST /devices/:id/revoke` and `POST /devices/mine/:id/revoke`. */
export const revokeDeviceSchema = z.strictObject({
  version: z.number().int().min(1),
  reason: z.string().trim().min(1).max(DEVICE_REVOKE_REASON_MAX_LENGTH),
});
export type RevokeDeviceRequest = z.infer<typeof revokeDeviceSchema>;

export const DEVICE_STATUSES = ['ACTIVE', 'REVOKED'] as const;
export type DeviceStatus = (typeof DEVICE_STATUSES)[number];

/** `GET /devices`. */
export const deviceListQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().max(100).optional(),
  status: z.enum(DEVICE_STATUSES).optional(),
  userId: z.uuid().optional(),
});
export type DeviceListQuery = z.infer<typeof deviceListQuerySchema>;

export interface DeviceView {
  id: string;
  user: { id: string; email: string };
  label: string;
  platform: DevicePlatform;
  appVersion: string;
  status: DeviceStatus;
  /** ISO 8601 UTC. */
  createdAt: string;
  lastSeenAt: string;
  revokedAt: string | null;
  revokedReason: string | null;
  version: number;
}

/** Stable reasons carried in `details.reason` of device errors. */
export const DEVICE_ERROR_REASONS = ['device_revoked', 'device_conflict', 'stale_version'] as const;
export type DeviceErrorReason = (typeof DEVICE_ERROR_REASONS)[number];
