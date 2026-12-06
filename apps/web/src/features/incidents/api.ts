import type {
  FileDownloadLink,
  IncidentAction,
  IncidentAttachmentList,
  IncidentAttachmentView,
  IncidentHistoryEntry,
  IncidentQualificationRequest,
  IncidentStatus,
  IncidentView,
  Paginated,
  ReportingSite,
  ResolvedClassificationValue,
} from '@qhse/shared';
import { apiFetch, apiUpload } from '../../lib/api';

export const INCIDENTS_PAGE_SIZE = 25;

export interface IncidentListParams {
  page: number;
  search: string;
  status: IncidentStatus | '';
  mine: boolean;
  /** Empty: every site of the caller's scope. */
  siteId: string;
}

export const incidentKeys = {
  all: ['incidents'] as const,
  list: (params: IncidentListParams) => ['incidents', 'list', params] as const,
  detail: (id: string) => ['incidents', 'detail', id] as const,
  sites: ['incidents', 'reporting-sites'] as const,
  classification: (siteId: string) => ['incidents', 'classification', siteId] as const,
  history: (id: string) => ['incidents', 'history', id] as const,
  applicable: (id: string) => ['incidents', 'applicable', id] as const,
  attachments: (id: string) => ['incidents', 'attachments', id] as const,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parsePage<T>(data: unknown): Paginated<T> {
  if (!isRecord(data) || !Array.isArray(data['items']) || typeof data['total'] !== 'number') {
    throw new TypeError('paginated response');
  }
  return data as unknown as Paginated<T>;
}

function parseIncident(data: unknown): IncidentView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || typeof data['number'] !== 'string') {
    throw new TypeError('incident');
  }
  return data as unknown as IncidentView;
}

function parseArray<T>(what: string) {
  return (data: unknown): T[] => {
    if (!Array.isArray(data)) throw new TypeError(what);
    return data as T[];
  };
}

/** The filters and order of the list, without paging (shared with its export). */
export function incidentFilters(params: Omit<IncidentListParams, 'page'>): URLSearchParams {
  const search = new URLSearchParams({ sort: 'createdAt', order: 'desc' });
  if (params.search) search.set('search', params.search);
  if (params.status) search.set('status', params.status);
  if (params.mine) search.set('mine', 'true');
  if (params.siteId) search.set('siteId', params.siteId);
  return search;
}

export function listIncidents(params: IncidentListParams, signal?: AbortSignal) {
  const search = incidentFilters(params);
  search.set('page', String(params.page));
  search.set('pageSize', String(INCIDENTS_PAGE_SIZE));
  return apiFetch(`/incidents?${search.toString()}`, {
    signal,
    parse: (data) => parsePage<IncidentView>(data),
  });
}

export function getIncident(id: string, signal?: AbortSignal) {
  return apiFetch(`/incidents/${id}`, { signal, parse: parseIncident });
}

export function createIncident(body: object, idempotencyKey: string) {
  return apiFetch('/incidents', { method: 'POST', body, idempotencyKey, parse: parseIncident });
}

export function updateIncident(id: string, body: object, idempotencyKey: string) {
  return apiFetch(`/incidents/${id}`, {
    method: 'PATCH',
    body,
    idempotencyKey,
    parse: parseIncident,
  });
}

export function applyTransition(
  id: string,
  body: { action: IncidentAction; version: number; reason?: string },
  idempotencyKey: string,
) {
  return apiFetch(`/incidents/${id}/transitions`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseIncident,
  });
}

export function listReportingSites(signal?: AbortSignal) {
  return apiFetch('/incidents/reporting-sites', {
    signal,
    parse: parseArray<ReportingSite>('reporting sites'),
  });
}

export function getReportingClassification(siteId: string, signal?: AbortSignal) {
  return apiFetch(`/incidents/reporting-sites/${siteId}/classification`, {
    signal,
    parse: parseArray<ResolvedClassificationValue>('classification'),
  });
}

export function getIncidentHistory(id: string, signal?: AbortSignal) {
  return apiFetch(`/incidents/${id}/history`, {
    signal,
    parse: parseArray<IncidentHistoryEntry>('incident history'),
  });
}

/** Values that apply on the site of an incident (for its qualification). */
export function getApplicableClassification(id: string, signal?: AbortSignal) {
  return apiFetch(`/incidents/${id}/applicable-classification`, {
    signal,
    parse: parseArray<ResolvedClassificationValue>('classification'),
  });
}

export function qualifyIncident(
  id: string,
  body: IncidentQualificationRequest,
  idempotencyKey: string,
) {
  return apiFetch(`/incidents/${id}/qualification`, {
    method: 'PUT',
    body,
    idempotencyKey,
    parse: parseIncident,
  });
}

// ---------------------------------------------------------------- attachments (P2-04)

function parseAttachment(data: unknown): IncidentAttachmentView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || !isRecord(data['file'])) {
    throw new TypeError('attachment');
  }
  return data as unknown as IncidentAttachmentView;
}

export function listAttachments(incidentId: string, signal?: AbortSignal) {
  return apiFetch(`/incidents/${incidentId}/attachments`, {
    signal,
    parse: (data): IncidentAttachmentList => {
      if (!isRecord(data) || !Array.isArray(data['items'])) throw new TypeError('attachments');
      return data as unknown as IncidentAttachmentList;
    },
  });
}

export interface AddAttachmentRequest {
  incidentId: string;
  file: File;
  caption: string;
  /** Weight of the file the user chose, sent only when the client compressed it. */
  originalSize?: number;
  /** Chosen once per selected file: a retry sends the same one. */
  id: string;
  onProgress: (fraction: number) => void;
  signal: AbortSignal;
}

export function addAttachment(request: AddAttachmentRequest): Promise<IncidentAttachmentView> {
  const form = new FormData();
  form.append('id', request.id);
  if (request.caption) form.append('caption', request.caption);
  if (request.originalSize !== undefined) form.append('originalSize', String(request.originalSize));
  form.append('file', request.file, request.file.name);
  return apiUpload(`/incidents/${request.incidentId}/attachments`, {
    form,
    parse: parseAttachment,
    onProgress: request.onProgress,
    signal: request.signal,
  });
}

export function removeAttachment(incidentId: string, attachmentId: string, idempotencyKey: string) {
  return apiFetch(`/incidents/${incidentId}/attachments/${attachmentId}/archive`, {
    method: 'POST',
    idempotencyKey,
    parse: parseAttachment,
  });
}

export function requestAttachmentLink(incidentId: string, attachmentId: string) {
  return apiFetch(`/incidents/${incidentId}/attachments/${attachmentId}/download-link`, {
    method: 'POST',
    parse: (data): FileDownloadLink => {
      if (!isRecord(data) || typeof data['url'] !== 'string') throw new TypeError('link');
      return data as unknown as FileDownloadLink;
    },
  });
}
