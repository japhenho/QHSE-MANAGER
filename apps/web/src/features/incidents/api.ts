import type {
  IncidentAction,
  IncidentHistoryEntry,
  IncidentQualificationRequest,
  IncidentStatus,
  IncidentView,
  Paginated,
  ReportingSite,
  ResolvedClassificationValue,
} from '@qhse/shared';
import { apiFetch } from '../../lib/api';

export const INCIDENTS_PAGE_SIZE = 25;

export interface IncidentListParams {
  page: number;
  search: string;
  status: IncidentStatus | '';
  mine: boolean;
}

export const incidentKeys = {
  all: ['incidents'] as const,
  list: (params: IncidentListParams) => ['incidents', 'list', params] as const,
  detail: (id: string) => ['incidents', 'detail', id] as const,
  sites: ['incidents', 'reporting-sites'] as const,
  classification: (siteId: string) => ['incidents', 'classification', siteId] as const,
  history: (id: string) => ['incidents', 'history', id] as const,
  applicable: (id: string) => ['incidents', 'applicable', id] as const,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parsePage<T>(data: unknown): Paginated<T> {
  if (!isRecord(data) || !Array.isArray(data['items']) || typeof data['total'] !== 'number') {
    throw new TypeError('paginated response');
  }
  return data as unknown as Paginated<T>;
}

function parseIncident(data: unknown): IncidentView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || typeof data['number'] !== 'string') {
    throw new TypeError('incident');
  }
  return data as unknown as IncidentView;
}

function parseArray<T>(what: string) {
  return (data: unknown): T[] => {
    if (!Array.isArray(data)) throw new TypeError(what);
    return data as T[];
  };
}

export function listIncidents(params: IncidentListParams, signal?: AbortSignal) {
  const search = new URLSearchParams({
    page: String(params.page),
    pageSize: String(INCIDENTS_PAGE_SIZE),
    sort: 'createdAt',
    order: 'desc',
  });
  if (params.search) search.set('search', params.search);
  if (params.status) search.set('status', params.status);
  if (params.mine) search.set('mine', 'true');
  return apiFetch(`/incidents?${search.toString()}`, {
    signal,
    parse: (data) => parsePage<IncidentView>(data),
  });
}

export function getIncident(id: string, signal?: AbortSignal) {
  return apiFetch(`/incidents/${id}`, { signal, parse: parseIncident });
}

export function createIncident(body: object, idempotencyKey: string) {
  return apiFetch('/incidents', { method: 'POST', body, idempotencyKey, parse: parseIncident });
}

export function updateIncident(id: string, body: object, idempotencyKey: string) {
  return apiFetch(`/incidents/${id}`, {
    method: 'PATCH',
    body,
    idempotencyKey,
    parse: parseIncident,
  });
}

export function applyTransition(
  id: string,
  body: { action: IncidentAction; version: number; reason?: string },
  idempotencyKey: string,
) {
  return apiFetch(`/incidents/${id}/transitions`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseIncident,
  });
}

export function listReportingSites(signal?: AbortSignal) {
  return apiFetch('/incidents/reporting-sites', {
    signal,
    parse: parseArray<ReportingSite>('reporting sites'),
  });
}

export function getReportingClassification(siteId: string, signal?: AbortSignal) {
  return apiFetch(`/incidents/reporting-sites/${siteId}/classification`, {
    signal,
    parse: parseArray<ResolvedClassificationValue>('classification'),
  });
}

export function getIncidentHistory(id: string, signal?: AbortSignal) {
  return apiFetch(`/incidents/${id}/history`, {
    signal,
    parse: parseArray<IncidentHistoryEntry>('incident history'),
  });
}

/** Values that apply on the site of an incident (for its qualification). */
export function getApplicableClassification(id: string, signal?: AbortSignal) {
  return apiFetch(`/incidents/${id}/applicable-classification`, {
    signal,
    parse: parseArray<ResolvedClassificationValue>('classification'),
  });
}

export function qualifyIncident(
  id: string,
  body: IncidentQualificationRequest,
  idempotencyKey: string,
) {
  return apiFetch(`/incidents/${id}/qualification`, {
    method: 'PUT',
    body,
    idempotencyKey,
    parse: parseIncident,
  });
}
