import type {
  CreateKpiDefinitionRequest,
  CreateKpiVersionRequest,
  KpiDefinitionSummary,
  KpiDefinitionView,
  KpiRecordMeasure,
  KpiRecordsView,
  KpiResultsView,
} from '@qhse/shared';
import { apiFetch } from '../../lib/api';

export interface KpiResultsFilters {
  from: string;
  to: string;
  /** Empty: every site of the caller's scope. */
  siteId: string;
}

export const kpiKeys = {
  all: ['kpi'] as const,
  definitions: ['kpi', 'definitions'] as const,
  definition: (id: string) => ['kpi', 'definitions', id] as const,
  results: (filters: KpiResultsFilters) => ['kpi', 'results', filters] as const,
  records: (filters: KpiRecordsFilters) => ['kpi', 'records', filters] as const,
};

/** What `/kpi/records` lists: a measure of an indicator over a period. */
export interface KpiRecordsFilters extends KpiResultsFilters {
  definitionId: string;
  measure: KpiRecordMeasure;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseDefinitions(data: unknown): KpiDefinitionSummary[] {
  if (!Array.isArray(data)) throw new TypeError('indicator definitions');
  return data as KpiDefinitionSummary[];
}

function parseDefinition(data: unknown): KpiDefinitionView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || !Array.isArray(data['versions'])) {
    throw new TypeError('indicator definition');
  }
  return data as unknown as KpiDefinitionView;
}

function parseResults(data: unknown): KpiResultsView {
  if (!isRecord(data) || !Array.isArray(data['results']) || !Array.isArray(data['sites'])) {
    throw new TypeError('indicator results');
  }
  return data as unknown as KpiResultsView;
}

export function listKpiDefinitions(signal?: AbortSignal) {
  return apiFetch('/kpi/definitions', { signal, parse: parseDefinitions });
}

export function getKpiDefinition(id: string, signal?: AbortSignal) {
  return apiFetch(`/kpi/definitions/${id}`, { signal, parse: parseDefinition });
}

export function createKpiDefinition(body: CreateKpiDefinitionRequest, idempotencyKey: string) {
  return apiFetch('/kpi/definitions', {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseDefinition,
  });
}

export function addKpiVersion(id: string, body: CreateKpiVersionRequest, idempotencyKey: string) {
  return apiFetch(`/kpi/definitions/${id}/versions`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseDefinition,
  });
}

export function setKpiArchived(
  id: string,
  archive: boolean,
  version: number,
  idempotencyKey: string,
) {
  return apiFetch(`/kpi/definitions/${id}/${archive ? 'archive' : 'restore'}`, {
    method: 'POST',
    body: { version },
    idempotencyKey,
    parse: parseDefinition,
  });
}

export function getKpiResults(filters: KpiResultsFilters, signal?: AbortSignal) {
  const query = new URLSearchParams({ from: filters.from, to: filters.to });
  if (filters.siteId) query.set('siteId', filters.siteId);
  return apiFetch(`/kpi/results?${query.toString()}`, { signal, parse: parseResults });
}

function parseRecords(data: unknown): KpiRecordsView {
  if (!isRecord(data) || !Array.isArray(data['items'])) throw new TypeError('indicator records');
  return data as unknown as KpiRecordsView;
}

export function getKpiRecords(filters: KpiRecordsFilters, signal?: AbortSignal) {
  const query = new URLSearchParams({
    definitionId: filters.definitionId,
    from: filters.from,
    to: filters.to,
    measure: filters.measure,
  });
  if (filters.siteId) query.set('siteId', filters.siteId);
  return apiFetch(`/kpi/records?${query.toString()}`, { signal, parse: parseRecords });
}
