import type {
  ArchiveFilter,
  EquipmentCalibrationDueFilter,
  EquipmentCalibrationDueItem,
  EquipmentCalibrationsView,
  EquipmentCheckDueFilter,
  EquipmentCheckDueItem,
  EquipmentCheckKind,
  EquipmentCheckResult,
  EquipmentChecksView,
  EquipmentCheckTypeList,
  EquipmentCheckTypeView,
  FileDownloadLink,
  EquipmentAction,
  EquipmentCategoryList,
  EquipmentCategoryView,
  EquipmentCriticality,
  EquipmentFormOptions,
  EquipmentHistoryEntry,
  EquipmentLabelTarget,
  EquipmentStatus,
  EquipmentSummary,
  EquipmentView,
  LocalizedLabels,
  Paginated,
} from '@qhse/shared';
import { apiFetch, apiUpload } from '../../lib/api';

export const EQUIPMENT_PAGE_SIZE = 25;

export interface EquipmentListParams {
  page: number;
  search: string;
  status: EquipmentStatus | '';
  criticality: EquipmentCriticality | '';
  categoryId: string;
  /** Empty: every site of the caller's scope. */
  siteId: string;
}

export const equipmentKeys = {
  categories: (status: ArchiveFilter) => ['equipment-categories', status] as const,
  allCategories: ['equipment-categories'] as const,
  all: ['equipment'] as const,
  list: (params: EquipmentListParams) => ['equipment', 'list', params] as const,
  detail: (id: string) => ['equipment', 'detail', id] as const,
  history: (id: string) => ['equipment', 'history', id] as const,
  options: ['equipment', 'options'] as const,
  checkTypes: (status: ArchiveFilter) => ['equipment-check-types', status] as const,
  allCheckTypes: ['equipment-check-types'] as const,
  checks: (id: string) => ['equipment', 'checks', id] as const,
  allDue: ['equipment', 'due'] as const,
  due: (params: EquipmentDueParams) => ['equipment', 'due', params] as const,
  calibrations: (id: string) => ['equipment', 'calibrations', id] as const,
  calibrationsDue: (params: CalibrationDueParams) =>
    ['equipment', 'calibrations-due', params] as const,
  label: (label: string) => ['equipment', 'label', label] as const,
};

export interface CalibrationDueParams {
  page: number;
  state: EquipmentCalibrationDueFilter;
  /** Empty: every site of the caller's scope. */
  siteId: string;
}

export interface EquipmentDueParams {
  page: number;
  state: EquipmentCheckDueFilter;
  mandatoryOnly: boolean;
  /** Empty: every site of the caller's scope. */
  siteId: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseCategory(data: unknown): EquipmentCategoryView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || typeof data['code'] !== 'string') {
    throw new TypeError('equipment category');
  }
  return data as unknown as EquipmentCategoryView;
}

function parseEquipment(data: unknown): EquipmentView {
  if (
    !isRecord(data) ||
    typeof data['id'] !== 'string' ||
    !Array.isArray(data['availableActions'])
  ) {
    throw new TypeError('equipment');
  }
  return data as unknown as EquipmentView;
}

// ------------------------------------------------------------------ categories

export function listEquipmentCategories(status: ArchiveFilter, signal?: AbortSignal) {
  return apiFetch(`/equipment-categories?status=${status}`, {
    signal,
    parse: (data): EquipmentCategoryList => {
      if (!isRecord(data) || !Array.isArray(data['items'])) {
        throw new TypeError('equipment categories');
      }
      return data as unknown as EquipmentCategoryList;
    },
  });
}

export function createEquipmentCategory(
  body: { id: string; code: string; labels: LocalizedLabels; measuringInstrument: boolean },
  idempotencyKey: string,
) {
  return apiFetch('/equipment-categories', {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseCategory,
  });
}

export function updateEquipmentCategory(
  id: string,
  body: { version: number; labels: LocalizedLabels },
  idempotencyKey: string,
) {
  return apiFetch(`/equipment-categories/${id}`, {
    method: 'PATCH',
    body,
    idempotencyKey,
    parse: parseCategory,
  });
}

export function setEquipmentCategoryArchived(
  id: string,
  archived: boolean,
  idempotencyKey: string,
) {
  return apiFetch(`/equipment-categories/${id}/${archived ? 'archive' : 'restore'}`, {
    method: 'POST',
    idempotencyKey,
    parse: parseCategory,
  });
}

// ------------------------------------------------------------------- equipment

export function listEquipment(params: EquipmentListParams, signal?: AbortSignal) {
  const search = new URLSearchParams({
    page: String(params.page),
    pageSize: String(EQUIPMENT_PAGE_SIZE),
  });
  if (params.search) search.set('search', params.search);
  if (params.status) search.set('status', params.status);
  if (params.criticality) search.set('criticality', params.criticality);
  if (params.categoryId) search.set('categoryId', params.categoryId);
  if (params.siteId) search.set('siteId', params.siteId);
  return apiFetch(`/equipment?${search.toString()}`, {
    signal,
    parse: (data): Paginated<EquipmentSummary> => {
      if (!isRecord(data) || !Array.isArray(data['items']) || typeof data['total'] !== 'number') {
        throw new TypeError('paginated response');
      }
      return data as unknown as Paginated<EquipmentSummary>;
    },
  });
}

/** Sites where the caller registers equipment, and the active categories. */
export function getEquipmentOptions(signal?: AbortSignal) {
  return apiFetch('/equipment/options', {
    signal,
    parse: (data): EquipmentFormOptions => {
      if (!isRecord(data) || !Array.isArray(data['sites']) || !Array.isArray(data['categories'])) {
        throw new TypeError('equipment options');
      }
      return data as unknown as EquipmentFormOptions;
    },
  });
}

export function getEquipment(id: string, signal?: AbortSignal) {
  return apiFetch(`/equipment/${id}`, { signal, parse: parseEquipment });
}

export function getEquipmentHistory(id: string, signal?: AbortSignal) {
  return apiFetch(`/equipment/${id}/history`, {
    signal,
    parse: (data): EquipmentHistoryEntry[] => {
      if (!Array.isArray(data)) throw new TypeError('equipment history');
      return data as EquipmentHistoryEntry[];
    },
  });
}

// ------------------------------------------------------------------ labels

/** The equipment a scanned label leads to (404 when unknown, replaced or out of reach). */
export function resolveEquipmentLabel(label: string, signal?: AbortSignal) {
  return apiFetch(`/equipment-labels/${encodeURIComponent(label)}`, {
    signal,
    parse: (data): EquipmentLabelTarget => {
      if (!isRecord(data) || typeof data['equipmentId'] !== 'string') {
        throw new TypeError('equipment label');
      }
      return { equipmentId: data['equipmentId'] };
    },
  });
}

export function regenerateEquipmentLabel(
  id: string,
  body: { version: number; reason: string },
  idempotencyKey: string,
) {
  return apiFetch(`/equipment/${id}/label`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseEquipment,
  });
}

export interface EquipmentFields {
  siteId: string;
  categoryId: string;
  name: string;
  criticality: EquipmentCriticality;
  manufacturer: string | null;
  model: string | null;
  serialNumber: string | null;
  location: string | null;
}

export function registerEquipment(body: EquipmentFields & { id: string }, idempotencyKey: string) {
  return apiFetch('/equipment', { method: 'POST', body, idempotencyKey, parse: parseEquipment });
}

export function updateEquipment(
  id: string,
  body: Partial<EquipmentFields> & { version: number },
  idempotencyKey: string,
) {
  return apiFetch(`/equipment/${id}`, {
    method: 'PATCH',
    body,
    idempotencyKey,
    parse: parseEquipment,
  });
}

export function transitionEquipment(
  id: string,
  body: { action: EquipmentAction; version: number; reason: string },
  idempotencyKey: string,
) {
  return apiFetch(`/equipment/${id}/transitions`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseEquipment,
  });
}

// ----------------------------------------------------------- types of check

function parseCheckType(data: unknown): EquipmentCheckTypeView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || typeof data['code'] !== 'string') {
    throw new TypeError('check type');
  }
  return data as unknown as EquipmentCheckTypeView;
}

export function listEquipmentCheckTypes(status: ArchiveFilter, signal?: AbortSignal) {
  return apiFetch(`/equipment-check-types?status=${status}`, {
    signal,
    parse: (data): EquipmentCheckTypeList => {
      if (!isRecord(data) || !Array.isArray(data['items'])) throw new TypeError('check types');
      return data as unknown as EquipmentCheckTypeList;
    },
  });
}

export function createEquipmentCheckType(
  body: {
    id: string;
    code: string;
    labels: LocalizedLabels;
    kind: EquipmentCheckKind;
    intervalMonths: number;
  },
  idempotencyKey: string,
) {
  return apiFetch('/equipment-check-types', {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseCheckType,
  });
}

export function updateEquipmentCheckType(
  id: string,
  body: { version: number; labels?: LocalizedLabels; intervalMonths?: number },
  idempotencyKey: string,
) {
  return apiFetch(`/equipment-check-types/${id}`, {
    method: 'PATCH',
    body,
    idempotencyKey,
    parse: parseCheckType,
  });
}

export function setEquipmentCheckTypeArchived(
  id: string,
  archived: boolean,
  idempotencyKey: string,
) {
  return apiFetch(`/equipment-check-types/${id}/${archived ? 'archive' : 'restore'}`, {
    method: 'POST',
    idempotencyKey,
    parse: parseCheckType,
  });
}

// ------------------------------------------------------------ plans, checks

function parseChecks(data: unknown): EquipmentChecksView {
  if (!isRecord(data) || !Array.isArray(data['plans']) || !Array.isArray(data['checks'])) {
    throw new TypeError('equipment checks');
  }
  return data as unknown as EquipmentChecksView;
}

export function getEquipmentChecks(id: string, signal?: AbortSignal) {
  return apiFetch(`/equipment/${id}/checks`, { signal, parse: parseChecks });
}

export function addEquipmentCheckPlan(
  id: string,
  body: {
    id: string;
    checkTypeId: string;
    intervalMonths?: number;
    mandatory: boolean;
    firstDueOn: string;
  },
  idempotencyKey: string,
) {
  return apiFetch(`/equipment/${id}/check-plans`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseChecks,
  });
}

export function updateEquipmentCheckPlan(
  id: string,
  planId: string,
  body: { version: number; intervalMonths?: number; mandatory?: boolean; firstDueOn?: string },
  idempotencyKey: string,
) {
  return apiFetch(`/equipment/${id}/check-plans/${planId}`, {
    method: 'PATCH',
    body,
    idempotencyKey,
    parse: parseChecks,
  });
}

export function endEquipmentCheckPlan(
  id: string,
  planId: string,
  body: { version: number; reason: string },
  idempotencyKey: string,
) {
  return apiFetch(`/equipment/${id}/check-plans/${planId}/end`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseChecks,
  });
}

export interface CheckRecord {
  /** Client identifier: a retried upload records the check once. */
  id: string;
  planId: string;
  performedOn: string;
  performedBy: string;
  result: EquipmentCheckResult;
  observations?: string;
  correctsCheckId?: string;
  correctionReason?: string;
  file?: File;
  onProgress?: (fraction: number) => void;
}

export function recordEquipmentCheck(id: string, record: CheckRecord) {
  const form = new FormData();
  form.append('id', record.id);
  form.append('planId', record.planId);
  form.append('performedOn', record.performedOn);
  form.append('performedBy', record.performedBy);
  form.append('result', record.result);
  if (record.observations) form.append('observations', record.observations);
  if (record.correctsCheckId) form.append('correctsCheckId', record.correctsCheckId);
  if (record.correctionReason) form.append('correctionReason', record.correctionReason);
  if (record.file) form.append('file', record.file, record.file.name);
  return apiUpload(`/equipment/${id}/checks`, {
    form,
    parse: parseChecks,
    onProgress: record.onProgress,
  });
}

export function requestCheckReportLink(id: string, checkId: string) {
  return apiFetch(`/equipment/${id}/checks/${checkId}/report/download-link`, {
    method: 'POST',
    parse: (data): FileDownloadLink => {
      if (!isRecord(data) || typeof data['url'] !== 'string') throw new TypeError('link');
      return data as unknown as FileDownloadLink;
    },
  });
}

export function listDueChecks(params: EquipmentDueParams, signal?: AbortSignal) {
  const search = new URLSearchParams({
    page: String(params.page),
    pageSize: String(EQUIPMENT_PAGE_SIZE),
    state: params.state,
  });
  if (params.mandatoryOnly) search.set('mandatoryOnly', 'true');
  if (params.siteId) search.set('siteId', params.siteId);
  return apiFetch(`/equipment-checks/due?${search.toString()}`, {
    signal,
    parse: (data): Paginated<EquipmentCheckDueItem> => {
      if (!isRecord(data) || !Array.isArray(data['items']) || typeof data['total'] !== 'number') {
        throw new TypeError('paginated response');
      }
      return data as unknown as Paginated<EquipmentCheckDueItem>;
    },
  });
}

// ---------------------------------------------------------------- calibrations

function parseCalibrations(data: unknown): EquipmentCalibrationsView {
  if (!isRecord(data) || !Array.isArray(data['calibrations'])) {
    throw new TypeError('equipment calibrations');
  }
  return data as unknown as EquipmentCalibrationsView;
}

export function getEquipmentCalibrations(id: string, signal?: AbortSignal) {
  return apiFetch(`/equipment/${id}/calibrations`, { signal, parse: parseCalibrations });
}

export interface CalibrationRecord {
  /** Client identifier: a retried upload records the calibration once. */
  id: string;
  performedOn: string;
  performedBy: string;
  quantity: string;
  unit: string;
  rangeMin?: string;
  rangeMax?: string;
  tolerance: string;
  asFoundDeviation: string;
  asLeftDeviation?: string;
  intervalMonths: number;
  observations?: string;
  correctsCalibrationId?: string;
  correctionReason?: string;
  file?: File;
  onProgress?: (fraction: number) => void;
}

export function recordEquipmentCalibration(id: string, record: CalibrationRecord) {
  const form = new FormData();
  const { file, onProgress, intervalMonths, ...fields } = record;
  for (const [name, value] of Object.entries(fields)) {
    if (value) form.append(name, value);
  }
  form.append('intervalMonths', String(intervalMonths));
  if (file) form.append('file', file, file.name);
  return apiUpload(`/equipment/${id}/calibrations`, {
    form,
    parse: parseCalibrations,
    onProgress,
  });
}

export function requestCalibrationReportLink(id: string, calibrationId: string) {
  return apiFetch(`/equipment/${id}/calibrations/${calibrationId}/report/download-link`, {
    method: 'POST',
    parse: (data): FileDownloadLink => {
      if (!isRecord(data) || typeof data['url'] !== 'string') throw new TypeError('link');
      return data as unknown as FileDownloadLink;
    },
  });
}

export function listDueCalibrations(params: CalibrationDueParams, signal?: AbortSignal) {
  const search = new URLSearchParams({
    page: String(params.page),
    pageSize: String(EQUIPMENT_PAGE_SIZE),
    state: params.state,
  });
  if (params.siteId) search.set('siteId', params.siteId);
  return apiFetch(`/equipment-calibrations/due?${search.toString()}`, {
    signal,
    parse: (data): Paginated<EquipmentCalibrationDueItem> => {
      if (!isRecord(data) || !Array.isArray(data['items']) || typeof data['total'] !== 'number') {
        throw new TypeError('paginated response');
      }
      return data as unknown as Paginated<EquipmentCalibrationDueItem>;
    },
  });
}
