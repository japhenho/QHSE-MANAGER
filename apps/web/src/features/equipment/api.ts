import type {
  ArchiveFilter,
  EquipmentAction,
  EquipmentCategoryList,
  EquipmentCategoryView,
  EquipmentCriticality,
  EquipmentFormOptions,
  EquipmentHistoryEntry,
  EquipmentStatus,
  EquipmentSummary,
  EquipmentView,
  LocalizedLabels,
  Paginated,
} from '@qhse/shared';
import { apiFetch } from '../../lib/api';

export const EQUIPMENT_PAGE_SIZE = 25;

export interface EquipmentListParams {
  page: number;
  search: string;
  status: EquipmentStatus | '';
  criticality: EquipmentCriticality | '';
  categoryId: string;
  /** Empty: every site of the caller's scope. */
  siteId: string;
}

export const equipmentKeys = {
  categories: (status: ArchiveFilter) => ['equipment-categories', status] as const,
  allCategories: ['equipment-categories'] as const,
  all: ['equipment'] as const,
  list: (params: EquipmentListParams) => ['equipment', 'list', params] as const,
  detail: (id: string) => ['equipment', 'detail', id] as const,
  history: (id: string) => ['equipment', 'history', id] as const,
  options: ['equipment', 'options'] as const,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseCategory(data: unknown): EquipmentCategoryView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || typeof data['code'] !== 'string') {
    throw new TypeError('equipment category');
  }
  return data as unknown as EquipmentCategoryView;
}

function parseEquipment(data: unknown): EquipmentView {
  if (
    !isRecord(data) ||
    typeof data['id'] !== 'string' ||
    !Array.isArray(data['availableActions'])
  ) {
    throw new TypeError('equipment');
  }
  return data as unknown as EquipmentView;
}

// ------------------------------------------------------------------ categories

export function listEquipmentCategories(status: ArchiveFilter, signal?: AbortSignal) {
  return apiFetch(`/equipment-categories?status=${status}`, {
    signal,
    parse: (data): EquipmentCategoryList => {
      if (!isRecord(data) || !Array.isArray(data['items'])) {
        throw new TypeError('equipment categories');
      }
      return data as unknown as EquipmentCategoryList;
    },
  });
}

export function createEquipmentCategory(
  body: { id: string; code: string; labels: LocalizedLabels; measuringInstrument: boolean },
  idempotencyKey: string,
) {
  return apiFetch('/equipment-categories', {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseCategory,
  });
}

export function updateEquipmentCategory(
  id: string,
  body: { version: number; labels: LocalizedLabels },
  idempotencyKey: string,
) {
  return apiFetch(`/equipment-categories/${id}`, {
    method: 'PATCH',
    body,
    idempotencyKey,
    parse: parseCategory,
  });
}

export function setEquipmentCategoryArchived(
  id: string,
  archived: boolean,
  idempotencyKey: string,
) {
  return apiFetch(`/equipment-categories/${id}/${archived ? 'archive' : 'restore'}`, {
    method: 'POST',
    idempotencyKey,
    parse: parseCategory,
  });
}

// ------------------------------------------------------------------- equipment

export function listEquipment(params: EquipmentListParams, signal?: AbortSignal) {
  const search = new URLSearchParams({
    page: String(params.page),
    pageSize: String(EQUIPMENT_PAGE_SIZE),
  });
  if (params.search) search.set('search', params.search);
  if (params.status) search.set('status', params.status);
  if (params.criticality) search.set('criticality', params.criticality);
  if (params.categoryId) search.set('categoryId', params.categoryId);
  if (params.siteId) search.set('siteId', params.siteId);
  return apiFetch(`/equipment?${search.toString()}`, {
    signal,
    parse: (data): Paginated<EquipmentSummary> => {
      if (!isRecord(data) || !Array.isArray(data['items']) || typeof data['total'] !== 'number') {
        throw new TypeError('paginated response');
      }
      return data as unknown as Paginated<EquipmentSummary>;
    },
  });
}

/** Sites where the caller registers equipment, and the active categories. */
export function getEquipmentOptions(signal?: AbortSignal) {
  return apiFetch('/equipment/options', {
    signal,
    parse: (data): EquipmentFormOptions => {
      if (!isRecord(data) || !Array.isArray(data['sites']) || !Array.isArray(data['categories'])) {
        throw new TypeError('equipment options');
      }
      return data as unknown as EquipmentFormOptions;
    },
  });
}

export function getEquipment(id: string, signal?: AbortSignal) {
  return apiFetch(`/equipment/${id}`, { signal, parse: parseEquipment });
}

export function getEquipmentHistory(id: string, signal?: AbortSignal) {
  return apiFetch(`/equipment/${id}/history`, {
    signal,
    parse: (data): EquipmentHistoryEntry[] => {
      if (!Array.isArray(data)) throw new TypeError('equipment history');
      return data as EquipmentHistoryEntry[];
    },
  });
}

export interface EquipmentFields {
  siteId: string;
  categoryId: string;
  name: string;
  criticality: EquipmentCriticality;
  manufacturer: string | null;
  model: string | null;
  serialNumber: string | null;
  location: string | null;
}

export function registerEquipment(body: EquipmentFields & { id: string }, idempotencyKey: string) {
  return apiFetch('/equipment', { method: 'POST', body, idempotencyKey, parse: parseEquipment });
}

export function updateEquipment(
  id: string,
  body: Partial<EquipmentFields> & { version: number },
  idempotencyKey: string,
) {
  return apiFetch(`/equipment/${id}`, {
    method: 'PATCH',
    body,
    idempotencyKey,
    parse: parseEquipment,
  });
}

export function transitionEquipment(
  id: string,
  body: { action: EquipmentAction; version: number; reason: string },
  idempotencyKey: string,
) {
  return apiFetch(`/equipment/${id}/transitions`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseEquipment,
  });
}
