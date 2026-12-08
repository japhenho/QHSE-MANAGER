import type {
  Paginated,
  TaskAnalysisAction,
  TaskAnalysisContent,
  TaskAnalysisHistoryEntry,
  TaskAnalysisOptions,
  TaskAnalysisStatus,
  TaskAnalysisSummary,
  TaskAnalysisView,
} from '@qhse/shared';
import { apiFetch } from '../../lib/api';

export const TASK_ANALYSIS_PAGE_SIZE = 25;

export interface TaskAnalysisListParams {
  page: number;
  status: TaskAnalysisStatus | '';
  /** Empty: every site of the caller's scope. */
  siteId: string;
}

export const taskAnalysisKeys = {
  all: ['task-analyses'] as const,
  list: (params: TaskAnalysisListParams) => ['task-analyses', 'list', params] as const,
  detail: (id: string) => ['task-analyses', 'detail', id] as const,
  history: (id: string) => ['task-analyses', 'history', id] as const,
  options: ['task-analyses', 'options'] as const,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseAnalysis(data: unknown): TaskAnalysisView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || !isRecord(data['content'])) {
    throw new TypeError('task analysis');
  }
  return data as unknown as TaskAnalysisView;
}

export function listTaskAnalyses(params: TaskAnalysisListParams, signal?: AbortSignal) {
  const search = new URLSearchParams({
    page: String(params.page),
    pageSize: String(TASK_ANALYSIS_PAGE_SIZE),
  });
  if (params.status) search.set('status', params.status);
  if (params.siteId) search.set('siteId', params.siteId);
  return apiFetch(`/task-analyses?${search.toString()}`, {
    signal,
    parse: (data): Paginated<TaskAnalysisSummary> => {
      if (!isRecord(data) || !Array.isArray(data['items']) || typeof data['total'] !== 'number') {
        throw new TypeError('paginated response');
      }
      return data as unknown as Paginated<TaskAnalysisSummary>;
    },
  });
}

export function getTaskAnalysisOptions(signal?: AbortSignal) {
  return apiFetch('/task-analyses/options', {
    signal,
    parse: (data): TaskAnalysisOptions => {
      if (!isRecord(data) || !Array.isArray(data['sites']) || !Array.isArray(data['copySources'])) {
        throw new TypeError('task analysis options');
      }
      return data as unknown as TaskAnalysisOptions;
    },
  });
}

export function getTaskAnalysis(id: string, signal?: AbortSignal) {
  return apiFetch(`/task-analyses/${id}`, { signal, parse: parseAnalysis });
}

export function getTaskAnalysisHistory(id: string, signal?: AbortSignal) {
  return apiFetch(`/task-analyses/${id}/history`, {
    signal,
    parse: (data): TaskAnalysisHistoryEntry[] => {
      if (!Array.isArray(data)) throw new TypeError('history');
      return data as TaskAnalysisHistoryEntry[];
    },
  });
}

export interface CreateTaskAnalysisBody {
  id: string;
  siteId: string;
  title: string;
  team: string;
  copyOf?: string;
}

export function createTaskAnalysis(body: CreateTaskAnalysisBody, idempotencyKey: string) {
  return apiFetch('/task-analyses', {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseAnalysis,
  });
}

export function updateTaskAnalysis(
  id: string,
  body: { version: number; title?: string; team?: string; content?: TaskAnalysisContent },
  idempotencyKey: string,
) {
  return apiFetch(`/task-analyses/${id}`, {
    method: 'PATCH',
    body,
    idempotencyKey,
    parse: parseAnalysis,
  });
}

export function transitionTaskAnalysis(
  id: string,
  body: { action: TaskAnalysisAction; version: number; reason?: string },
  idempotencyKey: string,
) {
  return apiFetch(`/task-analyses/${id}/transitions`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseAnalysis,
  });
}
