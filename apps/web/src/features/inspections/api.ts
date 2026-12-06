import type {
  FileDownloadLink,
  InspectionAction,
  InspectionAnswerValue,
  InspectionAnswerView,
  InspectionHistoryEntry,
  InspectionPhotoList,
  InspectionPhotoView,
  InspectionPlanningOptions,
  InspectionSite,
  InspectionStatus,
  InspectionSummary,
  InspectionView,
  Paginated,
} from '@qhse/shared';
import { apiFetch, apiUpload } from '../../lib/api';

export const INSPECTION_PAGE_SIZE = 25;

export interface InspectionListParams {
  page: number;
  search: string;
  status: InspectionStatus | '';
  overdue: boolean;
  mine: boolean;
  /** Only planned or in progress inspections. */
  active: boolean;
  /** Empty: every site of the caller's scope. */
  siteId: string;
}

export const inspectionKeys = {
  all: ['inspections'] as const,
  list: (params: InspectionListParams) => ['inspections', 'list', params] as const,
  detail: (id: string) => ['inspections', 'detail', id] as const,
  history: (id: string) => ['inspections', 'history', id] as const,
  photos: (id: string) => ['inspections', 'photos', id] as const,
  sites: ['inspections', 'planning-sites'] as const,
  options: (siteId: string) => ['inspections', 'planning-options', siteId] as const,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseInspection(data: unknown): InspectionView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || !Array.isArray(data['answers'])) {
    throw new TypeError('inspection');
  }
  return data as unknown as InspectionView;
}

function parsePage(data: unknown): Paginated<InspectionSummary> {
  if (!isRecord(data) || !Array.isArray(data['items']) || typeof data['total'] !== 'number') {
    throw new TypeError('paginated response');
  }
  return data as unknown as Paginated<InspectionSummary>;
}

/** The filters of the list, without paging (shared with its export). */
export function inspectionFilters(params: Omit<InspectionListParams, 'page'>): URLSearchParams {
  const search = new URLSearchParams();
  if (params.search) search.set('search', params.search);
  if (params.status) search.set('status', params.status);
  if (params.overdue) search.set('overdue', 'true');
  if (params.mine) search.set('mine', 'true');
  if (params.active) search.set('active', 'true');
  if (params.siteId) search.set('siteId', params.siteId);
  return search;
}

export function listInspections(params: InspectionListParams, signal?: AbortSignal) {
  const search = inspectionFilters(params);
  search.set('page', String(params.page));
  search.set('pageSize', String(INSPECTION_PAGE_SIZE));
  return apiFetch(`/inspections?${search.toString()}`, { signal, parse: parsePage });
}

export function getInspection(id: string, signal?: AbortSignal) {
  return apiFetch(`/inspections/${id}`, { signal, parse: parseInspection });
}

export function getInspectionHistory(id: string, signal?: AbortSignal) {
  return apiFetch(`/inspections/${id}/history`, {
    signal,
    parse: (data): InspectionHistoryEntry[] => {
      if (!Array.isArray(data)) throw new TypeError('inspection history');
      return data as InspectionHistoryEntry[];
    },
  });
}

export function getPlanningSites(signal?: AbortSignal) {
  return apiFetch('/inspections/planning-sites', {
    signal,
    parse: (data): InspectionSite[] => {
      if (!Array.isArray(data)) throw new TypeError('planning sites');
      return data as InspectionSite[];
    },
  });
}

export function getPlanningOptions(siteId: string, signal?: AbortSignal) {
  return apiFetch(`/inspections/planning-options?siteId=${siteId}`, {
    signal,
    parse: (data): InspectionPlanningOptions => {
      if (!isRecord(data) || !Array.isArray(data['templates'])) {
        throw new TypeError('planning options');
      }
      return data as unknown as InspectionPlanningOptions;
    },
  });
}

export interface PlanInspectionBody {
  id: string;
  siteId: string;
  templateId: string;
  inspectorId: string;
  plannedDate: string;
}

export function planInspection(body: PlanInspectionBody, idempotencyKey: string) {
  return apiFetch('/inspections', {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseInspection,
  });
}

export function updateInspection(
  id: string,
  body: { version: number; inspectorId?: string; plannedDate?: string },
  idempotencyKey: string,
) {
  return apiFetch(`/inspections/${id}`, {
    method: 'PATCH',
    body,
    idempotencyKey,
    parse: parseInspection,
  });
}

export function applyInspectionTransition(
  id: string,
  body: { action: InspectionAction; version: number; reason?: string },
  idempotencyKey: string,
) {
  return apiFetch(`/inspections/${id}/transitions`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseInspection,
  });
}

export function saveAnswer(
  inspectionId: string,
  pointId: string,
  body: { version: number | null; answer: InspectionAnswerValue; comment: string },
  idempotencyKey: string,
) {
  return apiFetch(`/inspections/${inspectionId}/answers/${pointId}`, {
    method: 'PUT',
    body,
    idempotencyKey,
    parse: (data): InspectionAnswerView => {
      if (!isRecord(data) || typeof data['pointId'] !== 'string') throw new TypeError('answer');
      return data as unknown as InspectionAnswerView;
    },
  });
}

// ---------------------------------------------------------------- photos

function parsePhoto(data: unknown): InspectionPhotoView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || !isRecord(data['file'])) {
    throw new TypeError('photo');
  }
  return data as unknown as InspectionPhotoView;
}

export function listPhotos(inspectionId: string, signal?: AbortSignal) {
  return apiFetch(`/inspections/${inspectionId}/photos`, {
    signal,
    parse: (data): InspectionPhotoList => {
      if (!isRecord(data) || !Array.isArray(data['items'])) throw new TypeError('photo list');
      return data as unknown as InspectionPhotoList;
    },
  });
}

export interface PhotoUpload {
  /** Chosen once per selected file: a retry sends the same one. */
  id: string;
  pointId: string;
  file: File;
  /** Weight of the file the user chose, sent only when the client compressed it. */
  originalSize?: number;
  onProgress: (fraction: number) => void;
  signal: AbortSignal;
}

export function addPhoto(inspectionId: string, upload: PhotoUpload): Promise<InspectionPhotoView> {
  const form = new FormData();
  form.append('id', upload.id);
  form.append('pointId', upload.pointId);
  if (upload.originalSize !== undefined) form.append('originalSize', String(upload.originalSize));
  form.append('file', upload.file, upload.file.name);
  return apiUpload(`/inspections/${inspectionId}/photos`, {
    form,
    parse: parsePhoto,
    onProgress: upload.onProgress,
    signal: upload.signal,
  });
}

export function removePhoto(inspectionId: string, photoId: string, idempotencyKey: string) {
  return apiFetch(`/inspections/${inspectionId}/photos/${photoId}/archive`, {
    method: 'POST',
    idempotencyKey,
    parse: parsePhoto,
  });
}

export function requestPhotoLink(inspectionId: string, photoId: string) {
  return apiFetch(`/inspections/${inspectionId}/photos/${photoId}/download-link`, {
    method: 'POST',
    parse: (data): FileDownloadLink => {
      if (!isRecord(data) || typeof data['url'] !== 'string') throw new TypeError('link');
      return data as unknown as FileDownloadLink;
    },
  });
}
