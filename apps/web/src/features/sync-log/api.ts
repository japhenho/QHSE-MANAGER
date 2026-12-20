import type { Paginated, SyncOutcome, SyncReceiptView } from '@qhse/shared';
import { apiFetch } from '../../lib/api';

export const SYNC_LOG_PAGE_SIZE = 25;

export interface SyncLogParams {
  page: number;
  outcome: SyncOutcome | '';
  /** Calendar days (`AAAA-MM-JJ`), counted in UTC by the server. */
  receivedFrom: string;
  receivedTo: string;
  deviceId: string;
  userId: string;
}

export const syncLogKeys = {
  all: ['sync-log'] as const,
  list: (params: SyncLogParams) => ['sync-log', 'list', params] as const,
};

/** The list's filters without paging: the export uses the same ones (ADR 0009). */
export function syncLogFilters(params: Omit<SyncLogParams, 'page'>): URLSearchParams {
  const search = new URLSearchParams();
  if (params.outcome) search.set('outcome', params.outcome);
  if (params.receivedFrom) search.set('receivedFrom', params.receivedFrom);
  if (params.receivedTo) search.set('receivedTo', params.receivedTo);
  if (params.deviceId) search.set('deviceId', params.deviceId);
  if (params.userId) search.set('userId', params.userId);
  return search;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function listSyncReceipts(params: SyncLogParams, signal?: AbortSignal) {
  const search = syncLogFilters(params);
  search.set('page', String(params.page));
  search.set('pageSize', String(SYNC_LOG_PAGE_SIZE));
  return apiFetch(`/sync-receipts?${search.toString()}`, {
    signal,
    parse: (data): Paginated<SyncReceiptView> => {
      if (!isRecord(data) || !Array.isArray(data['items']) || typeof data['total'] !== 'number') {
        throw new TypeError('paginated response');
      }
      return data as unknown as Paginated<SyncReceiptView>;
    },
  });
}
