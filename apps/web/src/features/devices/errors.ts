import type { DeviceErrorReason } from '@qhse/shared';
import type { TFunction } from 'i18next';
import { isApiRequestError } from '../../lib/api';
import { describeAccessError } from '../access/labels';

const REASON_LABELS = {
  device_revoked: 'devices.errors.device_revoked',
  device_conflict: 'devices.errors.device_conflict',
  stale_version: 'devices.errors.stale_version',
} as const satisfies Record<DeviceErrorReason, string>;

/** Translated explanation of a failed device request. */
export function describeDeviceError(error: unknown, t: TFunction): string {
  if (isApiRequestError(error) && error.kind === 'http') {
    const reason = (error.apiError?.details as { reason?: unknown } | undefined)?.reason;
    if (typeof reason === 'string' && reason in REASON_LABELS) {
      return t(REASON_LABELS[reason as DeviceErrorReason]);
    }
  }
  return describeAccessError(error, t);
}
