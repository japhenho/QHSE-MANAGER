import type {
  FileDownloadLink,
  Paginated,
  SpillAction,
  SpillFormOptions,
  SpillHistoryEntry,
  SpillMedium,
  SpillPhotoList,
  SpillPhotoView,
  SpillStatus,
  SpillSummary,
  SpillUnit,
  SpillView,
} from '@qhse/shared';
import { apiFetch, apiUpload } from '../../lib/api';

export const SPILLS_PAGE_SIZE = 25;

export interface SpillListParams {
  page: number;
  search: string;
  status: SpillStatus | '';
  medium: SpillMedium | '';
  /** Empty: every site of the caller's scope. */
  siteId: string;
}

export const spillKeys = {
  all: ['spills'] as const,
  list: (params: SpillListParams) => ['spills', 'list', params] as const,
  detail: (id: string) => ['spills', 'detail', id] as const,
  history: (id: string) => ['spills', 'history', id] as const,
  photos: (id: string) => ['spills', 'photos', id] as const,
  options: ['spills', 'options'] as const,
  /** Incidents of a site a spill may name. */
  incidents: (siteId: string) => ['spills', 'incidents', siteId] as const,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseSpill(data: unknown): SpillView {
  if (
    !isRecord(data) ||
    typeof data['id'] !== 'string' ||
    typeof data['estimatedQuantity'] !== 'string' ||
    !Array.isArray(data['availableActions'])
  ) {
    throw new TypeError('spill');
  }
  return data as unknown as SpillView;
}

function parsePhoto(data: unknown): SpillPhotoView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || !isRecord(data['file'])) {
    throw new TypeError('spill photo');
  }
  return data as unknown as SpillPhotoView;
}

export function listSpills(params: SpillListParams, signal?: AbortSignal) {
  const search = new URLSearchParams({
    page: String(params.page),
    pageSize: String(SPILLS_PAGE_SIZE),
  });
  if (params.search) search.set('search', params.search);
  if (params.status) search.set('status', params.status);
  if (params.medium) search.set('medium', params.medium);
  if (params.siteId) search.set('siteId', params.siteId);
  return apiFetch(`/spills?${search.toString()}`, {
    signal,
    parse: (data): Paginated<SpillSummary> => {
      if (!isRecord(data) || !Array.isArray(data['items']) || typeof data['total'] !== 'number') {
        throw new TypeError('paginated response');
      }
      return data as unknown as Paginated<SpillSummary>;
    },
  });
}

/** Sites where the caller reports spills. */
export function getSpillOptions(signal?: AbortSignal) {
  return apiFetch('/spills/options', {
    signal,
    parse: (data): SpillFormOptions => {
      if (!isRecord(data) || !Array.isArray(data['sites'])) throw new TypeError('spill options');
      return data as unknown as SpillFormOptions;
    },
  });
}

export function getSpill(id: string, signal?: AbortSignal) {
  return apiFetch(`/spills/${id}`, { signal, parse: parseSpill });
}

export function getSpillHistory(id: string, signal?: AbortSignal) {
  return apiFetch(`/spills/${id}/history`, {
    signal,
    parse: (data): SpillHistoryEntry[] => {
      if (!Array.isArray(data)) throw new TypeError('spill history');
      return data as SpillHistoryEntry[];
    },
  });
}

export interface SpillFields {
  occurredAtLocal: string;
  product: string;
  estimatedQuantity: string;
  unit: SpillUnit;
  media: SpillMedium[];
  location: string | null;
  description: string | null;
  containmentMeasures: string | null;
  cleanupMeasures: string | null;
  recoveredQuantity: string | null;
  incidentId: string | null;
}

export function reportSpill(
  body: SpillFields & { id: string; siteId: string },
  idempotencyKey: string,
) {
  return apiFetch('/spills', { method: 'POST', body, idempotencyKey, parse: parseSpill });
}

export function updateSpill(
  id: string,
  body: Partial<SpillFields> & { version: number },
  idempotencyKey: string,
) {
  return apiFetch(`/spills/${id}`, { method: 'PATCH', body, idempotencyKey, parse: parseSpill });
}

export function transitionSpill(
  id: string,
  body: { action: SpillAction; version: number; reason?: string },
  idempotencyKey: string,
) {
  return apiFetch(`/spills/${id}/transitions`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseSpill,
  });
}

// ------------------------------------------------------------------ photos

export function listSpillPhotos(spillId: string, signal?: AbortSignal) {
  return apiFetch(`/spills/${spillId}/photos`, {
    signal,
    parse: (data): SpillPhotoList => {
      if (!isRecord(data) || !Array.isArray(data['items'])) throw new TypeError('spill photos');
      return data as unknown as SpillPhotoList;
    },
  });
}

export interface AddSpillPhotoRequest {
  spillId: string;
  file: File;
  caption: string;
  /** Weight of the file the user chose, sent only when the client compressed it. */
  originalSize?: number;
  /** Chosen once per selected file: a retry sends the same one. */
  id: string;
  onProgress: (fraction: number) => void;
  signal: AbortSignal;
}

export function addSpillPhoto(request: AddSpillPhotoRequest): Promise<SpillPhotoView> {
  const form = new FormData();
  form.append('id', request.id);
  if (request.caption) form.append('caption', request.caption);
  if (request.originalSize !== undefined) form.append('originalSize', String(request.originalSize));
  form.append('file', request.file, request.file.name);
  return apiUpload(`/spills/${request.spillId}/photos`, {
    form,
    parse: parsePhoto,
    onProgress: request.onProgress,
    signal: request.signal,
  });
}

export function removeSpillPhoto(spillId: string, photoId: string, idempotencyKey: string) {
  return apiFetch(`/spills/${spillId}/photos/${photoId}/archive`, {
    method: 'POST',
    idempotencyKey,
    parse: parsePhoto,
  });
}

export function requestSpillPhotoLink(spillId: string, photoId: string) {
  return apiFetch(`/spills/${spillId}/photos/${photoId}/download-link`, {
    method: 'POST',
    parse: (data): FileDownloadLink => {
      if (!isRecord(data) || typeof data['url'] !== 'string') throw new TypeError('link');
      return data as unknown as FileDownloadLink;
    },
  });
}
