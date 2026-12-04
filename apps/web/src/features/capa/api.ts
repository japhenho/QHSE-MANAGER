import type {
  CapaAction,
  CapaHistoryEntry,
  CapaPerson,
  CapaPriority,
  CapaSite,
  CapaStatus,
  CapaSummary,
  CapaType,
  CapaView,
  Paginated,
} from '@qhse/shared';
import { apiFetch } from '../../lib/api';

export const CAPA_PAGE_SIZE = 25;

export interface CapaListParams {
  page: number;
  search: string;
  status: CapaStatus | '';
  priority: CapaPriority | '';
  overdue: boolean;
  mine: boolean;
}

export const capaKeys = {
  all: ['capa'] as const,
  list: (params: CapaListParams) => ['capa', 'list', params] as const,
  bySource: (incidentId: string) => ['capa', 'source', incidentId] as const,
  detail: (id: string) => ['capa', 'detail', id] as const,
  history: (id: string) => ['capa', 'history', id] as const,
  sites: ['capa', 'creation-sites'] as const,
  candidates: (siteId: string) => ['capa', 'candidates', siteId] as const,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseAction(data: unknown): CapaView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || !isRecord(data['owner'])) {
    throw new TypeError('CAPA action');
  }
  return data as unknown as CapaView;
}

function parseArray<T>(what: string) {
  return (data: unknown): T[] => {
    if (!Array.isArray(data)) throw new TypeError(what);
    return data as T[];
  };
}

function parsePage(data: unknown): Paginated<CapaSummary> {
  if (!isRecord(data) || !Array.isArray(data['items']) || typeof data['total'] !== 'number') {
    throw new TypeError('paginated response');
  }
  return data as unknown as Paginated<CapaSummary>;
}

export function listActions(params: CapaListParams, signal?: AbortSignal) {
  const search = new URLSearchParams({
    page: String(params.page),
    pageSize: String(CAPA_PAGE_SIZE),
    sort: 'dueDate',
    order: 'asc',
  });
  if (params.search) search.set('search', params.search);
  if (params.status) search.set('status', params.status);
  if (params.priority) search.set('priority', params.priority);
  if (params.overdue) search.set('overdue', 'true');
  if (params.mine) search.set('mine', 'true');
  return apiFetch(`/capa?${search.toString()}`, { signal, parse: parsePage });
}

/** The actions of an incident (at most 100: more would call for the list page). */
export function listIncidentActions(incidentId: string, signal?: AbortSignal) {
  const search = new URLSearchParams({
    sourceType: 'INCIDENT',
    sourceId: incidentId,
    pageSize: '100',
  });
  return apiFetch(`/capa?${search.toString()}`, { signal, parse: parsePage });
}

export function getAction(id: string, signal?: AbortSignal) {
  return apiFetch(`/capa/${id}`, { signal, parse: parseAction });
}

export function getActionHistory(id: string, signal?: AbortSignal) {
  return apiFetch(`/capa/${id}/history`, {
    signal,
    parse: parseArray<CapaHistoryEntry>('CAPA history'),
  });
}

export function getCreationSites(signal?: AbortSignal) {
  return apiFetch('/capa/creation-sites', { signal, parse: parseArray<CapaSite>('CAPA sites') });
}

export function getOwnerCandidates(siteId: string, signal?: AbortSignal) {
  return apiFetch(`/capa/owner-candidates?siteId=${siteId}`, {
    signal,
    parse: parseArray<CapaPerson>('owner candidates'),
  });
}

export interface CreateActionBody {
  id: string;
  type: CapaType;
  priority: CapaPriority;
  title: string;
  description?: string;
  siteId?: string;
  source?: { type: 'INCIDENT'; id: string };
  ownerId: string;
  dueDate: string;
}

export function createAction(body: CreateActionBody, idempotencyKey: string) {
  return apiFetch('/capa', { method: 'POST', body, idempotencyKey, parse: parseAction });
}

export function updateAction(id: string, body: object, idempotencyKey: string) {
  return apiFetch(`/capa/${id}`, { method: 'PATCH', body, idempotencyKey, parse: parseAction });
}

export function reassignAction(
  id: string,
  body: { version: number; ownerId: string; dueDate: string; reason: string },
  idempotencyKey: string,
) {
  return apiFetch(`/capa/${id}/assignment`, {
    method: 'PUT',
    body,
    idempotencyKey,
    parse: parseAction,
  });
}

export function applyActionTransition(
  id: string,
  body: { action: CapaAction; version: number },
  idempotencyKey: string,
) {
  return apiFetch(`/capa/${id}/transitions`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseAction,
  });
}
