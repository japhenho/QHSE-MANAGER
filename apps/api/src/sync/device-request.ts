import { HttpStatus } from '@nestjs/common';
import {
  CLIENT_RECORDED_AT_HEADER,
  DEVICE_ID_HEADER,
  ERROR_CODES,
  type SyncErrorReason,
} from '@qhse/shared';
import type { Request } from 'express';
import { AppException } from '../common/errors/app.exception.js';
import {
  IDEMPOTENCY_HEADER,
  IDEMPOTENCY_KEY_PATTERN,
  WRITE_METHODS,
} from '../idempotency/idempotency-key.js';

/**
 * A request sent by a field device (ADR 0012, § 1): it names its device in `X-Device-Id`.
 * Read by the global guard once the session is known; a write then leaves one receipt.
 */
export interface DeviceRequest {
  deviceId: string;
  /** Only writes leave a receipt; a read is checked but not recorded. */
  write: boolean;
  method: string;
  /** Route template, never the actual path (no identifier, no query string). */
  route: string;
  /** The `Idempotency-Key`, when it is a valid one. */
  eventKey: string | null;
  /** What the device declared, when readable. Information only, never trusted. */
  clientRecordedAt: Date | null;
  /** Set once the receipt is written: a request leaves exactly one. */
  recorded: boolean;
}

export type DeviceAwareRequest = Request & { deviceRequest?: DeviceRequest };

const DEVICE_HEADER = DEVICE_ID_HEADER.toLowerCase();
const RECORDED_AT_HEADER = CLIENT_RECORDED_AT_HEADER.toLowerCase();
/** ISO 8601 with a time and an offset (or `Z`): a bare date or a local time is ignored. */
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? undefined : value;
}

const failure = (reason: SyncErrorReason, message: string, status: HttpStatus) =>
  new AppException(
    status === HttpStatus.UNAUTHORIZED
      ? ERROR_CODES.UNAUTHENTICATED
      : ERROR_CODES.VALIDATION_FAILED,
    message,
    {
      status,
      details: { reason },
    },
  );

/** The device is not the one of this session (revoked, another one, a browser session). */
export function deviceRevokedForRequest(): AppException {
  return failure('device_revoked', 'This device may not send requests', HttpStatus.UNAUTHORIZED);
}

/** A write from a device must carry its event key: without it, a replay would duplicate. */
export function idempotencyKeyRequired(): AppException {
  return failure(
    'idempotency_key_required',
    'A write sent by a device must carry an Idempotency-Key',
    HttpStatus.BAD_REQUEST,
  );
}

function recordedAtOf(value: string | undefined): Date | null {
  if (value === undefined || !INSTANT.test(value)) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** The route template Express matched: `/api/v1/incidents/:id/transitions`. */
function routeOf(request: Request): string {
  const route: unknown = request.route;
  const path =
    typeof route === 'object' && route !== null && 'path' in route && typeof route.path === 'string'
      ? route.path
      : '(unknown)';
  return `${request.baseUrl}${path}`.slice(0, 300);
}

/**
 * Reads the device of a request. Without `X-Device-Id`, `null`: the request is not a
 * device's. With it, the device must be the one of the session: a revoked device has no
 * live session left (its sessions end with the revocation), and a browser session or
 * another device's session names no device or another one. Otherwise `401`
 * `device_revoked`, and nothing is recorded: the caller is not a known device.
 */
export function deviceRequestOf(
  request: Request,
  sessionDeviceId: string | null,
): DeviceRequest | null {
  const header = request.headers[DEVICE_HEADER];
  if (header === undefined) return null;
  const deviceId = single(header);
  if (deviceId === undefined || sessionDeviceId === null || deviceId !== sessionDeviceId) {
    throw deviceRevokedForRequest();
  }
  const key = single(request.headers[IDEMPOTENCY_HEADER]);
  return {
    deviceId,
    write: WRITE_METHODS.has(request.method),
    method: request.method,
    route: routeOf(request),
    eventKey: key !== undefined && IDEMPOTENCY_KEY_PATTERN.test(key) ? key : null,
    clientRecordedAt: recordedAtOf(single(request.headers[RECORDED_AT_HEADER])),
    recorded: false,
  };
}
