import type {
  ActiveFilter,
  ClassificationLevel,
  ClassificationValueView,
  IncidentClassificationKind,
  Paginated,
  ResolvedClassificationValue,
  SiteView,
} from '@qhse/shared';
import { apiFetch } from '../../lib/api';

export const VALUES_PAGE_SIZE = 25;

export interface ValueListParams {
  page: number;
  kind: IncidentClassificationKind | '';
  level: ClassificationLevel;
  status: ActiveFilter;
}

export const classificationKeys = {
  all: ['incident-classification'] as const,
  list: (params: ValueListParams) => ['incident-classification', 'list', params] as const,
  detail: (id: string) => ['incident-classification', 'detail', id] as const,
  resolved: (siteId: string) => ['incident-classification', 'resolved', siteId] as const,
  sites: ['incident-classification', 'sites'] as const,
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

function parseValue(data: unknown): ClassificationValueView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || typeof data['code'] !== 'string') {
    throw new TypeError('classification value');
  }
  return data as unknown as ClassificationValueView;
}

function parseResolved(data: unknown): ResolvedClassificationValue[] {
  if (!Array.isArray(data)) throw new TypeError('resolved classification');
  return data as ResolvedClassificationValue[];
}

export function listValues(params: ValueListParams, signal?: AbortSignal) {
  const search = new URLSearchParams({
    page: String(params.page),
    pageSize: String(VALUES_PAGE_SIZE),
    level: params.level,
    status: params.status,
  });
  if (params.kind) search.set('kind', params.kind);
  return apiFetch(`/incident-classification/values?${search.toString()}`, {
    signal,
    parse: (data) => parsePage<ClassificationValueView>(data),
  });
}

export function getValue(id: string, signal?: AbortSignal) {
  return apiFetch(`/incident-classification/values/${id}`, { signal, parse: parseValue });
}

export function createValue(body: object, idempotencyKey: string) {
  return apiFetch('/incident-classification/values', {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseValue,
  });
}

export function updateValue(id: string, body: object, idempotencyKey: string) {
  return apiFetch(`/incident-classification/values/${id}`, {
    method: 'PATCH',
    body,
    idempotencyKey,
    parse: parseValue,
  });
}

export function setValueActive(id: string, active: boolean, idempotencyKey: string) {
  return apiFetch(`/incident-classification/values/${id}/${active ? 'activate' : 'deactivate'}`, {
    method: 'POST',
    idempotencyKey,
    parse: parseValue,
  });
}

/** Active values that apply on a site; without a site, those of the whole tenant. */
export function getResolved(siteId: string, signal?: AbortSignal) {
  const query = siteId ? `?siteId=${siteId}` : '';
  return apiFetch(`/incident-classification/resolved${query}`, { signal, parse: parseResolved });
}

/**
 * Active sites the user can see (the server-side maximum of 100). Reading them needs the
 * organization permission: without it, the list fails and only the whole tenant is offered.
 */
export function listSites(signal?: AbortSignal) {
  return apiFetch('/sites?page=1&pageSize=100&status=active&sort=name&order=asc', {
    signal,
    parse: (data) => parsePage<SiteView>(data),
  });
}
