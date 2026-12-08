import type {
  LocalizedLabels,
  Paginated,
  PermitTypeAction,
  PermitTypeDefinition,
  PermitTypeHistoryEntry,
  PermitTypeOptions,
  PermitTypePlaces,
  PermitTypeStatus,
  PermitTypeSummary,
  PermitTypeVersionAction,
  PermitTypeVersionView,
  PermitTypeView,
} from '@qhse/shared';
import { apiFetch } from '../../lib/api';

export const PERMIT_TYPE_PAGE_SIZE = 25;

export interface PermitTypeFilters {
  status: PermitTypeStatus;
  search: string;
}

export const permitTypeKeys = {
  all: ['permit-types'] as const,
  list: (filters: PermitTypeFilters, page: number) =>
    ['permit-types', 'list', filters, page] as const,
  places: ['permit-types', 'places'] as const,
  options: (siteId: string | null) => ['permit-types', 'options', siteId] as const,
  detail: (id: string) => ['permit-types', 'detail', id] as const,
  history: (id: string) => ['permit-types', 'history', id] as const,
  version: (typeId: string, versionId: string) =>
    ['permit-types', 'version', typeId, versionId] as const,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseType(data: unknown): PermitTypeView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || !Array.isArray(data['versions'])) {
    throw new TypeError('permit type');
  }
  return data as unknown as PermitTypeView;
}

function parseVersion(data: unknown): PermitTypeVersionView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || !isRecord(data['definition'])) {
    throw new TypeError('permit type version');
  }
  return data as unknown as PermitTypeVersionView;
}

function parsePage(data: unknown): Paginated<PermitTypeSummary> {
  if (!isRecord(data) || !Array.isArray(data['items']) || typeof data['total'] !== 'number') {
    throw new TypeError('paginated response');
  }
  return data as unknown as Paginated<PermitTypeSummary>;
}

function parsePlaces(data: unknown): PermitTypePlaces {
  if (!isRecord(data) || typeof data['tenant'] !== 'boolean' || !Array.isArray(data['sites'])) {
    throw new TypeError('permit type places');
  }
  return data as unknown as PermitTypePlaces;
}

function parseOptions(data: unknown): PermitTypeOptions {
  if (
    !isRecord(data) ||
    !Array.isArray(data['qualificationTypes']) ||
    !Array.isArray(data['checklists'])
  ) {
    throw new TypeError('permit type options');
  }
  return data as unknown as PermitTypeOptions;
}

function parseHistory(data: unknown): PermitTypeHistoryEntry[] {
  if (!Array.isArray(data)) throw new TypeError('permit type history');
  return data as PermitTypeHistoryEntry[];
}

export function listPermitTypes(filters: PermitTypeFilters, page: number, signal?: AbortSignal) {
  const search = new URLSearchParams({
    page: String(page),
    pageSize: String(PERMIT_TYPE_PAGE_SIZE),
    status: filters.status,
  });
  if (filters.search.trim()) search.set('search', filters.search.trim());
  return apiFetch(`/permit-types?${search.toString()}`, { signal, parse: parsePage });
}

export function getPlaces(signal?: AbortSignal) {
  return apiFetch('/permit-types/places', { signal, parse: parsePlaces });
}

export function getOptions(siteId: string | null, signal?: AbortSignal) {
  const query = siteId ? `?siteId=${encodeURIComponent(siteId)}` : '';
  return apiFetch(`/permit-types/options${query}`, { signal, parse: parseOptions });
}

export function getPermitType(id: string, signal?: AbortSignal) {
  return apiFetch(`/permit-types/${id}`, { signal, parse: parseType });
}

export function getPermitTypeHistory(id: string, signal?: AbortSignal) {
  return apiFetch(`/permit-types/${id}/history`, { signal, parse: parseHistory });
}

export function getVersion(typeId: string, versionId: string, signal?: AbortSignal) {
  return apiFetch(`/permit-types/${typeId}/versions/${versionId}`, {
    signal,
    parse: parseVersion,
  });
}

export function createPermitType(
  body: {
    id: string;
    siteId?: string;
    code: string;
    title: LocalizedLabels;
    definition: PermitTypeDefinition;
  },
  idempotencyKey: string,
) {
  return apiFetch('/permit-types', { method: 'POST', body, idempotencyKey, parse: parseType });
}

export function updatePermitType(
  id: string,
  body: { version: number; title: LocalizedLabels },
  idempotencyKey: string,
) {
  return apiFetch(`/permit-types/${id}`, {
    method: 'PATCH',
    body,
    idempotencyKey,
    parse: parseType,
  });
}

export function applyPermitTypeTransition(
  id: string,
  body: { action: PermitTypeAction; version: number; reason?: string },
  idempotencyKey: string,
) {
  return apiFetch(`/permit-types/${id}/transitions`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseType,
  });
}

export function createDraft(typeId: string, body: { id: string }, idempotencyKey: string) {
  return apiFetch(`/permit-types/${typeId}/versions`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseVersion,
  });
}

export function updateDraft(
  typeId: string,
  versionId: string,
  body: { version: number; definition: PermitTypeDefinition },
  idempotencyKey: string,
) {
  return apiFetch(`/permit-types/${typeId}/versions/${versionId}`, {
    method: 'PATCH',
    body,
    idempotencyKey,
    parse: parseVersion,
  });
}

export function applyVersionTransition(
  typeId: string,
  versionId: string,
  body: { action: PermitTypeVersionAction; version: number; reason?: string },
  idempotencyKey: string,
) {
  return apiFetch(`/permit-types/${typeId}/versions/${versionId}/transitions`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseVersion,
  });
}
