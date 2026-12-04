import type {
  InvestigationAction,
  InvestigationHistoryEntry,
  InvestigationPerson,
  InvestigationStatus,
  InvestigationSummary,
  InvestigationView,
  Paginated,
} from '@qhse/shared';
import { apiFetch } from '../../lib/api';

export const INVESTIGATIONS_PAGE_SIZE = 25;

export interface InvestigationListParams {
  page: number;
  search: string;
  status: InvestigationStatus | '';
  mine: boolean;
}

export const investigationKeys = {
  all: ['investigations'] as const,
  list: (params: InvestigationListParams) => ['investigations', 'list', params] as const,
  detail: (id: string) => ['investigations', 'detail', id] as const,
  history: (id: string) => ['investigations', 'history', id] as const,
  candidates: (incidentId: string) => ['investigations', 'candidates', incidentId] as const,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseInvestigation(data: unknown): InvestigationView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || !isRecord(data['incident'])) {
    throw new TypeError('investigation');
  }
  return data as unknown as InvestigationView;
}

function parseArray<T>(what: string) {
  return (data: unknown): T[] => {
    if (!Array.isArray(data)) throw new TypeError(what);
    return data as T[];
  };
}

export function listInvestigations(params: InvestigationListParams, signal?: AbortSignal) {
  const search = new URLSearchParams({
    page: String(params.page),
    pageSize: String(INVESTIGATIONS_PAGE_SIZE),
    sort: 'createdAt',
    order: 'desc',
  });
  if (params.search) search.set('search', params.search);
  if (params.status) search.set('status', params.status);
  if (params.mine) search.set('mine', 'true');
  return apiFetch(`/investigations?${search.toString()}`, {
    signal,
    parse: (data): Paginated<InvestigationSummary> => {
      if (!isRecord(data) || !Array.isArray(data['items']) || typeof data['total'] !== 'number') {
        throw new TypeError('paginated response');
      }
      return data as unknown as Paginated<InvestigationSummary>;
    },
  });
}

export function getInvestigation(id: string, signal?: AbortSignal) {
  return apiFetch(`/investigations/${id}`, { signal, parse: parseInvestigation });
}

export function getInvestigationHistory(id: string, signal?: AbortSignal) {
  return apiFetch(`/investigations/${id}/history`, {
    signal,
    parse: parseArray<InvestigationHistoryEntry>('investigation history'),
  });
}

export function getTeamCandidates(incidentId: string, signal?: AbortSignal) {
  return apiFetch(`/investigations/team-candidates?incidentId=${incidentId}`, {
    signal,
    parse: parseArray<InvestigationPerson>('team candidates'),
  });
}

export function openInvestigation(
  body: { id: string; incidentId: string; leadId: string; memberIds: string[] },
  idempotencyKey: string,
) {
  return apiFetch('/investigations', {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseInvestigation,
  });
}

export function setInvestigationTeam(
  id: string,
  body: { version: number; leadId: string; memberIds: string[] },
  idempotencyKey: string,
) {
  return apiFetch(`/investigations/${id}/team`, {
    method: 'PUT',
    body,
    idempotencyKey,
    parse: parseInvestigation,
  });
}

export function updateInvestigation(id: string, body: object, idempotencyKey: string) {
  return apiFetch(`/investigations/${id}`, {
    method: 'PATCH',
    body,
    idempotencyKey,
    parse: parseInvestigation,
  });
}

export function applyInvestigationTransition(
  id: string,
  body: { action: InvestigationAction; version: number; reason?: string },
  idempotencyKey: string,
) {
  return apiFetch(`/investigations/${id}/transitions`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseInvestigation,
  });
}
