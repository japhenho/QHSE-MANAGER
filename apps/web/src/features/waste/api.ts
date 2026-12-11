import type {
  ArchiveFilter,
  CreateWasteManifestRequest,
  FileDownloadLink,
  RecordWasteReceiptRequest,
  UpdateWasteManifestRequest,
  WasteManifestAction,
  WasteManifestFormOptions,
  WasteManifestHistoryEntry,
  WasteManifestStatus,
  WasteManifestSummary,
  WasteManifestView,
  LocalizedLabels,
  Paginated,
  WasteLotAction,
  WasteLotFormOptions,
  WasteLotHistoryEntry,
  WasteLotStatus,
  WasteLotSummary,
  WasteLotView,
  WasteRoute,
  WasteStock,
  WasteTypeList,
  WasteTypeView,
  WasteUnit,
} from '@qhse/shared';
import { apiFetch, apiUpload } from '../../lib/api';

export const WASTE_PAGE_SIZE = 25;

export interface WasteLotListParams {
  page: number;
  search: string;
  status: WasteLotStatus | '';
  typeId: string;
  /** Empty: every site of the caller's scope. */
  siteId: string;
}

export interface WasteManifestListParams {
  page: number;
  search: string;
  status: WasteManifestStatus | '';
  typeId: string;
  siteId: string;
}

export const wasteKeys = {
  types: (status: ArchiveFilter) => ['waste-types', status] as const,
  allTypes: ['waste-types'] as const,
  all: ['waste'] as const,
  list: (params: WasteLotListParams) => ['waste', 'list', params] as const,
  stock: (siteId: string) => ['waste', 'stock', siteId] as const,
  detail: (id: string) => ['waste', 'detail', id] as const,
  history: (id: string) => ['waste', 'history', id] as const,
  options: ['waste', 'options'] as const,
  /** Lots in stock of one site and type that no active manifest holds. */
  unassigned: (siteId: string, typeId: string) => ['waste', 'unassigned', siteId, typeId] as const,
};

export const wasteManifestKeys = {
  all: ['waste-manifests'] as const,
  list: (params: WasteManifestListParams) => ['waste-manifests', 'list', params] as const,
  detail: (id: string) => ['waste-manifests', 'detail', id] as const,
  history: (id: string) => ['waste-manifests', 'history', id] as const,
  options: ['waste-manifests', 'options'] as const,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseType(data: unknown): WasteTypeView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || !Array.isArray(data['routes'])) {
    throw new TypeError('waste type');
  }
  return data as unknown as WasteTypeView;
}

function parseLot(data: unknown): WasteLotView {
  if (
    !isRecord(data) ||
    typeof data['id'] !== 'string' ||
    typeof data['quantity'] !== 'string' ||
    !Array.isArray(data['availableActions'])
  ) {
    throw new TypeError('waste lot');
  }
  return data as unknown as WasteLotView;
}

// ------------------------------------------------------------------- types

export function listWasteTypes(status: ArchiveFilter, signal?: AbortSignal) {
  return apiFetch(`/waste-types?status=${status}`, {
    signal,
    parse: (data): WasteTypeList => {
      if (!isRecord(data) || !Array.isArray(data['items'])) throw new TypeError('waste types');
      return data as unknown as WasteTypeList;
    },
  });
}

export interface WasteTypeFields {
  labels: LocalizedLabels;
  routes: WasteRoute[];
}

export function createWasteType(
  body: WasteTypeFields & { id: string; code: string; hazardous: boolean; unit: WasteUnit },
  idempotencyKey: string,
) {
  return apiFetch('/waste-types', { method: 'POST', body, idempotencyKey, parse: parseType });
}

export function updateWasteType(
  id: string,
  body: Partial<WasteTypeFields> & { version: number },
  idempotencyKey: string,
) {
  return apiFetch(`/waste-types/${id}`, {
    method: 'PATCH',
    body,
    idempotencyKey,
    parse: parseType,
  });
}

export function setWasteTypeArchived(id: string, archived: boolean, idempotencyKey: string) {
  return apiFetch(`/waste-types/${id}/${archived ? 'archive' : 'restore'}`, {
    method: 'POST',
    idempotencyKey,
    parse: parseType,
  });
}

// -------------------------------------------------------------------- lots

export function listWasteLots(params: WasteLotListParams, signal?: AbortSignal) {
  const search = new URLSearchParams({
    page: String(params.page),
    pageSize: String(WASTE_PAGE_SIZE),
  });
  if (params.search) search.set('search', params.search);
  if (params.status) search.set('status', params.status);
  if (params.typeId) search.set('typeId', params.typeId);
  if (params.siteId) search.set('siteId', params.siteId);
  return apiFetch(`/waste-lots?${search.toString()}`, {
    signal,
    parse: (data): Paginated<WasteLotSummary> => {
      if (!isRecord(data) || !Array.isArray(data['items']) || typeof data['total'] !== 'number') {
        throw new TypeError('paginated response');
      }
      return data as unknown as Paginated<WasteLotSummary>;
    },
  });
}

export function getWasteStock(siteId: string, signal?: AbortSignal) {
  const query = siteId ? `?${new URLSearchParams({ siteId }).toString()}` : '';
  return apiFetch(`/waste-lots/stock${query}`, {
    signal,
    parse: (data): WasteStock => {
      if (!isRecord(data) || !Array.isArray(data['items'])) throw new TypeError('waste stock');
      return data as unknown as WasteStock;
    },
  });
}

/** Sites where the caller records lots, and the active types. */
export function getWasteLotOptions(signal?: AbortSignal) {
  return apiFetch('/waste-lots/options', {
    signal,
    parse: (data): WasteLotFormOptions => {
      if (!isRecord(data) || !Array.isArray(data['sites']) || !Array.isArray(data['types'])) {
        throw new TypeError('waste lot options');
      }
      return data as unknown as WasteLotFormOptions;
    },
  });
}

export function getWasteLot(id: string, signal?: AbortSignal) {
  return apiFetch(`/waste-lots/${id}`, { signal, parse: parseLot });
}

export function getWasteLotHistory(id: string, signal?: AbortSignal) {
  return apiFetch(`/waste-lots/${id}/history`, {
    signal,
    parse: (data): WasteLotHistoryEntry[] => {
      if (!Array.isArray(data)) throw new TypeError('waste lot history');
      return data as WasteLotHistoryEntry[];
    },
  });
}

export interface WasteLotFields {
  typeId: string;
  quantity: string;
  producedOn: string;
  storageLocation: string;
  notes: string | null;
}

export function recordWasteLot(
  body: WasteLotFields & { id: string; siteId: string },
  idempotencyKey: string,
) {
  return apiFetch('/waste-lots', { method: 'POST', body, idempotencyKey, parse: parseLot });
}

export function correctWasteLot(
  id: string,
  body: Partial<WasteLotFields> & { version: number; reason: string },
  idempotencyKey: string,
) {
  return apiFetch(`/waste-lots/${id}`, { method: 'PATCH', body, idempotencyKey, parse: parseLot });
}

export function transitionWasteLot(
  id: string,
  body: { action: WasteLotAction; version: number; reason: string },
  idempotencyKey: string,
) {
  return apiFetch(`/waste-lots/${id}/transitions`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseLot,
  });
}

/** Lots in stock of a site and a type that no active manifest holds yet. */
export function listUnassignedWasteLots(siteId: string, typeId: string, signal?: AbortSignal) {
  const search = new URLSearchParams({
    page: '1',
    pageSize: '100',
    status: 'IN_STOCK',
    unassigned: 'true',
    siteId,
    typeId,
  });
  return apiFetch(`/waste-lots?${search.toString()}`, {
    signal,
    parse: (data): Paginated<WasteLotSummary> => {
      if (!isRecord(data) || !Array.isArray(data['items'])) throw new TypeError('waste lots');
      return data as unknown as Paginated<WasteLotSummary>;
    },
  });
}

// --------------------------------------------------------------- manifests

function parseManifest(data: unknown): WasteManifestView {
  if (
    !isRecord(data) ||
    typeof data['id'] !== 'string' ||
    !Array.isArray(data['lots']) ||
    !Array.isArray(data['availableActions'])
  ) {
    throw new TypeError('waste manifest');
  }
  return data as unknown as WasteManifestView;
}

export function listWasteManifests(params: WasteManifestListParams, signal?: AbortSignal) {
  const search = new URLSearchParams({
    page: String(params.page),
    pageSize: String(WASTE_PAGE_SIZE),
  });
  if (params.search) search.set('search', params.search);
  if (params.status) search.set('status', params.status);
  if (params.typeId) search.set('typeId', params.typeId);
  if (params.siteId) search.set('siteId', params.siteId);
  return apiFetch(`/waste-manifests?${search.toString()}`, {
    signal,
    parse: (data): Paginated<WasteManifestSummary> => {
      if (!isRecord(data) || !Array.isArray(data['items']) || typeof data['total'] !== 'number') {
        throw new TypeError('paginated response');
      }
      return data as unknown as Paginated<WasteManifestSummary>;
    },
  });
}

/** Sites where the caller creates manifests, the active types and the collectors. */
export function getWasteManifestOptions(signal?: AbortSignal) {
  return apiFetch('/waste-manifests/options', {
    signal,
    parse: (data): WasteManifestFormOptions => {
      if (
        !isRecord(data) ||
        !Array.isArray(data['sites']) ||
        !Array.isArray(data['types']) ||
        !Array.isArray(data['collectors'])
      ) {
        throw new TypeError('waste manifest options');
      }
      return data as unknown as WasteManifestFormOptions;
    },
  });
}

export function getWasteManifest(id: string, signal?: AbortSignal) {
  return apiFetch(`/waste-manifests/${id}`, { signal, parse: parseManifest });
}

export function getWasteManifestHistory(id: string, signal?: AbortSignal) {
  return apiFetch(`/waste-manifests/${id}/history`, {
    signal,
    parse: (data): WasteManifestHistoryEntry[] => {
      if (!Array.isArray(data)) throw new TypeError('waste manifest history');
      return data as WasteManifestHistoryEntry[];
    },
  });
}

export function createWasteManifest(
  body: CreateWasteManifestRequest & { id: string },
  idempotencyKey: string,
) {
  return apiFetch('/waste-manifests', {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseManifest,
  });
}

export function updateWasteManifest(
  id: string,
  body: UpdateWasteManifestRequest,
  idempotencyKey: string,
) {
  return apiFetch(`/waste-manifests/${id}`, {
    method: 'PATCH',
    body,
    idempotencyKey,
    parse: parseManifest,
  });
}

export function setWasteManifestLots(
  id: string,
  body: { version: number; lotIds: string[] },
  idempotencyKey: string,
) {
  return apiFetch(`/waste-manifests/${id}/lots`, {
    method: 'PUT',
    body,
    idempotencyKey,
    parse: parseManifest,
  });
}

export function recordWasteReceipt(
  id: string,
  body: RecordWasteReceiptRequest,
  idempotencyKey: string,
) {
  return apiFetch(`/waste-manifests/${id}/receipt`, {
    method: 'PUT',
    body,
    idempotencyKey,
    parse: parseManifest,
  });
}

export function transitionWasteManifest(
  id: string,
  body: { action: WasteManifestAction; version: number; reason?: string },
  idempotencyKey: string,
) {
  return apiFetch(`/waste-manifests/${id}/transitions`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseManifest,
  });
}

export interface ReceiptFileUpload {
  /** Client identifier: sending the same file again is answered without a copy. */
  id: string;
  file: File;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

export function addWasteReceiptFile(id: string, upload: ReceiptFileUpload) {
  const form = new FormData();
  form.append('id', upload.id);
  form.append('file', upload.file, upload.file.name);
  return apiUpload(`/waste-manifests/${id}/receipt-files`, {
    form,
    parse: parseManifest,
    onProgress: upload.onProgress,
    signal: upload.signal,
  });
}

export function requestWasteReceiptFileLink(id: string, fileId: string) {
  return apiFetch(`/waste-manifests/${id}/receipt-files/${fileId}/download-link`, {
    method: 'POST',
    parse: (data): FileDownloadLink => {
      if (!isRecord(data) || typeof data['url'] !== 'string') throw new TypeError('link');
      return data as unknown as FileDownloadLink;
    },
  });
}
