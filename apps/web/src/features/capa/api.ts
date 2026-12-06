import type {
  CapaAction,
  CapaEvidenceList,
  CapaEvidenceView,
  CapaHistoryEntry,
  CapaPerson,
  CapaPriority,
  CapaSite,
  CapaSourceType,
  CapaStatus,
  CapaSummary,
  CapaType,
  CapaView,
  FileDownloadLink,
  Paginated,
} from '@qhse/shared';
import type { RecordFileUpload } from '../../components/RecordAttachments';
import { apiFetch, apiUpload } from '../../lib/api';

export const CAPA_PAGE_SIZE = 25;

export interface CapaListParams {
  page: number;
  search: string;
  status: CapaStatus | '';
  priority: CapaPriority | '';
  overdue: boolean;
  mine: boolean;
  /** Only open or in progress actions. */
  active: boolean;
  /** Empty: every site of the caller's scope. */
  siteId: string;
}

export const capaKeys = {
  all: ['capa'] as const,
  list: (params: CapaListParams) => ['capa', 'list', params] as const,
  bySource: (sourceId: string) => ['capa', 'source', sourceId] as const,
  detail: (id: string) => ['capa', 'detail', id] as const,
  history: (id: string) => ['capa', 'history', id] as const,
  evidence: (id: string) => ['capa', 'evidence', id] as const,
  sites: ['capa', 'creation-sites'] as const,
  candidates: (siteId: string) => ['capa', 'candidates', siteId] as const,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseAction(data: unknown): CapaView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || !isRecord(data['owner'])) {
    throw new TypeError('CAPA action');
  }
  return data as unknown as CapaView;
}

function parseArray<T>(what: string) {
  return (data: unknown): T[] => {
    if (!Array.isArray(data)) throw new TypeError(what);
    return data as T[];
  };
}

function parsePage(data: unknown): Paginated<CapaSummary> {
  if (!isRecord(data) || !Array.isArray(data['items']) || typeof data['total'] !== 'number') {
    throw new TypeError('paginated response');
  }
  return data as unknown as Paginated<CapaSummary>;
}

/** The filters and order of the list, without paging (shared with its export). */
export function capaFilters(params: Omit<CapaListParams, 'page'>): URLSearchParams {
  const search = new URLSearchParams({ sort: 'dueDate', order: 'asc' });
  if (params.search) search.set('search', params.search);
  if (params.status) search.set('status', params.status);
  if (params.priority) search.set('priority', params.priority);
  if (params.overdue) search.set('overdue', 'true');
  if (params.mine) search.set('mine', 'true');
  if (params.active) search.set('active', 'true');
  if (params.siteId) search.set('siteId', params.siteId);
  return search;
}

export function listActions(params: CapaListParams, signal?: AbortSignal) {
  const search = capaFilters(params);
  search.set('page', String(params.page));
  search.set('pageSize', String(CAPA_PAGE_SIZE));
  return apiFetch(`/capa?${search.toString()}`, { signal, parse: parsePage });
}

/** The actions of an incident (at most 100: more would call for the list page). */
export function listSourceActions(
  source: { type: CapaSourceType; id: string },
  signal?: AbortSignal,
) {
  const search = new URLSearchParams({
    sourceType: source.type,
    sourceId: source.id,
    pageSize: '100',
  });
  return apiFetch(`/capa?${search.toString()}`, { signal, parse: parsePage });
}

export function getAction(id: string, signal?: AbortSignal) {
  return apiFetch(`/capa/${id}`, { signal, parse: parseAction });
}

export function getActionHistory(id: string, signal?: AbortSignal) {
  return apiFetch(`/capa/${id}/history`, {
    signal,
    parse: parseArray<CapaHistoryEntry>('CAPA history'),
  });
}

export function getCreationSites(signal?: AbortSignal) {
  return apiFetch('/capa/creation-sites', { signal, parse: parseArray<CapaSite>('CAPA sites') });
}

export function getOwnerCandidates(siteId: string, signal?: AbortSignal) {
  return apiFetch(`/capa/owner-candidates?siteId=${siteId}`, {
    signal,
    parse: parseArray<CapaPerson>('owner candidates'),
  });
}

export interface CreateActionBody {
  id: string;
  type: CapaType;
  priority: CapaPriority;
  title: string;
  description?: string;
  siteId?: string;
  source?: { type: CapaSourceType; id: string };
  ownerId: string;
  dueDate: string;
}

export function createAction(body: CreateActionBody, idempotencyKey: string) {
  return apiFetch('/capa', { method: 'POST', body, idempotencyKey, parse: parseAction });
}

export function updateAction(id: string, body: object, idempotencyKey: string) {
  return apiFetch(`/capa/${id}`, { method: 'PATCH', body, idempotencyKey, parse: parseAction });
}

export function reassignAction(
  id: string,
  body: { version: number; ownerId: string; dueDate: string; reason: string },
  idempotencyKey: string,
) {
  return apiFetch(`/capa/${id}/assignment`, {
    method: 'PUT',
    body,
    idempotencyKey,
    parse: parseAction,
  });
}

export function applyActionTransition(
  id: string,
  body: { action: CapaAction; version: number; reason?: string },
  idempotencyKey: string,
) {
  return apiFetch(`/capa/${id}/transitions`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseAction,
  });
}

// ---------------------------------------------------------------- evidence (P2-07)

function parseEvidence(data: unknown): CapaEvidenceView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || !isRecord(data['file'])) {
    throw new TypeError('evidence');
  }
  return data as unknown as CapaEvidenceView;
}

export function listEvidence(actionId: string, signal?: AbortSignal) {
  return apiFetch(`/capa/${actionId}/evidence`, {
    signal,
    parse: (data): CapaEvidenceList => {
      if (!isRecord(data) || !Array.isArray(data['items'])) throw new TypeError('evidence list');
      return data as unknown as CapaEvidenceList;
    },
  });
}

export function addEvidence(actionId: string, upload: RecordFileUpload): Promise<CapaEvidenceView> {
  const form = new FormData();
  form.append('id', upload.id);
  if (upload.caption) form.append('caption', upload.caption);
  if (upload.originalSize !== undefined) form.append('originalSize', String(upload.originalSize));
  form.append('file', upload.file, upload.file.name);
  return apiUpload(`/capa/${actionId}/evidence`, {
    form,
    parse: parseEvidence,
    onProgress: upload.onProgress,
    signal: upload.signal,
  });
}

export function removeEvidence(actionId: string, evidenceId: string, idempotencyKey: string) {
  return apiFetch(`/capa/${actionId}/evidence/${evidenceId}/archive`, {
    method: 'POST',
    idempotencyKey,
    parse: parseEvidence,
  });
}

export function requestEvidenceLink(actionId: string, evidenceId: string) {
  return apiFetch(`/capa/${actionId}/evidence/${evidenceId}/download-link`, {
    method: 'POST',
    parse: (data): FileDownloadLink => {
      if (!isRecord(data) || typeof data['url'] !== 'string') throw new TypeError('link');
      return data as unknown as FileDownloadLink;
    },
  });
}
