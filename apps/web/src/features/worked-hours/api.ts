import type {
  WorkedHoursEntryRequest,
  WorkedHoursEntryView,
  WorkedHoursImportResult,
  WorkedHoursValidationRequest,
  WorkedHoursYearView,
} from '@qhse/shared';
import { apiFetch } from '../../lib/api';

export const workedHoursKeys = {
  all: ['worked-hours'] as const,
  year: (year: number) => ['worked-hours', 'year', year] as const,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseYear(data: unknown): WorkedHoursYearView {
  if (!isRecord(data) || typeof data['year'] !== 'number' || !Array.isArray(data['sites'])) {
    throw new TypeError('worked hours year');
  }
  return data as unknown as WorkedHoursYearView;
}

function parseEntry(data: unknown): WorkedHoursEntryView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || typeof data['hours'] !== 'number') {
    throw new TypeError('worked hours entry');
  }
  return data as unknown as WorkedHoursEntryView;
}

function parseImport(data: unknown): WorkedHoursImportResult {
  if (!isRecord(data) || typeof data['changed'] !== 'number') {
    throw new TypeError('worked hours import');
  }
  return data as unknown as WorkedHoursImportResult;
}

export function getWorkedHours(year: number, signal?: AbortSignal) {
  return apiFetch(`/worked-hours?year=${String(year)}`, { signal, parse: parseYear });
}

export function recordWorkedHours(body: WorkedHoursEntryRequest, idempotencyKey: string) {
  return apiFetch('/worked-hours/entries', {
    method: 'PUT',
    body,
    idempotencyKey,
    parse: parseEntry,
  });
}

export function importWorkedHours(content: string, idempotencyKey: string) {
  return apiFetch('/worked-hours/import', {
    method: 'POST',
    body: { content },
    idempotencyKey,
    parse: parseImport,
  });
}

export function validateWorkedHours(body: WorkedHoursValidationRequest, idempotencyKey: string) {
  return apiFetch('/worked-hours/validations', { method: 'POST', body, idempotencyKey });
}
