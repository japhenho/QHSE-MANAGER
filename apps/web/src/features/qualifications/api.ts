import type {
  ArchiveFilter,
  FileDownloadLink,
  FitnessStatus,
  LocalizedLabels,
  PersonFitness,
  PersonQualifications,
  QualificationAction,
  QualificationTypeList,
  QualificationTypeView,
  QualificationView,
} from '@qhse/shared';
import { apiFetch, apiUpload } from '../../lib/api';

export const qualificationKeys = {
  types: (status: ArchiveFilter) => ['qualification-types', status] as const,
  allTypes: ['qualification-types'] as const,
  person: (personId: string) => ['qualifications', personId] as const,
  fitness: (personId: string) => ['fitness', personId] as const,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseType(data: unknown): QualificationTypeView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || typeof data['code'] !== 'string') {
    throw new TypeError('qualification type');
  }
  return data as unknown as QualificationTypeView;
}

function parseQualification(data: unknown): QualificationView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || !isRecord(data['type'])) {
    throw new TypeError('qualification');
  }
  return data as unknown as QualificationView;
}

function parseFitness(data: unknown): PersonFitness {
  if (!isRecord(data) || !Array.isArray(data['history']) || !isRecord(data['person'])) {
    throw new TypeError('fitness');
  }
  return data as unknown as PersonFitness;
}

// ------------------------------------------------------------------- types

export function listQualificationTypes(status: ArchiveFilter, signal?: AbortSignal) {
  return apiFetch(`/qualification-types?status=${status}`, {
    signal,
    parse: (data): QualificationTypeList => {
      if (!isRecord(data) || !Array.isArray(data['items'])) throw new TypeError('types');
      return data as unknown as QualificationTypeList;
    },
  });
}

export interface QualificationTypeFields {
  labels: LocalizedLabels;
  defaultValidityMonths: number | null;
}

export function createQualificationType(
  body: QualificationTypeFields & { id: string; code: string },
  idempotencyKey: string,
) {
  return apiFetch('/qualification-types', {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseType,
  });
}

export function updateQualificationType(
  id: string,
  body: Partial<QualificationTypeFields> & { version: number },
  idempotencyKey: string,
) {
  return apiFetch(`/qualification-types/${id}`, {
    method: 'PATCH',
    body,
    idempotencyKey,
    parse: parseType,
  });
}

export function setQualificationTypeArchived(id: string, archived: boolean, key: string) {
  return apiFetch(`/qualification-types/${id}/${archived ? 'archive' : 'restore'}`, {
    method: 'POST',
    idempotencyKey: key,
    parse: parseType,
  });
}

// ---------------------------------------------------------- qualifications

export function getPersonQualifications(personId: string, signal?: AbortSignal) {
  return apiFetch(`/people/${personId}/qualifications`, {
    signal,
    parse: (data): PersonQualifications => {
      if (!isRecord(data) || !Array.isArray(data['items'])) throw new TypeError('qualifications');
      return data as unknown as PersonQualifications;
    },
  });
}

export interface GrantFields {
  id: string;
  typeId: string;
  obtainedOn: string;
  expiresOn?: string;
}

export function grantQualification(personId: string, body: GrantFields, idempotencyKey: string) {
  return apiFetch(`/people/${personId}/qualifications`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseQualification,
  });
}

export function transitionQualification(
  personId: string,
  id: string,
  body: { action: QualificationAction; version: number; reason?: string },
  idempotencyKey: string,
) {
  return apiFetch(`/people/${personId}/qualifications/${id}/transitions`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseQualification,
  });
}

export interface ProofUpload {
  id: string;
  file: File;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

export function addQualificationProof(personId: string, id: string, upload: ProofUpload) {
  const form = new FormData();
  form.append('id', upload.id);
  form.append('file', upload.file, upload.file.name);
  return apiUpload(`/people/${personId}/qualifications/${id}/proofs`, {
    form,
    parse: parseQualification,
    onProgress: upload.onProgress,
    signal: upload.signal,
  });
}

export function requestProofLink(personId: string, id: string, proofId: string) {
  return apiFetch(`/people/${personId}/qualifications/${id}/proofs/${proofId}/download-link`, {
    method: 'POST',
    parse: (data): FileDownloadLink => {
      if (!isRecord(data) || typeof data['url'] !== 'string') throw new TypeError('link');
      return data as unknown as FileDownloadLink;
    },
  });
}

// ----------------------------------------------------------------- fitness

export function getPersonFitness(personId: string, signal?: AbortSignal) {
  return apiFetch(`/people/${personId}/fitness`, { signal, parse: parseFitness });
}

export interface FitnessFields {
  id: string;
  status: FitnessStatus;
  assessedOn: string;
  validUntil?: string;
}

export function recordFitness(personId: string, body: FitnessFields, idempotencyKey: string) {
  return apiFetch(`/people/${personId}/fitness`, {
    method: 'POST',
    body,
    idempotencyKey,
    parse: parseFitness,
  });
}
