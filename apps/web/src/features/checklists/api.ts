import type {
  ChecklistAction,
  ChecklistDefinition,
  ChecklistHistoryEntry,
  ChecklistLabels,
  ChecklistPlaces,
  ChecklistStatus,
  ChecklistSummary,
  ChecklistVersionAction,
  ChecklistVersionView,
  ChecklistView,
  Paginated,
} from '@qhse/shared';
import { apiFetch } from '../../lib/api';

export const CHECKLIST_PAGE_SIZE = 25;

export interface ChecklistFilters {
  status: ChecklistStatus;
  search: string;
}

export const checklistKeys = {
  all: ['checklists'] as const,
  list: (filters: ChecklistFilters, page: number) => ['checklists', 'list', filters, page] as const,
  places: ['checklists', 'places'] as const,
  detail: (id: string) => ['checklists', 'detail', id] as const,
  history: (id: string) => ['checklists', 'history', id] as const,
  version: (checklistId: string, versionId: string) =>
    ['checklists', 'version', checklistId, versionId] as const,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseChecklist(data: unknown): ChecklistView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || !Array.isArray(data['versions'])) {
    throw new TypeError('checklist');
  }
  return data as unknown as ChecklistView;
}

function parseVersion(data: unknown): ChecklistVersionView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || !isRecord(data['definition'])) {
    throw new TypeError('checklist version');
  }
  return data as unknown as ChecklistVersionView;
}

function parsePage(data: unknown): Paginated<ChecklistSummary> {
  if (!isRecord(data) || !Array.isArray(data['items']) || typeof data['total'] !== 'number') {
    throw new TypeError('paginated response');
  }
  return data as unknown as Paginated<ChecklistSummary>;
}

function parsePlaces(data: unknown): ChecklistPlaces {
  if (!isRecord(data) || typeof data['tenant'] !== 'boolean' || !Array.isArray(data['sites'])) {
    throw new TypeError('checklist places');
  }
  return data as unknown as ChecklistPlaces;
}

function parseHistory(data: unknown): ChecklistHistoryEntry[] {
  if (!Array.isArray(data)) throw new TypeError('checklist history');
  return data as ChecklistHistoryEntry[];
}

export function listChecklists(filters: ChecklistFilters, page: number, signal?: AbortSignal) {
  const search = new URLSearchParams({
    page: String(page),
    pageSize: String(CHECKLIST_PAGE_SIZE),
    status: filters.status,
  });
  if (filters.search.trim()) search.set('search', filters.search.trim());
  return apiFetch(`/checklists?${search.toString()}`, { signal, parse: parsePage });
}

export function getPlaces(signal?: AbortSignal) {
  return apiFetch('/checklists/places', { signal, parse: parsePlaces });
}

export function getChecklist(id: string, signal?: AbortSignal) {
  return apiFetch(`/checklists/${id}`, { signal, parse: parseChecklist });
}

export function getChecklistHistory(id: string, signal?: AbortSignal) {
  return apiFetch(`/checklists/${id}/history`, { signal, parse: parseHistory });
}

export function getVersion(checklistId: string, versionId: string, signal?: AbortSignal) {
  return apiFetch(`/checklists/${checklistId}/versions/${versionId}`, {
    signal,
    parse: parseVersion,
  });
}

export function createChecklist(
  body: { id: string; siteId?: string; title: ChecklistLabels; definition: ChecklistDefinition },
  idempotencyKey: string,
) {
  return apiFetch('/checklists', { method: 'POST', body, idempotencyKey, parse: parseChecklist });
}

export function updateChecklist(
  id: string,
  body: { version: number; title: ChecklistLabels },
  idempotencyKey: string,
) {
  return apiFetch(`/checklists/${id}`, {
    method: 'PATCH',
    body,
    idempotencyKey,
    parse: parseChecklist,
  });
}

export function applyChecklistTransition(
  id: string,
  body: { action: ChecklistAction; version: number; reason?: string },
  idempotencyKey: string,
) {
  return apiFetch(`/checklists/${id}/transitions`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseChecklist,
  });
}

export function createDraft(checklistId: string, body: { id: string }, idempotencyKey: string) {
  return apiFetch(`/checklists/${checklistId}/versions`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseVersion,
  });
}

export function updateDraft(
  checklistId: string,
  versionId: string,
  body: { version: number; definition: ChecklistDefinition },
  idempotencyKey: string,
) {
  return apiFetch(`/checklists/${checklistId}/versions/${versionId}`, {
    method: 'PATCH',
    body,
    idempotencyKey,
    parse: parseVersion,
  });
}

export function applyVersionTransition(
  checklistId: string,
  versionId: string,
  body: { action: ChecklistVersionAction; version: number; reason?: string },
  idempotencyKey: string,
) {
  return apiFetch(`/checklists/${checklistId}/versions/${versionId}/transitions`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseVersion,
  });
}
