import type {
  ArchiveFilter,
  Paginated,
  PersonFormOptions,
  PersonView,
  UserSummary,
} from '@qhse/shared';
import { apiFetch } from '../../lib/api';

export const PEOPLE_PAGE_SIZE = 25;

export interface PeopleFilters {
  status: ArchiveFilter;
  search: string;
}

export const peopleKeys = {
  all: ['people'] as const,
  list: (filters: PeopleFilters, page: number) => ['people', 'list', filters, page] as const,
  options: ['people', 'options'] as const,
  detail: (id: string) => ['people', 'detail', id] as const,
  accounts: (search: string) => ['people', 'accounts', search] as const,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parsePerson(data: unknown): PersonView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || !isRecord(data['site'])) {
    throw new TypeError('person');
  }
  return data as unknown as PersonView;
}

function parsePage<T>(data: unknown): Paginated<T> {
  if (!isRecord(data) || !Array.isArray(data['items']) || typeof data['total'] !== 'number') {
    throw new TypeError('paginated response');
  }
  return data as unknown as Paginated<T>;
}

function parseOptions(data: unknown): PersonFormOptions {
  if (!isRecord(data) || !Array.isArray(data['sites']) || !Array.isArray(data['employers'])) {
    throw new TypeError('person options');
  }
  return data as unknown as PersonFormOptions;
}

export function listPeople(filters: PeopleFilters, page: number, signal?: AbortSignal) {
  const search = new URLSearchParams({
    status: filters.status,
    page: String(page),
    pageSize: String(PEOPLE_PAGE_SIZE),
  });
  if (filters.search.trim()) search.set('search', filters.search.trim());
  return apiFetch(`/people?${search.toString()}`, {
    signal,
    parse: (data) => parsePage<PersonView>(data),
  });
}

export function getPersonOptions(signal?: AbortSignal) {
  return apiFetch('/people/options', { signal, parse: parseOptions });
}

export function getPerson(id: string, signal?: AbortSignal) {
  return apiFetch(`/people/${id}`, { signal, parse: parsePerson });
}

/** Accounts of the tenant that may be linked (needs `user:read` on the whole tenant). */
export function searchAccounts(search: string, signal?: AbortSignal) {
  const query = new URLSearchParams({ page: '1', pageSize: '20' });
  if (search.trim()) query.set('search', search.trim());
  return apiFetch(`/users?${query.toString()}`, {
    signal,
    parse: (data) => parsePage<UserSummary>(data),
  });
}

export interface PersonFields {
  siteId: string;
  employerId: string;
  contractorId?: string | null;
  lastName: string;
  firstName: string;
  employeeNumber: string | null;
  userId?: string | null;
}

export function createPerson(body: PersonFields & { id: string }, idempotencyKey: string) {
  return apiFetch('/people', { method: 'POST', body, idempotencyKey, parse: parsePerson });
}

export function updatePerson(
  id: string,
  body: Partial<PersonFields> & { version: number },
  idempotencyKey: string,
) {
  return apiFetch(`/people/${id}`, { method: 'PATCH', body, idempotencyKey, parse: parsePerson });
}

export function setPersonArchived(id: string, archived: boolean, idempotencyKey: string) {
  return apiFetch(`/people/${id}/${archived ? 'archive' : 'restore'}`, {
    method: 'POST',
    idempotencyKey,
    parse: parsePerson,
  });
}
