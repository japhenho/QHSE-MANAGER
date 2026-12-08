import type {
  ArchiveFilter,
  LocalizedLabels,
  Paginated,
  PpeIssueAction,
  PpeIssueHistoryEntry,
  PpeIssueOptions,
  PpeIssueStatus,
  PpeIssueSummary,
  PpeIssueView,
  PpeItemList,
  PpeItemView,
  PpeRenewalFilter,
} from '@qhse/shared';
import { apiFetch } from '../../lib/api';

export const PPE_PAGE_SIZE = 25;

export interface PpeIssueListParams {
  page: number;
  status: PpeIssueStatus | '';
  renewal: PpeRenewalFilter | '';
  /** Empty: every site of the caller's scope. */
  siteId: string;
}

export const ppeKeys = {
  items: (status: ArchiveFilter) => ['ppe-items', status] as const,
  allItems: ['ppe-items'] as const,
  all: ['ppe-issues'] as const,
  list: (params: PpeIssueListParams) => ['ppe-issues', 'list', params] as const,
  detail: (id: string) => ['ppe-issues', 'detail', id] as const,
  history: (id: string) => ['ppe-issues', 'history', id] as const,
  options: (siteId: string) => ['ppe-issues', 'options', siteId] as const,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseItem(data: unknown): PpeItemView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || typeof data['code'] !== 'string') {
    throw new TypeError('PPE article');
  }
  return data as unknown as PpeItemView;
}

function parseIssue(data: unknown): PpeIssueView {
  if (
    !isRecord(data) ||
    typeof data['id'] !== 'string' ||
    !Array.isArray(data['availableActions'])
  ) {
    throw new TypeError('PPE issue');
  }
  return data as unknown as PpeIssueView;
}

// ------------------------------------------------------------------- catalogue

export function listPpeItems(status: ArchiveFilter, signal?: AbortSignal) {
  return apiFetch(`/ppe-items?status=${status}`, {
    signal,
    parse: (data): PpeItemList => {
      if (!isRecord(data) || !Array.isArray(data['items'])) throw new TypeError('PPE articles');
      return data as unknown as PpeItemList;
    },
  });
}

export interface PpeItemFields {
  labels: LocalizedLabels;
  lifespanMonths: number | null;
}

export function createPpeItem(
  body: PpeItemFields & { id: string; code: string },
  idempotencyKey: string,
) {
  return apiFetch('/ppe-items', { method: 'POST', body, idempotencyKey, parse: parseItem });
}

export function updatePpeItem(
  id: string,
  body: Partial<PpeItemFields> & { version: number },
  idempotencyKey: string,
) {
  return apiFetch(`/ppe-items/${id}`, { method: 'PATCH', body, idempotencyKey, parse: parseItem });
}

export function setPpeItemArchived(id: string, archived: boolean, idempotencyKey: string) {
  return apiFetch(`/ppe-items/${id}/${archived ? 'archive' : 'restore'}`, {
    method: 'POST',
    idempotencyKey,
    parse: parseItem,
  });
}

// --------------------------------------------------------------------- issues

export function listPpeIssues(params: PpeIssueListParams, signal?: AbortSignal) {
  const search = new URLSearchParams({
    page: String(params.page),
    pageSize: String(PPE_PAGE_SIZE),
  });
  if (params.status) search.set('status', params.status);
  if (params.renewal) search.set('renewal', params.renewal);
  if (params.siteId) search.set('siteId', params.siteId);
  return apiFetch(`/ppe-issues?${search.toString()}`, {
    signal,
    parse: (data): Paginated<PpeIssueSummary> => {
      if (!isRecord(data) || !Array.isArray(data['items']) || typeof data['total'] !== 'number') {
        throw new TypeError('paginated response');
      }
      return data as unknown as Paginated<PpeIssueSummary>;
    },
  });
}

/** Sites where the caller issues articles; with a site, its people and the articles. */
export function getPpeIssueOptions(siteId: string, signal?: AbortSignal) {
  const query = siteId ? `?siteId=${siteId}` : '';
  return apiFetch(`/ppe-issues/options${query}`, {
    signal,
    parse: (data): PpeIssueOptions => {
      if (!isRecord(data) || !Array.isArray(data['sites']) || !Array.isArray(data['people'])) {
        throw new TypeError('PPE options');
      }
      return data as unknown as PpeIssueOptions;
    },
  });
}

export function getPpeIssue(id: string, signal?: AbortSignal) {
  return apiFetch(`/ppe-issues/${id}`, { signal, parse: parseIssue });
}

export function getPpeIssueHistory(id: string, signal?: AbortSignal) {
  return apiFetch(`/ppe-issues/${id}/history`, {
    signal,
    parse: (data): PpeIssueHistoryEntry[] => {
      if (!Array.isArray(data)) throw new TypeError('PPE issue history');
      return data as PpeIssueHistoryEntry[];
    },
  });
}

export interface IssuePpeBody {
  id: string;
  personId: string;
  itemId: string;
  size: string | null;
  issuedOn: string;
}

export function issuePpe(body: IssuePpeBody, idempotencyKey: string) {
  return apiFetch('/ppe-issues', { method: 'POST', body, idempotencyKey, parse: parseIssue });
}

export function transitionPpeIssue(
  id: string,
  body: { action: PpeIssueAction; version: number; on: string; reason?: string },
  idempotencyKey: string,
) {
  return apiFetch(`/ppe-issues/${id}/transitions`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseIssue,
  });
}
