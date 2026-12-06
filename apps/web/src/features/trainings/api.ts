import type {
  ArchiveFilter,
  LocalizedLabels,
  Paginated,
  TrainingAttendance,
  TrainingCourseList,
  TrainingCourseView,
  TrainingResult,
  TrainingSessionAction,
  TrainingSessionOptions,
  TrainingSessionStatus,
  TrainingSessionSummary,
  TrainingSessionView,
} from '@qhse/shared';
import { apiDownload, apiFetch } from '../../lib/api';

export const TRAINING_PAGE_SIZE = 25;

export interface TrainingSessionListParams {
  page: number;
  status: TrainingSessionStatus | '';
  /** Empty: every site of the caller's scope. */
  siteId: string;
}

export const trainingKeys = {
  courses: (status: ArchiveFilter) => ['training-courses', status] as const,
  allCourses: ['training-courses'] as const,
  all: ['training-sessions'] as const,
  list: (params: TrainingSessionListParams) => ['training-sessions', 'list', params] as const,
  detail: (id: string) => ['training-sessions', 'detail', id] as const,
  options: ['training-sessions', 'options'] as const,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseCourse(data: unknown): TrainingCourseView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || typeof data['code'] !== 'string') {
    throw new TypeError('training course');
  }
  return data as unknown as TrainingCourseView;
}

function parseSession(data: unknown): TrainingSessionView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || !Array.isArray(data['participants'])) {
    throw new TypeError('training session');
  }
  return data as unknown as TrainingSessionView;
}

// ------------------------------------------------------------------- courses

export function listTrainingCourses(status: ArchiveFilter, signal?: AbortSignal) {
  return apiFetch(`/training-courses?status=${status}`, {
    signal,
    parse: (data): TrainingCourseList => {
      if (!isRecord(data) || !Array.isArray(data['items'])) throw new TypeError('courses');
      return data as unknown as TrainingCourseList;
    },
  });
}

export interface TrainingCourseFields {
  labels: LocalizedLabels;
  qualificationTypeId: string | null;
  validityMonths: number | null;
}

export function createTrainingCourse(
  body: TrainingCourseFields & { id: string; code: string },
  idempotencyKey: string,
) {
  return apiFetch('/training-courses', {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseCourse,
  });
}

export function updateTrainingCourse(
  id: string,
  body: Partial<TrainingCourseFields> & { version: number },
  idempotencyKey: string,
) {
  return apiFetch(`/training-courses/${id}`, {
    method: 'PATCH',
    body,
    idempotencyKey,
    parse: parseCourse,
  });
}

export function setTrainingCourseArchived(id: string, archived: boolean, idempotencyKey: string) {
  return apiFetch(`/training-courses/${id}/${archived ? 'archive' : 'restore'}`, {
    method: 'POST',
    idempotencyKey,
    parse: parseCourse,
  });
}

// ------------------------------------------------------------------ sessions

export function listTrainingSessions(params: TrainingSessionListParams, signal?: AbortSignal) {
  const search = new URLSearchParams({
    page: String(params.page),
    pageSize: String(TRAINING_PAGE_SIZE),
  });
  if (params.status) search.set('status', params.status);
  if (params.siteId) search.set('siteId', params.siteId);
  return apiFetch(`/training-sessions?${search.toString()}`, {
    signal,
    parse: (data): Paginated<TrainingSessionSummary> => {
      if (!isRecord(data) || !Array.isArray(data['items']) || typeof data['total'] !== 'number') {
        throw new TypeError('paginated response');
      }
      return data as unknown as Paginated<TrainingSessionSummary>;
    },
  });
}

export function getTrainingSessionOptions(signal?: AbortSignal) {
  return apiFetch('/training-sessions/options', {
    signal,
    parse: (data): TrainingSessionOptions => {
      if (!isRecord(data) || !Array.isArray(data['sites']) || !Array.isArray(data['courses'])) {
        throw new TypeError('training options');
      }
      return data as unknown as TrainingSessionOptions;
    },
  });
}

export function getTrainingSession(id: string, signal?: AbortSignal) {
  return apiFetch(`/training-sessions/${id}`, { signal, parse: parseSession });
}

export interface PlanTrainingSessionBody {
  id: string;
  courseId: string;
  siteId: string;
  startsOn: string;
  endsOn: string;
  trainer: string;
}

export function planTrainingSession(body: PlanTrainingSessionBody, idempotencyKey: string) {
  return apiFetch('/training-sessions', {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseSession,
  });
}

export function updateTrainingSession(
  id: string,
  body: { version: number; startsOn?: string; endsOn?: string; trainer?: string },
  idempotencyKey: string,
) {
  return apiFetch(`/training-sessions/${id}`, {
    method: 'PATCH',
    body,
    idempotencyKey,
    parse: parseSession,
  });
}

export function transitionTrainingSession(
  id: string,
  body: { action: TrainingSessionAction; version: number; reason?: string },
  idempotencyKey: string,
) {
  return apiFetch(`/training-sessions/${id}/transitions`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseSession,
  });
}

export function addTrainingParticipant(
  id: string,
  body: { id: string; personId: string },
  idempotencyKey: string,
) {
  return apiFetch(`/training-sessions/${id}/participants`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseSession,
  });
}

export function recordTrainingParticipant(
  id: string,
  participantId: string,
  body: {
    version: number;
    attendance: TrainingAttendance | null;
    result: TrainingResult | null;
  },
  idempotencyKey: string,
) {
  return apiFetch(`/training-sessions/${id}/participants/${participantId}`, {
    method: 'PATCH',
    body,
    idempotencyKey,
    parse: parseSession,
  });
}

export function removeTrainingParticipant(
  id: string,
  participantId: string,
  body: { version: number },
  idempotencyKey: string,
) {
  return apiFetch(`/training-sessions/${id}/participants/${participantId}/remove`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseSession,
  });
}

/** The attestation of a participant, in the interface language (audited by the server). */
export function downloadTrainingAttestation(id: string, participantId: string, locale: string) {
  const query = new URLSearchParams({ locale });
  return apiDownload(
    `/training-sessions/${id}/participants/${participantId}/attestation?${query.toString()}`,
    { timeoutMs: 60_000 },
  );
}
