import type {
  ContractorAction,
  ContractorHistoryEntry,
  ContractorHoursEntryRequest,
  ContractorHoursView,
  ContractorOption,
  ContractorStandingFilter,
  ContractorStatus,
  ContractorSummary,
  ContractorView,
  FileDownloadLink,
  Paginated,
  PersonView,
} from '@qhse/shared';
import { apiFetch, apiUpload } from '../../lib/api';

export const CONTRACTORS_PAGE_SIZE = 25;

export interface ContractorListParams {
  page: number;
  search: string;
  status: ContractorStatus | '';
  standing: ContractorStandingFilter;
}

export const contractorKeys = {
  all: ['contractors'] as const,
  list: (params: ContractorListParams) => ['contractors', 'list', params] as const,
  detail: (id: string) => ['contractors', 'detail', id] as const,
  history: (id: string) => ['contractors', 'history', id] as const,
  options: ['contractors', 'options'] as const,
  workers: (id: string) => ['contractors', 'workers', id] as const,
  hours: (siteId: string, year: number) => ['contractors', 'hours', siteId, year] as const,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseContractor(data: unknown): ContractorView {
  if (
    !isRecord(data) ||
    typeof data['id'] !== 'string' ||
    !Array.isArray(data['documents']) ||
    !Array.isArray(data['availableActions'])
  ) {
    throw new TypeError('contractor');
  }
  return data as unknown as ContractorView;
}

function parseHours(data: unknown): ContractorHoursView {
  if (!isRecord(data) || !Array.isArray(data['rows']) || !Array.isArray(data['aggregate'])) {
    throw new TypeError('contractor hours');
  }
  return data as unknown as ContractorHoursView;
}

export function listContractors(params: ContractorListParams, signal?: AbortSignal) {
  const search = new URLSearchParams({
    page: String(params.page),
    pageSize: String(CONTRACTORS_PAGE_SIZE),
    standing: params.standing,
  });
  if (params.search.trim()) search.set('search', params.search.trim());
  if (params.status) search.set('status', params.status);
  return apiFetch(`/contractors?${search.toString()}`, {
    signal,
    parse: (data): Paginated<ContractorSummary> => {
      if (!isRecord(data) || !Array.isArray(data['items']) || typeof data['total'] !== 'number') {
        throw new TypeError('paginated response');
      }
      return data as unknown as Paginated<ContractorSummary>;
    },
  });
}

/** The contractors a person or hours may be attached to; empty without any right. */
export function getContractorOptions(signal?: AbortSignal) {
  return apiFetch('/contractors/options', {
    signal,
    parse: (data): ContractorOption[] => {
      if (!Array.isArray(data)) throw new TypeError('contractor options');
      return data as ContractorOption[];
    },
  });
}

export function getContractor(id: string, signal?: AbortSignal) {
  return apiFetch(`/contractors/${id}`, { signal, parse: parseContractor });
}

export function getContractorHistory(id: string, signal?: AbortSignal) {
  return apiFetch(`/contractors/${id}/history`, {
    signal,
    parse: (data): ContractorHistoryEntry[] => {
      if (!Array.isArray(data)) throw new TypeError('contractor history');
      return data as ContractorHistoryEntry[];
    },
  });
}

export function createContractor(
  body: { id: string; name: string; activity: string },
  idempotencyKey: string,
) {
  return apiFetch('/contractors', {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseContractor,
  });
}

export function updateContractor(
  id: string,
  body: { version: number; name?: string; activity?: string },
  idempotencyKey: string,
) {
  return apiFetch(`/contractors/${id}`, {
    method: 'PATCH',
    body,
    idempotencyKey,
    parse: parseContractor,
  });
}

export function transitionContractor(
  id: string,
  body: { action: ContractorAction; version: number; reason?: string },
  idempotencyKey: string,
) {
  return apiFetch(`/contractors/${id}/transitions`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseContractor,
  });
}

export function addContractorDocument(
  id: string,
  body: { id: string; title: string; required: boolean },
  idempotencyKey: string,
) {
  return apiFetch(`/contractors/${id}/documents`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseContractor,
  });
}

export function withdrawContractorDocument(
  id: string,
  documentId: string,
  body: { version: number; reason: string },
  idempotencyKey: string,
) {
  return apiFetch(`/contractors/${id}/documents/${documentId}/withdraw`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseContractor,
  });
}

export interface DocumentFileUpload {
  id: string;
  file: File;
  /** Last valid day; absent when the document does not expire. */
  validUntil?: string;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

export function addContractorDocumentFile(
  id: string,
  documentId: string,
  upload: DocumentFileUpload,
) {
  const form = new FormData();
  form.append('id', upload.id);
  if (upload.validUntil) form.append('validUntil', upload.validUntil);
  form.append('file', upload.file, upload.file.name);
  return apiUpload(`/contractors/${id}/documents/${documentId}/files`, {
    form,
    parse: parseContractor,
    onProgress: upload.onProgress,
    signal: upload.signal,
  });
}

export function requestContractorFileLink(id: string, documentId: string, fileId: string) {
  return apiFetch(`/contractors/${id}/documents/${documentId}/files/${fileId}/download-link`, {
    method: 'POST',
    parse: (data): FileDownloadLink => {
      if (!isRecord(data) || typeof data['url'] !== 'string') throw new TypeError('link');
      return data as unknown as FileDownloadLink;
    },
  });
}

// ---------------------------------------------------------------------- hours

export function getContractorHours(siteId: string, year: number, signal?: AbortSignal) {
  return apiFetch(`/worked-hours/contractors?siteId=${siteId}&year=${String(year)}`, {
    signal,
    parse: parseHours,
  });
}

export function recordContractorHours(body: ContractorHoursEntryRequest, idempotencyKey: string) {
  return apiFetch('/worked-hours/contractor-entries', {
    method: 'PUT',
    body,
    idempotencyKey,
    parse: parseHours,
  });
}

/** The people attached to the contractor, on the sites the caller reads (people:read). */
export function listContractorWorkers(id: string, signal?: AbortSignal) {
  return apiFetch(`/people?contractorId=${id}&status=all&pageSize=100`, {
    signal,
    parse: (data): Paginated<PersonView> => {
      if (!isRecord(data) || !Array.isArray(data['items']) || typeof data['total'] !== 'number') {
        throw new TypeError('paginated response');
      }
      return data as unknown as Paginated<PersonView>;
    },
  });
}
