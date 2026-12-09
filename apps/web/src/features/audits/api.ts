import type {
  AuditAction,
  AuditFindingClass,
  AuditHistoryEntry,
  AuditPlanningOptions,
  AuditSite,
  AuditStatus,
  AuditSummary,
  AuditView,
  Paginated,
} from '@qhse/shared';
import { apiFetch } from '../../lib/api';

export const AUDIT_PAGE_SIZE = 25;

export interface AuditListParams {
  page: number;
  search: string;
  status: AuditStatus | '';
  /** The year of the programme; empty: every year. */
  year: string;
  mine: boolean;
  /** Empty: every site of the caller's scope. */
  siteId: string;
}

export const auditKeys = {
  all: ['audits'] as const,
  list: (params: AuditListParams) => ['audits', 'list', params] as const,
  detail: (id: string) => ['audits', 'detail', id] as const,
  history: (id: string) => ['audits', 'history', id] as const,
  sites: ['audits', 'planning-sites'] as const,
  options: (siteId: string) => ['audits', 'planning-options', siteId] as const,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseAudit(data: unknown): AuditView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || !Array.isArray(data['findingList'])) {
    throw new TypeError('audit');
  }
  return data as unknown as AuditView;
}

function parsePage(data: unknown): Paginated<AuditSummary> {
  if (!isRecord(data) || !Array.isArray(data['items']) || typeof data['total'] !== 'number') {
    throw new TypeError('paginated response');
  }
  return data as unknown as Paginated<AuditSummary>;
}

export function listAudits(params: AuditListParams, signal?: AbortSignal) {
  const search = new URLSearchParams();
  if (params.search) search.set('search', params.search);
  if (params.status) search.set('status', params.status);
  if (params.year) search.set('year', params.year);
  if (params.mine) search.set('mine', 'true');
  if (params.siteId) search.set('siteId', params.siteId);
  search.set('page', String(params.page));
  search.set('pageSize', String(AUDIT_PAGE_SIZE));
  return apiFetch(`/audits?${search.toString()}`, { signal, parse: parsePage });
}

export function getAudit(id: string, signal?: AbortSignal) {
  return apiFetch(`/audits/${id}`, { signal, parse: parseAudit });
}

export function getAuditHistory(id: string, signal?: AbortSignal) {
  return apiFetch(`/audits/${id}/history`, {
    signal,
    parse: (data): AuditHistoryEntry[] => {
      if (!Array.isArray(data)) throw new TypeError('audit history');
      return data as AuditHistoryEntry[];
    },
  });
}

export function getAuditPlanningSites(signal?: AbortSignal) {
  return apiFetch('/audits/planning-sites', {
    signal,
    parse: (data): AuditSite[] => {
      if (!Array.isArray(data)) throw new TypeError('planning sites');
      return data as AuditSite[];
    },
  });
}

export function getAuditPlanningOptions(siteId: string, signal?: AbortSignal) {
  return apiFetch(`/audits/planning-options?siteId=${siteId}`, {
    signal,
    parse: (data): AuditPlanningOptions => {
      if (
        !isRecord(data) ||
        !Array.isArray(data['templates']) ||
        !Array.isArray(data['auditors'])
      ) {
        throw new TypeError('planning options');
      }
      return data as unknown as AuditPlanningOptions;
    },
  });
}

export interface PlanAuditBody {
  id: string;
  siteId: string;
  templateId: string;
  title: string;
  scope: string;
  plannedDate: string;
  leadAuditorId: string;
  memberIds: string[];
}

export function planAudit(body: PlanAuditBody, idempotencyKey: string) {
  return apiFetch('/audits', { method: 'POST', body, idempotencyKey, parse: parseAudit });
}

export interface UpdateAuditBody {
  version: number;
  title?: string;
  scope?: string;
  plannedDate?: string;
  leadAuditorId?: string;
  memberIds?: string[];
}

export function updateAudit(id: string, body: UpdateAuditBody, idempotencyKey: string) {
  return apiFetch(`/audits/${id}`, { method: 'PATCH', body, idempotencyKey, parse: parseAudit });
}

export function applyAuditTransition(
  id: string,
  body: { action: AuditAction; version: number; reason?: string },
  idempotencyKey: string,
) {
  return apiFetch(`/audits/${id}/transitions`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseAudit,
  });
}

export function saveConclusion(
  id: string,
  body: { version: number; conclusion: string },
  idempotencyKey: string,
) {
  return apiFetch(`/audits/${id}/conclusion`, {
    method: 'PUT',
    body,
    idempotencyKey,
    parse: parseAudit,
  });
}

export interface FindingBody {
  classification: AuditFindingClass;
  pointId: string | null;
  description: string;
  requirement: string;
}

export function addFinding(
  auditId: string,
  body: FindingBody & { id: string },
  idempotencyKey: string,
) {
  return apiFetch(`/audits/${auditId}/findings`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseAudit,
  });
}

export function updateFinding(
  auditId: string,
  findingId: string,
  body: Partial<FindingBody> & { version: number },
  idempotencyKey: string,
) {
  return apiFetch(`/audits/${auditId}/findings/${findingId}`, {
    method: 'PATCH',
    body,
    idempotencyKey,
    parse: parseAudit,
  });
}

export function withdrawFinding(
  auditId: string,
  findingId: string,
  body: { version: number },
  idempotencyKey: string,
) {
  return apiFetch(`/audits/${auditId}/findings/${findingId}/withdraw`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseAudit,
  });
}
