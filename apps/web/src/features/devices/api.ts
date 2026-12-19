import type { DeviceStatus, DeviceView, Paginated, RevokeDeviceRequest } from '@qhse/shared';
import { apiFetch } from '../../lib/api';

export const DEVICES_PAGE_SIZE = 25;

export interface DeviceListParams {
  page: number;
  search: string;
  status: DeviceStatus | '';
}

export const deviceKeys = {
  all: ['devices'] as const,
  mine: ['devices', 'mine'] as const,
  list: (params: DeviceListParams) => ['devices', 'list', params] as const,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseDevice(data: unknown): DeviceView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || !isRecord(data['user'])) {
    throw new TypeError('device');
  }
  return data as unknown as DeviceView;
}

export function listMyDevices(signal?: AbortSignal) {
  return apiFetch('/devices/mine', {
    signal,
    parse: (data): DeviceView[] => {
      if (!Array.isArray(data)) throw new TypeError('devices');
      return data.map(parseDevice);
    },
  });
}

export function listDevices(params: DeviceListParams, signal?: AbortSignal) {
  const search = new URLSearchParams({
    page: String(params.page),
    pageSize: String(DEVICES_PAGE_SIZE),
  });
  if (params.search) search.set('search', params.search);
  if (params.status) search.set('status', params.status);
  return apiFetch(`/devices?${search.toString()}`, {
    signal,
    parse: (data): Paginated<DeviceView> => {
      if (!isRecord(data) || !Array.isArray(data['items']) || typeof data['total'] !== 'number') {
        throw new TypeError('paginated response');
      }
      return data as unknown as Paginated<DeviceView>;
    },
  });
}

/** `own`: one of my devices (session route); otherwise with `device:manage`. */
export function revokeDevice(
  id: string,
  body: RevokeDeviceRequest,
  idempotencyKey: string,
  own: boolean,
) {
  return apiFetch(own ? `/devices/mine/${id}/revoke` : `/devices/${id}/revoke`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseDevice,
  });
}
