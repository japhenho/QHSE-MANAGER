import type {
  Paginated,
  RiskAction,
  RiskAssessmentAction,
  RiskAssessmentView,
  RiskHistoryEntry,
  RiskMeasure,
  RiskRating,
  RiskSite,
  RiskStatus,
  RiskSummary,
  RiskView,
} from '@qhse/shared';
import { apiFetch } from '../../lib/api';

export const RISK_PAGE_SIZE = 25;

export interface RiskFilters {
  status: RiskStatus;
  search: string;
  unassessed: boolean;
}

export const riskKeys = {
  all: ['risks'] as const,
  list: (filters: RiskFilters, page: number) => ['risks', 'list', filters, page] as const,
  sites: ['risks', 'creation-sites'] as const,
  detail: (id: string) => ['risks', 'detail', id] as const,
  history: (id: string) => ['risks', 'history', id] as const,
  assessment: (riskId: string, assessmentId: string) =>
    ['risks', 'assessment', riskId, assessmentId] as const,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseRisk(data: unknown): RiskView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || !Array.isArray(data['assessments'])) {
    throw new TypeError('risk');
  }
  return data as unknown as RiskView;
}

function parseAssessment(data: unknown): RiskAssessmentView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || !Array.isArray(data['measures'])) {
    throw new TypeError('risk assessment');
  }
  return data as unknown as RiskAssessmentView;
}

function parsePage(data: unknown): Paginated<RiskSummary> {
  if (!isRecord(data) || !Array.isArray(data['items']) || typeof data['total'] !== 'number') {
    throw new TypeError('paginated response');
  }
  return data as unknown as Paginated<RiskSummary>;
}

function parseList<T>(what: string) {
  return (data: unknown): T[] => {
    if (!Array.isArray(data)) throw new TypeError(what);
    return data as T[];
  };
}

/** The filters of the register, without paging (shared with its export). */
export function riskFilters(filters: RiskFilters): URLSearchParams {
  const search = new URLSearchParams({ status: filters.status });
  if (filters.search.trim()) search.set('search', filters.search.trim());
  if (filters.unassessed) search.set('unassessed', 'true');
  return search;
}

export function listRisks(filters: RiskFilters, page: number, signal?: AbortSignal) {
  const search = riskFilters(filters);
  search.set('page', String(page));
  search.set('pageSize', String(RISK_PAGE_SIZE));
  return apiFetch(`/risks?${search.toString()}`, { signal, parse: parsePage });
}

export function getCreationSites(signal?: AbortSignal) {
  return apiFetch('/risks/creation-sites', { signal, parse: parseList<RiskSite>('sites') });
}

export function getRisk(id: string, signal?: AbortSignal) {
  return apiFetch(`/risks/${id}`, { signal, parse: parseRisk });
}

export function getRiskHistory(id: string, signal?: AbortSignal) {
  return apiFetch(`/risks/${id}/history`, {
    signal,
    parse: parseList<RiskHistoryEntry>('risk history'),
  });
}

export function createRisk(
  body: { id: string; siteId: string; activity: string; hazard: string; consequences: string },
  idempotencyKey: string,
) {
  return apiFetch('/risks', { method: 'POST', body, idempotencyKey, parse: parseRisk });
}

export function updateRisk(
  id: string,
  body: { version: number; activity?: string; hazard?: string; consequences?: string },
  idempotencyKey: string,
) {
  return apiFetch(`/risks/${id}`, { method: 'PATCH', body, idempotencyKey, parse: parseRisk });
}

export function applyRiskTransition(
  id: string,
  body: { action: RiskAction; version: number; reason?: string },
  idempotencyKey: string,
) {
  return apiFetch(`/risks/${id}/transitions`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseRisk,
  });
}

export function getAssessment(riskId: string, assessmentId: string, signal?: AbortSignal) {
  return apiFetch(`/risks/${riskId}/assessments/${assessmentId}`, {
    signal,
    parse: parseAssessment,
  });
}

export function createAssessment(riskId: string, body: { id: string }, idempotencyKey: string) {
  return apiFetch(`/risks/${riskId}/assessments`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseAssessment,
  });
}

export function updateAssessment(
  riskId: string,
  assessmentId: string,
  body: { version: number; initial: RiskRating; residual: RiskRating; measures: RiskMeasure[] },
  idempotencyKey: string,
) {
  return apiFetch(`/risks/${riskId}/assessments/${assessmentId}`, {
    method: 'PATCH',
    body,
    idempotencyKey,
    parse: parseAssessment,
  });
}

export function applyAssessmentTransition(
  riskId: string,
  assessmentId: string,
  body: { action: RiskAssessmentAction; version: number; reason?: string },
  idempotencyKey: string,
) {
  return apiFetch(`/risks/${riskId}/assessments/${assessmentId}/transitions`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseAssessment,
  });
}
