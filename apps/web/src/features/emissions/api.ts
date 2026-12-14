import type {
  ArchiveFilter,
  EmissionParameterList,
  EmissionParameterView,
  EmissionPointFormOptions,
  EmissionPointHistoryEntry,
  EmissionPointKind,
  EmissionPointSummary,
  EmissionPointView,
  EmissionReadingFormOptions,
  EmissionReadingSummary,
  EmissionReadingView,
  EmissionResult,
  FileDownloadLink,
  LocalizedLabels,
  Paginated,
} from '@qhse/shared';
import { apiFetch, apiUpload } from '../../lib/api';

export const EMISSIONS_PAGE_SIZE = 25;

export interface EmissionPointListParams {
  page: number;
  search: string;
  kind: EmissionPointKind | '';
  status: ArchiveFilter;
  /** Empty: every site of the caller's scope. */
  siteId: string;
}

export interface EmissionReadingListParams {
  page: number;
  result: EmissionResult | '';
  /** Only readings taken with an instrument that was not calibrated on their day. */
  flagged: boolean;
  includeCorrected: boolean;
  siteId: string;
  pointId: string;
}

export const emissionKeys = {
  parameters: (status: ArchiveFilter) => ['emission-parameters', status] as const,
  allParameters: ['emission-parameters'] as const,
  all: ['emissions'] as const,
  points: (params: EmissionPointListParams) => ['emissions', 'points', params] as const,
  point: (id: string) => ['emissions', 'point', id] as const,
  history: (id: string) => ['emissions', 'history', id] as const,
  pointOptions: ['emissions', 'point-options'] as const,
  readings: (params: EmissionReadingListParams) => ['emissions', 'readings', params] as const,
  reading: (id: string) => ['emissions', 'reading', id] as const,
  readingOptions: (pointId: string) => ['emissions', 'reading-options', pointId] as const,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function paginated<T>(what: string) {
  return (data: unknown): Paginated<T> => {
    if (!isRecord(data) || !Array.isArray(data['items']) || typeof data['total'] !== 'number') {
      throw new TypeError(what);
    }
    return data as unknown as Paginated<T>;
  };
}

function parseParameter(data: unknown): EmissionParameterView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || typeof data['unit'] !== 'string') {
    throw new TypeError('emission parameter');
  }
  return data as unknown as EmissionParameterView;
}

function parsePoint(data: unknown): EmissionPointView {
  if (
    !isRecord(data) ||
    typeof data['id'] !== 'string' ||
    !Array.isArray(data['limits']) ||
    !Array.isArray(data['readings'])
  ) {
    throw new TypeError('emission point');
  }
  return data as unknown as EmissionPointView;
}

function parseReading(data: unknown): EmissionReadingView {
  if (
    !isRecord(data) ||
    typeof data['id'] !== 'string' ||
    typeof data['value'] !== 'string' ||
    typeof data['result'] !== 'string'
  ) {
    throw new TypeError('emission reading');
  }
  return data as unknown as EmissionReadingView;
}

// -------------------------------------------------------------- parameters

export function listEmissionParameters(status: ArchiveFilter, signal?: AbortSignal) {
  return apiFetch(`/emission-parameters?status=${status}`, {
    signal,
    parse: (data): EmissionParameterList => {
      if (!isRecord(data) || !Array.isArray(data['items'])) {
        throw new TypeError('emission parameters');
      }
      return data as unknown as EmissionParameterList;
    },
  });
}

export function createEmissionParameter(
  body: { id: string; code: string; labels: LocalizedLabels; unit: string },
  idempotencyKey: string,
) {
  return apiFetch('/emission-parameters', {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseParameter,
  });
}

export function updateEmissionParameter(
  id: string,
  body: { version: number; labels: LocalizedLabels },
  idempotencyKey: string,
) {
  return apiFetch(`/emission-parameters/${id}`, {
    method: 'PATCH',
    body,
    idempotencyKey,
    parse: parseParameter,
  });
}

export function setEmissionParameterArchived(
  id: string,
  archived: boolean,
  idempotencyKey: string,
) {
  return apiFetch(`/emission-parameters/${id}/${archived ? 'archive' : 'restore'}`, {
    method: 'POST',
    idempotencyKey,
    parse: parseParameter,
  });
}

// ------------------------------------------------------------------ points

export function listEmissionPoints(params: EmissionPointListParams, signal?: AbortSignal) {
  const search = new URLSearchParams({
    page: String(params.page),
    pageSize: String(EMISSIONS_PAGE_SIZE),
    status: params.status,
  });
  if (params.search) search.set('search', params.search);
  if (params.kind) search.set('kind', params.kind);
  if (params.siteId) search.set('siteId', params.siteId);
  return apiFetch(`/emission-points?${search.toString()}`, {
    signal,
    parse: paginated<EmissionPointSummary>('emission points'),
  });
}

/** Sites where the caller manages points. */
export function getEmissionPointOptions(signal?: AbortSignal) {
  return apiFetch('/emission-points/options', {
    signal,
    parse: (data): EmissionPointFormOptions => {
      if (!isRecord(data) || !Array.isArray(data['sites'])) {
        throw new TypeError('emission point options');
      }
      return data as unknown as EmissionPointFormOptions;
    },
  });
}

export function getEmissionPoint(id: string, signal?: AbortSignal) {
  return apiFetch(`/emission-points/${id}`, { signal, parse: parsePoint });
}

export function getEmissionPointHistory(id: string, signal?: AbortSignal) {
  return apiFetch(`/emission-points/${id}/history`, {
    signal,
    parse: (data): EmissionPointHistoryEntry[] => {
      if (!Array.isArray(data)) throw new TypeError('emission point history');
      return data as EmissionPointHistoryEntry[];
    },
  });
}

export interface EmissionPointFields {
  name: string;
  kind: EmissionPointKind;
  description?: string | null;
}

export function createEmissionPoint(
  body: EmissionPointFields & { id: string; siteId: string; code: string },
  idempotencyKey: string,
) {
  return apiFetch('/emission-points', { method: 'POST', body, idempotencyKey, parse: parsePoint });
}

export function updateEmissionPoint(
  id: string,
  body: Partial<EmissionPointFields> & { version: number },
  idempotencyKey: string,
) {
  return apiFetch(`/emission-points/${id}`, {
    method: 'PATCH',
    body,
    idempotencyKey,
    parse: parsePoint,
  });
}

export function setEmissionPointArchived(id: string, archived: boolean, idempotencyKey: string) {
  return apiFetch(`/emission-points/${id}/${archived ? 'archive' : 'restore'}`, {
    method: 'POST',
    idempotencyKey,
    parse: parsePoint,
  });
}

export interface EmissionLimitFields {
  id: string;
  parameterId: string;
  effectiveFrom: string;
  minValue: string | null;
  maxValue: string | null;
  origin: string;
}

export function addEmissionLimit(id: string, body: EmissionLimitFields, idempotencyKey: string) {
  return apiFetch(`/emission-points/${id}/limits`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parsePoint,
  });
}

// ---------------------------------------------------------------- readings

export function listEmissionReadings(params: EmissionReadingListParams, signal?: AbortSignal) {
  const search = new URLSearchParams({
    page: String(params.page),
    pageSize: String(EMISSIONS_PAGE_SIZE),
  });
  if (params.result) search.set('result', params.result);
  if (params.flagged) search.set('flagged', 'true');
  if (params.includeCorrected) search.set('includeCorrected', 'true');
  if (params.siteId) search.set('siteId', params.siteId);
  if (params.pointId) search.set('pointId', params.pointId);
  return apiFetch(`/emission-readings?${search.toString()}`, {
    signal,
    parse: paginated<EmissionReadingSummary>('emission readings'),
  });
}

/** What a reading of a point may name: its parameters, limits and instruments. */
export function getEmissionReadingOptions(pointId: string, signal?: AbortSignal) {
  return apiFetch(`/emission-readings/options?${new URLSearchParams({ pointId }).toString()}`, {
    signal,
    parse: (data): EmissionReadingFormOptions => {
      if (!isRecord(data) || !Array.isArray(data['parameters'])) {
        throw new TypeError('emission reading options');
      }
      return data as unknown as EmissionReadingFormOptions;
    },
  });
}

export function getEmissionReading(id: string, signal?: AbortSignal) {
  return apiFetch(`/emission-readings/${id}`, { signal, parse: parseReading });
}

export interface ReadingRecord {
  id: string;
  pointId: string;
  parameterId: string;
  sampledOn: string;
  value: string;
  method?: string;
  laboratory?: string;
  equipmentId?: string;
  notes?: string;
  correctsReadingId?: string;
  correctionReason?: string;
  file?: File;
  onProgress?: (fraction: number) => void;
}

export function recordEmissionReading(record: ReadingRecord) {
  const form = new FormData();
  const { file, onProgress, ...fields } = record;
  for (const [name, value] of Object.entries(fields)) {
    if (typeof value === 'string' && value !== '') form.append(name, value);
  }
  if (file) form.append('file', file, file.name);
  return apiUpload('/emission-readings', { form, parse: parseReading, onProgress });
}

export function requestEmissionReportLink(id: string) {
  return apiFetch(`/emission-readings/${id}/report/download-link`, {
    method: 'POST',
    parse: (data): FileDownloadLink => {
      if (!isRecord(data) || typeof data['url'] !== 'string') throw new TypeError('link');
      return data as unknown as FileDownloadLink;
    },
  });
}
