import type {
  CompanyView,
  DocumentCandidateRole,
  DocumentHistoryEntry,
  DocumentPerson,
  DocumentReadingItem,
  DocumentRecipientsView,
  DocumentType,
  DocumentVersionTransitionRequest,
  DocumentVersionView,
  DocumentView,
  FileDownloadLink,
  Paginated,
  SiteView,
} from '@qhse/shared';
import { apiFetch, apiUpload } from '../../lib/api';

export const DOCUMENTS_PAGE_SIZE = 25;
export const VERSIONS_PAGE_SIZE = 25;

export interface DocumentListParams {
  page: number;
  search: string;
  type: DocumentType | '';
  status: 'active' | 'archived' | 'all';
  workflow: 'all' | 'in_progress';
  review: 'all' | 'due';
}

export const documentKeys = {
  all: ['documents'] as const,
  list: (params: DocumentListParams) => ['documents', 'list', params] as const,
  detail: (id: string) => ['documents', 'detail', id] as const,
  versions: (id: string, page: number) => ['documents', 'versions', id, page] as const,
  places: ['documents', 'places'] as const,
  history: (id: string) => ['documents', 'history', id] as const,
  recipients: (id: string) => ['documents', 'recipients', id] as const,
  candidates: (id: string, role: DocumentCandidateRole) =>
    ['documents', 'candidates', id, role] as const,
  readingList: ['documents', 'reading-list'] as const,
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

function parseDocument(data: unknown): DocumentView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || typeof data['number'] !== 'string') {
    throw new TypeError('document');
  }
  return data as unknown as DocumentView;
}

function parseVersion(data: unknown): DocumentVersionView {
  if (!isRecord(data) || typeof data['versionNumber'] !== 'number') {
    throw new TypeError('document version');
  }
  return data as unknown as DocumentVersionView;
}

export function listDocuments(params: DocumentListParams, signal?: AbortSignal) {
  const search = new URLSearchParams({
    page: String(params.page),
    pageSize: String(DOCUMENTS_PAGE_SIZE),
    status: params.status,
    sort: 'number',
    order: 'asc',
  });
  if (params.search) search.set('search', params.search);
  if (params.type) search.set('type', params.type);
  if (params.workflow !== 'all') search.set('workflow', params.workflow);
  if (params.review !== 'all') search.set('review', params.review);
  return apiFetch(`/documents?${search.toString()}`, {
    signal,
    parse: (data) => parsePage<DocumentView>(data),
  });
}

export function getDocument(id: string, signal?: AbortSignal) {
  return apiFetch(`/documents/${id}`, { signal, parse: parseDocument });
}

export function createDocument(body: object, idempotencyKey: string) {
  return apiFetch('/documents', { method: 'POST', body, idempotencyKey, parse: parseDocument });
}

export function setDocumentArchived(id: string, archived: boolean, idempotencyKey: string) {
  return apiFetch(`/documents/${id}/${archived ? 'archive' : 'restore'}`, {
    method: 'POST',
    idempotencyKey,
    parse: parseDocument,
  });
}

export function listVersions(id: string, page: number, signal?: AbortSignal) {
  return apiFetch(`/documents/${id}/versions?page=${page}&pageSize=${VERSIONS_PAGE_SIZE}`, {
    signal,
    parse: (data) => parsePage<DocumentVersionView>(data),
  });
}

export interface AddVersionRequest {
  documentId: string;
  /** Version of the document the user read. */
  version: number;
  file: File;
  changeNote: string;
  /** Chosen once per selected file: a retry sends the same one. */
  id: string;
  onProgress: (fraction: number) => void;
  signal: AbortSignal;
}

export function addVersion(request: AddVersionRequest): Promise<DocumentVersionView> {
  const form = new FormData();
  form.append('id', request.id);
  form.append('version', String(request.version));
  if (request.changeNote) form.append('changeNote', request.changeNote);
  form.append('file', request.file, request.file.name);
  return apiUpload(`/documents/${request.documentId}/versions`, {
    form,
    parse: parseVersion,
    onProgress: request.onProgress,
    signal: request.signal,
  });
}

export function requestVersionLink(documentId: string, versionId: string) {
  return apiFetch(`/documents/${documentId}/versions/${versionId}/download-link`, {
    method: 'POST',
    parse: (data) => {
      if (!isRecord(data) || typeof data['url'] !== 'string') throw new TypeError('link');
      return data as unknown as FileDownloadLink;
    },
  });
}

/** A place a document can be attached to: a whole company, or one of its sites. */
export interface PlaceOption {
  /** `company:<id>` or `site:<id>`. */
  value: string;
  companyId: string;
  siteId?: string;
  companyName: string;
  siteName?: string;
}

/**
 * Active companies and sites the user can see (100 of each: the server-side maximum).
 * A site carries its company, so a user who sees a site without its company can still
 * attach a document to that site.
 */
export async function listPlaces(signal?: AbortSignal): Promise<PlaceOption[]> {
  const query = 'page=1&pageSize=100&status=active&sort=name&order=asc';
  const [companies, sites] = await Promise.all([
    apiFetch(`/companies?${query}`, { signal, parse: (data) => parsePage<CompanyView>(data) }),
    apiFetch(`/sites?${query}`, { signal, parse: (data) => parsePage<SiteView>(data) }),
  ]);
  return [
    ...companies.items.map((company) => ({
      value: `company:${company.id}`,
      companyId: company.id,
      companyName: company.name,
    })),
    ...sites.items.map((site) => ({
      value: `site:${site.id}`,
      companyId: site.companyId,
      siteId: site.id,
      companyName: site.companyName,
      siteName: site.name,
    })),
  ];
}

function parseArray<T>(label: string) {
  return (data: unknown): T[] => {
    if (!Array.isArray(data)) throw new TypeError(label);
    return data as T[];
  };
}

export function transitionVersion(
  documentId: string,
  versionId: string,
  body: DocumentVersionTransitionRequest,
  idempotencyKey: string,
) {
  return apiFetch(`/documents/${documentId}/versions/${versionId}/transitions`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseDocument,
  });
}

export function getDocumentHistory(id: string, signal?: AbortSignal) {
  return apiFetch(`/documents/${id}/history`, {
    signal,
    parse: parseArray<DocumentHistoryEntry>('history'),
  });
}

export function listCandidates(id: string, role: DocumentCandidateRole, signal?: AbortSignal) {
  return apiFetch(`/documents/${id}/candidates?role=${role}`, {
    signal,
    parse: parseArray<DocumentPerson>('candidates'),
  });
}

export function getRecipients(id: string, signal?: AbortSignal) {
  return apiFetch(`/documents/${id}/recipients`, {
    signal,
    parse: (data) => {
      if (!isRecord(data) || !Array.isArray(data['recipients'])) throw new TypeError('recipients');
      return data as unknown as DocumentRecipientsView;
    },
  });
}

export function addRecipients(id: string, userIds: string[], idempotencyKey: string) {
  return apiFetch(`/documents/${id}/recipients`, {
    method: 'POST',
    body: { userIds },
    idempotencyKey,
    parse: (data) => data as DocumentRecipientsView,
  });
}

export function removeRecipient(id: string, userId: string, idempotencyKey: string) {
  return apiFetch(`/documents/${id}/recipients/${userId}/remove`, {
    method: 'POST',
    idempotencyKey,
    parse: (data) => data as DocumentRecipientsView,
  });
}

export function acknowledgeDocument(id: string, versionId: string, idempotencyKey: string) {
  return apiFetch(`/documents/${id}/acknowledgements`, {
    method: 'POST',
    body: { versionId },
    idempotencyKey,
    parse: parseDocument,
  });
}

export function getReadingList(signal?: AbortSignal) {
  return apiFetch('/documents/reading-list', {
    signal,
    parse: parseArray<DocumentReadingItem>('reading list'),
  });
}
