import type {
  IsolationEnergy,
  IsolationPointAction,
  Paginated,
  PermitAction,
  PermitHistoryEntry,
  PermitOptions,
  PermitSiteOption,
  PermitStatus,
  PermitSummary,
  PermitView,
} from '@qhse/shared';
import { apiFetch } from '../../lib/api';

export const PERMIT_PAGE_SIZE = 25;

export interface PermitListParams {
  page: number;
  status: PermitStatus | '';
  /** Empty: every site of the caller's scope. */
  siteId: string;
  search: string;
}

export const permitKeys = {
  all: ['permits'] as const,
  list: (params: PermitListParams) => ['permits', 'list', params] as const,
  sites: ['permits', 'sites'] as const,
  options: (siteId: string) => ['permits', 'options', siteId] as const,
  detail: (id: string) => ['permits', 'detail', id] as const,
  history: (id: string) => ['permits', 'history', id] as const,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parsePermit(data: unknown): PermitView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || !Array.isArray(data['workers'])) {
    throw new TypeError('permit');
  }
  return data as unknown as PermitView;
}

export function listPermits(params: PermitListParams, signal?: AbortSignal) {
  const search = new URLSearchParams({
    page: String(params.page),
    pageSize: String(PERMIT_PAGE_SIZE),
  });
  if (params.status) search.set('status', params.status);
  if (params.siteId) search.set('siteId', params.siteId);
  if (params.search.trim()) search.set('search', params.search.trim());
  return apiFetch(`/permits?${search.toString()}`, {
    signal,
    parse: (data): Paginated<PermitSummary> => {
      if (!isRecord(data) || !Array.isArray(data['items']) || typeof data['total'] !== 'number') {
        throw new TypeError('paginated response');
      }
      return data as unknown as Paginated<PermitSummary>;
    },
  });
}

export function getPermitSites(signal?: AbortSignal) {
  return apiFetch('/permits/sites', {
    signal,
    parse: (data): PermitSiteOption[] => {
      if (!Array.isArray(data)) throw new TypeError('permit sites');
      return data as PermitSiteOption[];
    },
  });
}

export function getPermitOptions(siteId: string, signal?: AbortSignal) {
  return apiFetch(`/permits/options?${new URLSearchParams({ siteId }).toString()}`, {
    signal,
    parse: (data): PermitOptions => {
      if (!isRecord(data) || !Array.isArray(data['types']) || !Array.isArray(data['people'])) {
        throw new TypeError('permit options');
      }
      return data as unknown as PermitOptions;
    },
  });
}

export function getPermit(id: string, signal?: AbortSignal) {
  return apiFetch(`/permits/${id}`, { signal, parse: parsePermit });
}

export function getPermitHistory(id: string, signal?: AbortSignal) {
  return apiFetch(`/permits/${id}/history`, {
    signal,
    parse: (data): PermitHistoryEntry[] => {
      if (!Array.isArray(data)) throw new TypeError('history');
      return data as PermitHistoryEntry[];
    },
  });
}

export function createPermit(
  body: { id: string; siteId: string; permitTypeId: string },
  idempotencyKey: string,
) {
  return apiFetch('/permits', { method: 'POST', body, idempotencyKey, parse: parsePermit });
}

export interface PermitDraftBody {
  version: number;
  location?: string;
  description?: string;
  startsAtLocal?: string | null;
  endsAtLocal?: string | null;
  responsiblePersonId?: string | null;
  workerIds?: string[];
  taskAnalysisId?: string | null;
}

export function updatePermit(id: string, body: PermitDraftBody, idempotencyKey: string) {
  return apiFetch(`/permits/${id}`, { method: 'PATCH', body, idempotencyKey, parse: parsePermit });
}

export interface PermitTransitionBody {
  action: PermitAction;
  version: number;
  reason?: string;
  endsAtLocal?: string;
  inspectionId?: string;
}

export function transitionPermit(id: string, body: PermitTransitionBody, idempotencyKey: string) {
  return apiFetch(`/permits/${id}/transitions`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parsePermit,
  });
}

export interface IsolationPointBody {
  equipment: string;
  energy: IsolationEnergy;
  method: string;
  lockNumber: string | null;
}

export function addIsolationPoint(
  permitId: string,
  body: IsolationPointBody & { id: string },
  idempotencyKey: string,
) {
  return apiFetch(`/permits/${permitId}/isolation-points`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parsePermit,
  });
}

export function updateIsolationPoint(
  permitId: string,
  pointId: string,
  body: IsolationPointBody & { version: number },
  idempotencyKey: string,
) {
  return apiFetch(`/permits/${permitId}/isolation-points/${pointId}`, {
    method: 'PATCH',
    body,
    idempotencyKey,
    parse: parsePermit,
  });
}

export function transitionIsolationPoint(
  permitId: string,
  pointId: string,
  body: { action: IsolationPointAction; version: number; reason?: string },
  idempotencyKey: string,
) {
  return apiFetch(`/permits/${permitId}/isolation-points/${pointId}/transitions`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parsePermit,
  });
}
