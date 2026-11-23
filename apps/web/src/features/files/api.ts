import type { FileDownloadLink, FilePolicy, FileView, Paginated } from '@qhse/shared';
import { apiFetch, apiUpload } from '../../lib/api';

export const FILES_PAGE_SIZE = 25;

export const fileKeys = {
  all: ['files'] as const,
  list: (page: number) => ['files', 'list', page] as const,
  policy: ['files', 'policy'] as const,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseFile(data: unknown): FileView {
  if (!isRecord(data) || typeof data['id'] !== 'string' || typeof data['sha256'] !== 'string') {
    throw new TypeError('file');
  }
  return data as unknown as FileView;
}

export function getFilePolicy(signal?: AbortSignal): Promise<FilePolicy> {
  return apiFetch('/files/policy', {
    signal,
    parse: (data) => {
      if (!isRecord(data) || typeof data['maxBytes'] !== 'number') throw new TypeError('policy');
      return data as unknown as FilePolicy;
    },
  });
}

export function listFiles(page: number, signal?: AbortSignal): Promise<Paginated<FileView>> {
  return apiFetch(`/files?page=${page}&pageSize=${FILES_PAGE_SIZE}`, {
    signal,
    parse: (data) => {
      if (!isRecord(data) || !Array.isArray(data['items'])) throw new TypeError('files');
      return data as unknown as Paginated<FileView>;
    },
  });
}

export interface UploadRequest {
  file: File;
  /** Identifier chosen once per selected file: a retry sends the same one. */
  id: string;
  onProgress: (fraction: number) => void;
  signal: AbortSignal;
}

export function uploadFile({ file, id, onProgress, signal }: UploadRequest): Promise<FileView> {
  const form = new FormData();
  form.append('id', id);
  form.append('file', file, file.name);
  return apiUpload('/files', { form, parse: parseFile, onProgress, signal });
}

export function requestDownloadLink(id: string): Promise<FileDownloadLink> {
  return apiFetch(`/files/${id}/download-link`, {
    method: 'POST',
    parse: (data) => {
      if (!isRecord(data) || typeof data['url'] !== 'string') throw new TypeError('link');
      return data as unknown as FileDownloadLink;
    },
  });
}
