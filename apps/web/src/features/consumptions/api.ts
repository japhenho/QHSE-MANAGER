import type {
  ArchiveFilter,
  ConsumptionEntryRequest,
  ConsumptionEntryView,
  ConsumptionImportResult,
  ConsumptionItemList,
  ConsumptionItemView,
  ConsumptionValidationRequest,
  ConsumptionYearView,
  LocalizedLabels,
} from '@qhse/shared';
import { apiFetch } from '../../lib/api';

export const consumptionKeys = {
  all: ['consumptions'] as const,
  year: (year: number) => ['consumptions', 'year', year] as const,
  allItems: ['consumption-items'] as const,
  items: (status: ArchiveFilter) => ['consumption-items', status] as const,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseYear(data: unknown): ConsumptionYearView {
  if (
    !isRecord(data) ||
    typeof data['year'] !== 'number' ||
    !Array.isArray(data['sites']) ||
    !Array.isArray(data['items'])
  ) {
    throw new TypeError('consumption year');
  }
  return data as unknown as ConsumptionYearView;
}

function parseEntry(data: unknown): ConsumptionEntryView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || typeof data['quantity'] !== 'string') {
    throw new TypeError('consumption entry');
  }
  return data as unknown as ConsumptionEntryView;
}

function parseImport(data: unknown): ConsumptionImportResult {
  if (!isRecord(data) || typeof data['changed'] !== 'number') {
    throw new TypeError('consumption import');
  }
  return data as unknown as ConsumptionImportResult;
}

function parseItem(data: unknown): ConsumptionItemView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || typeof data['unit'] !== 'string') {
    throw new TypeError('consumption item');
  }
  return data as unknown as ConsumptionItemView;
}

// ------------------------------------------------------------------ cells

export function getConsumptions(year: number, signal?: AbortSignal) {
  return apiFetch(`/consumptions?year=${String(year)}`, { signal, parse: parseYear });
}

export function recordConsumption(body: ConsumptionEntryRequest, idempotencyKey: string) {
  return apiFetch('/consumptions/entries', {
    method: 'PUT',
    body,
    idempotencyKey,
    parse: parseEntry,
  });
}

export function importConsumptions(content: string, idempotencyKey: string) {
  return apiFetch('/consumptions/import', {
    method: 'POST',
    body: { content },
    idempotencyKey,
    parse: parseImport,
  });
}

export function validateConsumptions(body: ConsumptionValidationRequest, idempotencyKey: string) {
  return apiFetch('/consumptions/validations', { method: 'POST', body, idempotencyKey });
}

// ------------------------------------------------------------------ items

export function listConsumptionItems(status: ArchiveFilter, signal?: AbortSignal) {
  return apiFetch(`/consumption-items?status=${status}`, {
    signal,
    parse: (data): ConsumptionItemList => {
      if (!isRecord(data) || !Array.isArray(data['items'])) {
        throw new TypeError('consumption items');
      }
      return data as unknown as ConsumptionItemList;
    },
  });
}

export function createConsumptionItem(
  body: { id: string; code: string; labels: LocalizedLabels; unit: string },
  idempotencyKey: string,
) {
  return apiFetch('/consumption-items', { method: 'POST', body, idempotencyKey, parse: parseItem });
}

export function updateConsumptionItem(
  id: string,
  body: { version: number; labels: LocalizedLabels },
  idempotencyKey: string,
) {
  return apiFetch(`/consumption-items/${id}`, {
    method: 'PATCH',
    body,
    idempotencyKey,
    parse: parseItem,
  });
}

export function setConsumptionItemArchived(id: string, archived: boolean, idempotencyKey: string) {
  return apiFetch(`/consumption-items/${id}/${archived ? 'archive' : 'restore'}`, {
    method: 'POST',
    idempotencyKey,
    parse: parseItem,
  });
}
