import type {
  Paginated,
  ResolvedRiskMatrix,
  RiskMatrixAction,
  RiskMatrixDefinition,
  RiskMatrixHistoryEntry,
  RiskMatrixPlaces,
  RiskMatrixSummary,
  RiskMatrixVersionView,
  RiskMatrixView,
} from '@qhse/shared';
import { apiFetch } from '../../lib/api';

export const RISK_MATRIX_PAGE_SIZE = 50;

export const riskMatrixKeys = {
  all: ['risk-matrices'] as const,
  list: (page: number) => ['risk-matrices', 'list', page] as const,
  places: ['risk-matrices', 'places'] as const,
  detail: (id: string) => ['risk-matrices', 'detail', id] as const,
  history: (id: string) => ['risk-matrices', 'history', id] as const,
  version: (matrixId: string, versionId: string) =>
    ['risk-matrices', 'version', matrixId, versionId] as const,
  resolved: (siteId: string) => ['risk-matrices', 'resolved', siteId] as const,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseMatrix(data: unknown): RiskMatrixView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || !Array.isArray(data['versions'])) {
    throw new TypeError('risk matrix');
  }
  return data as unknown as RiskMatrixView;
}

function parseVersion(data: unknown): RiskMatrixVersionView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || !isRecord(data['definition'])) {
    throw new TypeError('risk matrix version');
  }
  return data as unknown as RiskMatrixVersionView;
}

function parsePage(data: unknown): Paginated<RiskMatrixSummary> {
  if (!isRecord(data) || !Array.isArray(data['items']) || typeof data['total'] !== 'number') {
    throw new TypeError('paginated response');
  }
  return data as unknown as Paginated<RiskMatrixSummary>;
}

function parsePlaces(data: unknown): RiskMatrixPlaces {
  if (!isRecord(data) || typeof data['tenant'] !== 'boolean' || !Array.isArray(data['sites'])) {
    throw new TypeError('risk matrix places');
  }
  return data as unknown as RiskMatrixPlaces;
}

function parseHistory(data: unknown): RiskMatrixHistoryEntry[] {
  if (!Array.isArray(data)) throw new TypeError('risk matrix history');
  return data as RiskMatrixHistoryEntry[];
}

function parseResolved(data: unknown): ResolvedRiskMatrix {
  if (!isRecord(data) || !('origin' in data)) throw new TypeError('resolved risk matrix');
  return data as unknown as ResolvedRiskMatrix;
}

export function listMatrices(page: number, signal?: AbortSignal) {
  const search = new URLSearchParams({
    page: String(page),
    pageSize: String(RISK_MATRIX_PAGE_SIZE),
  });
  return apiFetch(`/risk-matrices?${search.toString()}`, { signal, parse: parsePage });
}

export function getPlaces(signal?: AbortSignal) {
  return apiFetch('/risk-matrices/places', { signal, parse: parsePlaces });
}

export function getMatrix(id: string, signal?: AbortSignal) {
  return apiFetch(`/risk-matrices/${id}`, { signal, parse: parseMatrix });
}

export function getMatrixHistory(id: string, signal?: AbortSignal) {
  return apiFetch(`/risk-matrices/${id}/history`, { signal, parse: parseHistory });
}

export function getVersion(matrixId: string, versionId: string, signal?: AbortSignal) {
  return apiFetch(`/risk-matrices/${matrixId}/versions/${versionId}`, {
    signal,
    parse: parseVersion,
  });
}

export function getResolvedMatrix(siteId: string, signal?: AbortSignal) {
  return apiFetch(`/risk-matrices/resolved?siteId=${siteId}`, { signal, parse: parseResolved });
}

export function createMatrix(
  body: { id: string; siteId?: string; definition: RiskMatrixDefinition },
  idempotencyKey: string,
) {
  return apiFetch('/risk-matrices', { method: 'POST', body, idempotencyKey, parse: parseMatrix });
}

export function createDraft(matrixId: string, body: { id: string }, idempotencyKey: string) {
  return apiFetch(`/risk-matrices/${matrixId}/versions`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseVersion,
  });
}

export function updateDraft(
  matrixId: string,
  versionId: string,
  body: { version: number; definition: RiskMatrixDefinition },
  idempotencyKey: string,
) {
  return apiFetch(`/risk-matrices/${matrixId}/versions/${versionId}`, {
    method: 'PATCH',
    body,
    idempotencyKey,
    parse: parseVersion,
  });
}

export function applyVersionTransition(
  matrixId: string,
  versionId: string,
  body: { action: RiskMatrixAction; version: number; reason?: string },
  idempotencyKey: string,
) {
  return apiFetch(`/risk-matrices/${matrixId}/versions/${versionId}/transitions`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseVersion,
  });
}
