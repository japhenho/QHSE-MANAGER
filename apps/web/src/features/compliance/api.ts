import type {
  ComplianceAssessmentView,
  ComplianceDefinition,
  ComplianceFrameworkAction,
  ComplianceFrameworkHistoryEntry,
  ComplianceFrameworkKind,
  ComplianceFrameworkStatus,
  ComplianceFrameworkSummary,
  ComplianceFrameworkView,
  ComplianceRegister,
  ComplianceSite,
  ComplianceStatus,
  ComplianceVersionAction,
  ComplianceVersionView,
  Paginated,
} from '@qhse/shared';
import { apiFetch } from '../../lib/api';

export const FRAMEWORK_PAGE_SIZE = 25;

export interface FrameworkFilters {
  status: ComplianceFrameworkStatus;
  search: string;
}

export const complianceKeys = {
  all: ['compliance'] as const,
  list: (filters: FrameworkFilters, page: number) =>
    ['compliance', 'frameworks', filters, page] as const,
  detail: (id: string) => ['compliance', 'framework', id] as const,
  history: (id: string) => ['compliance', 'history', id] as const,
  version: (frameworkId: string, versionId: string) =>
    ['compliance', 'version', frameworkId, versionId] as const,
  sites: ['compliance', 'sites'] as const,
  register: (siteId: string) => ['compliance', 'register', siteId] as const,
  assessments: (siteId: string, frameworkId: string, requirementId: string) =>
    ['compliance', 'assessments', siteId, frameworkId, requirementId] as const,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseFramework(data: unknown): ComplianceFrameworkView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || !Array.isArray(data['versions'])) {
    throw new TypeError('compliance framework');
  }
  return data as unknown as ComplianceFrameworkView;
}

function parseVersion(data: unknown): ComplianceVersionView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || !isRecord(data['definition'])) {
    throw new TypeError('compliance framework version');
  }
  return data as unknown as ComplianceVersionView;
}

function parsePage(data: unknown): Paginated<ComplianceFrameworkSummary> {
  if (!isRecord(data) || !Array.isArray(data['items']) || typeof data['total'] !== 'number') {
    throw new TypeError('paginated response');
  }
  return data as unknown as Paginated<ComplianceFrameworkSummary>;
}

function parseRegister(data: unknown): ComplianceRegister {
  if (!isRecord(data) || !isRecord(data['site']) || !Array.isArray(data['frameworks'])) {
    throw new TypeError('compliance register');
  }
  return data as unknown as ComplianceRegister;
}

function parseAssessment(data: unknown): ComplianceAssessmentView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || typeof data['status'] !== 'string') {
    throw new TypeError('compliance assessment');
  }
  return data as unknown as ComplianceAssessmentView;
}

function parseArray<T>(what: string) {
  return (data: unknown): T[] => {
    if (!Array.isArray(data)) throw new TypeError(what);
    return data as T[];
  };
}

// ------------------------------------------------------------------ frameworks

export function listFrameworks(filters: FrameworkFilters, page: number, signal?: AbortSignal) {
  const search = new URLSearchParams({
    page: String(page),
    pageSize: String(FRAMEWORK_PAGE_SIZE),
    status: filters.status,
  });
  if (filters.search.trim()) search.set('search', filters.search.trim());
  return apiFetch(`/compliance-frameworks?${search.toString()}`, { signal, parse: parsePage });
}

export function getFramework(id: string, signal?: AbortSignal) {
  return apiFetch(`/compliance-frameworks/${id}`, { signal, parse: parseFramework });
}

export function getFrameworkHistory(id: string, signal?: AbortSignal) {
  return apiFetch(`/compliance-frameworks/${id}/history`, {
    signal,
    parse: parseArray<ComplianceFrameworkHistoryEntry>('compliance history'),
  });
}

export function getVersion(frameworkId: string, versionId: string, signal?: AbortSignal) {
  return apiFetch(`/compliance-frameworks/${frameworkId}/versions/${versionId}`, {
    signal,
    parse: parseVersion,
  });
}

export function createFramework(
  body: { id: string; code: string; kind: ComplianceFrameworkKind; title: string },
  idempotencyKey: string,
) {
  return apiFetch('/compliance-frameworks', {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseFramework,
  });
}

export function updateFramework(
  id: string,
  body: { version: number; title?: string; kind?: ComplianceFrameworkKind },
  idempotencyKey: string,
) {
  return apiFetch(`/compliance-frameworks/${id}`, {
    method: 'PATCH',
    body,
    idempotencyKey,
    parse: parseFramework,
  });
}

export function applyFrameworkTransition(
  id: string,
  body: { action: ComplianceFrameworkAction; version: number; reason?: string },
  idempotencyKey: string,
) {
  return apiFetch(`/compliance-frameworks/${id}/transitions`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseFramework,
  });
}

export function createDraft(frameworkId: string, body: { id: string }, idempotencyKey: string) {
  return apiFetch(`/compliance-frameworks/${frameworkId}/versions`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseVersion,
  });
}

export function updateDraft(
  frameworkId: string,
  versionId: string,
  body: { version: number; label: string; definition: ComplianceDefinition },
  idempotencyKey: string,
) {
  return apiFetch(`/compliance-frameworks/${frameworkId}/versions/${versionId}`, {
    method: 'PATCH',
    body,
    idempotencyKey,
    parse: parseVersion,
  });
}

export function applyVersionTransition(
  frameworkId: string,
  versionId: string,
  body: { action: ComplianceVersionAction; version: number },
  idempotencyKey: string,
) {
  return apiFetch(`/compliance-frameworks/${frameworkId}/versions/${versionId}/transitions`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseVersion,
  });
}

// ------------------------------------------------------------------ register

export function listRegisterSites(signal?: AbortSignal) {
  return apiFetch('/compliance/sites', {
    signal,
    parse: parseArray<ComplianceSite>('compliance sites'),
  });
}

export function getRegister(siteId: string, signal?: AbortSignal) {
  return apiFetch(`/compliance/sites/${siteId}`, { signal, parse: parseRegister });
}

export function applyToSite(siteId: string, frameworkId: string, idempotencyKey: string) {
  return apiFetch(`/compliance/sites/${siteId}/frameworks`, {
    method: 'POST',
    body: { frameworkId },
    idempotencyKey,
    parse: parseRegister,
  });
}

export function withdrawFromSite(
  siteId: string,
  frameworkId: string,
  reason: string,
  idempotencyKey: string,
) {
  return apiFetch(`/compliance/sites/${siteId}/frameworks/${frameworkId}/withdraw`, {
    method: 'POST',
    body: { reason },
    idempotencyKey,
    parse: parseRegister,
  });
}

export interface AssessmentInput {
  id: string;
  frameworkId: string;
  requirementId: string;
  status: ComplianceStatus;
  assessedOn: string;
  evidence: string;
  auditFindingId: string | null;
  capaActionId: string | null;
}

export function recordAssessment(siteId: string, body: AssessmentInput, idempotencyKey: string) {
  return apiFetch(`/compliance/sites/${siteId}/assessments`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseAssessment,
  });
}

export function listAssessments(
  siteId: string,
  frameworkId: string,
  requirementId: string,
  signal?: AbortSignal,
) {
  const query = new URLSearchParams({ frameworkId, requirementId });
  return apiFetch(`/compliance/sites/${siteId}/assessments?${query.toString()}`, {
    signal,
    parse: parseArray<ComplianceAssessmentView>('compliance assessments'),
  });
}
