import { type FilePolicy, type FileView, PERMISSIONS, plainSpaces } from '@qhse/shared';
import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { identityWith, jsonResponse, renderApp } from '../../test/render-app';
import { browser } from './FilesPage';

const fr = translations.fr;
const PDF = 'application/pdf';

const POLICY: FilePolicy = {
  maxBytes: 25 * 1024 * 1024,
  allowedTypes: [PDF, 'image/png'],
  scanEnabled: false,
};

const STORED: FileView = {
  id: '0193a000-0000-7000-8000-0000000000f1',
  originalName: 'Rapport mensuel.pdf',
  mediaType: PDF,
  sizeBytes: 1536,
  sha256: 'a'.repeat(64),
  scanStatus: 'NOT_SCANNED',
  uploadedBy: { id: '0193a000-0000-7000-8000-0000000000a1', email: 'agent@demo.example.test' },
  createdAt: '2026-11-23T09:30:00.000Z',
};

/** Stand-in for XMLHttpRequest: each instance is one upload attempt the test drives. */
class FakeXhr {
  static attempts: FakeXhr[] = [];
  method = '';
  url = '';
  headers: Record<string, string> = {};
  form: FormData | undefined;
  status = 0;
  responseText = '';
  aborted = false;
  upload: { onprogress: ((event: ProgressEvent) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;

  constructor() {
    FakeXhr.attempts.push(this);
  }
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  send(body: FormData) {
    this.form = body;
  }
  abort() {
    this.aborted = true;
    this.onabort?.();
  }
  progress(loaded: number, total: number) {
    this.upload.onprogress?.({ lengthComputable: true, loaded, total } as ProgressEvent);
  }
  respond(status: number, body: unknown) {
    this.status = status;
    this.responseText = JSON.stringify(body);
    this.onload?.();
  }
  fail() {
    this.onerror?.();
  }
}

function stubFetch(list: FileView[]) {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input));
      const call = `${init.method ?? 'GET'} ${url.pathname.replace('/api/v1', '')}`;
      calls.push(call);
      if (call === 'GET /files/policy') return jsonResponse(POLICY);
      if (call === 'GET /files') {
        return jsonResponse({ items: list, page: 1, pageSize: 25, total: list.length });
      }
      if (call === `POST /files/${STORED.id}/download-link`) {
        return jsonResponse({
          url: 'http://localhost:3000/api/v1/files/content/abc.def',
          expiresAt: '2026-11-23T09:35:00.000Z',
        });
      }
      throw new Error(`Unexpected API call: ${call}`);
    }),
  );
  return calls;
}

const pdf = (name = 'Rapport mensuel.pdf', size = 1536) =>
  new File([new Uint8Array(size)], name, { type: PDF });

const UPLOADER = identityWith([PERMISSIONS.FILE_READ, PERMISSIONS.FILE_UPLOAD]);

async function chooseAndSend(user: ReturnType<typeof renderApp>['user'], file = pdf()) {
  await user.upload(await screen.findByLabelText(fr.files.upload.choose), file);
  await user.click(screen.getByRole('button', { name: fr.files.upload.send }));
}

beforeEach(() => {
  FakeXhr.attempts = [];
  vi.stubGlobal('XMLHttpRequest', FakeXhr);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('files page', () => {
  it('lists the files with their size, type and date, and the navigation shows it', async () => {
    stubFetch([STORED]);
    renderApp('/files', { status: 'authenticated', identity: UPLOADER });

    expect(await screen.findByText(STORED.originalName)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: fr.nav.files })).toBeInTheDocument();
    const row = screen.getByText(STORED.originalName).closest('tr') as HTMLElement;
    expect(plainSpaces(row.textContent ?? '')).toContain('1,5 ko');
    expect(row).toHaveTextContent('PDF');
    expect(row).toHaveTextContent(fr.files.notScanned);
    expect(row).toHaveTextContent(STORED.uploadedBy.email);
    expect(screen.getByText(/Types acceptés : PDF, Image PNG/)).toBeInTheDocument();
    expect(screen.getByText(/Aucun antivirus/)).toBeInTheDocument();
  });

  it('does not offer the upload without the upload permission', async () => {
    const calls = stubFetch([STORED]);
    renderApp('/files', {
      status: 'authenticated',
      identity: identityWith([PERMISSIONS.FILE_READ]),
    });
    expect(await screen.findByText(STORED.originalName)).toBeInTheDocument();
    expect(screen.queryByLabelText(fr.files.upload.choose)).not.toBeInTheDocument();
    expect(calls).not.toContain('GET /files/policy');
  });

  it('downloads through a link asked for at the moment of the click', async () => {
    const calls = stubFetch([STORED]);
    const open = vi.spyOn(browser, 'open').mockImplementation(() => undefined);
    const { user } = renderApp('/files', { status: 'authenticated', identity: UPLOADER });

    await user.click(
      await screen.findByRole('button', {
        name: fr.files.downloadFile.replace('{{name}}', STORED.originalName),
      }),
    );
    await waitFor(() =>
      expect(open).toHaveBeenCalledWith('http://localhost:3000/api/v1/files/content/abc.def'),
    );
    expect(calls).toContain(`POST /files/${STORED.id}/download-link`);
  });
});

describe('upload', () => {
  it('shows the progress, then confirms and refreshes the list', async () => {
    const calls = stubFetch([]);
    const { user } = renderApp('/files', { status: 'authenticated', identity: UPLOADER });
    await chooseAndSend(user);

    const attempt = FakeXhr.attempts[0] as FakeXhr;
    expect(attempt.method).toBe('POST');
    expect(attempt.url).toMatch(/\/api\/v1\/files$/);
    expect(attempt.headers['Authorization']).toBe('Bearer test-access-token');
    expect(attempt.form?.get('id')).toMatch(/^[0-9a-f-]{36}$/);
    expect((attempt.form?.get('file') as File).name).toBe('Rapport mensuel.pdf');

    act(() => attempt.progress(512, 1024));
    expect(await screen.findByText(/Envoi en cours… 50/)).toBeInTheDocument();
    expect(
      screen.getByRole('progressbar', { name: fr.files.upload.progressLabel }),
    ).toHaveAttribute('aria-valuenow', '50');

    const listCalls = calls.filter((call) => call === 'GET /files').length;
    act(() => attempt.respond(201, STORED));
    expect(await screen.findByText(/a été déposé/)).toBeInTheDocument();
    await waitFor(() =>
      expect(calls.filter((call) => call === 'GET /files').length).toBeGreaterThan(listCalls),
    );
  });

  it('resumes after a dropped connection with the same identifier', async () => {
    stubFetch([]);
    const { user } = renderApp('/files', { status: 'authenticated', identity: UPLOADER });
    await chooseAndSend(user);

    const first = FakeXhr.attempts[0] as FakeXhr;
    act(() => first.fail());
    expect(
      await screen.findByText(/L'envoi de « Rapport mensuel.pdf » a échoué/),
    ).toBeInTheDocument();
    expect(screen.getByText(fr.files.upload.retryHint)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: fr.files.upload.retry }));
    const second = FakeXhr.attempts[1] as FakeXhr;
    expect(second.form?.get('id')).toBe(first.form?.get('id'));
    act(() => second.respond(201, STORED));
    expect(await screen.findByText(/a été déposé/)).toBeInTheDocument();
  });

  it('can be cancelled, then resumed', async () => {
    stubFetch([]);
    const { user } = renderApp('/files', { status: 'authenticated', identity: UPLOADER });
    await chooseAndSend(user);

    await user.click(screen.getByRole('button', { name: fr.files.upload.cancel }));
    expect((FakeXhr.attempts[0] as FakeXhr).aborted).toBe(true);
    expect(await screen.findByText(fr.files.upload.cancelled)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: fr.files.upload.retry })).toBeEnabled();
  });

  it('explains a type refused by the server, from the code of the error', async () => {
    stubFetch([]);
    const { user } = renderApp('/files', { status: 'authenticated', identity: UPLOADER });
    await chooseAndSend(user, pdf('facture.pdf'));

    act(() =>
      (FakeXhr.attempts[0] as FakeXhr).respond(415, {
        code: 'BAD_REQUEST',
        message: 'developer text',
        details: { reason: 'file_type_not_allowed' },
      }),
    );
    expect(await screen.findByText(/Le contrôle porte sur le contenu/)).toBeInTheDocument();
    expect(screen.queryByText('developer text')).not.toBeInTheDocument();
    expect(screen.queryByText(fr.files.upload.retryHint)).not.toBeInTheDocument();
  });

  it('refuses a file over the size limit before sending anything', async () => {
    stubFetch([]);
    const { user } = renderApp('/files', { status: 'authenticated', identity: UPLOADER });
    const big = pdf('énorme.pdf', 1);
    Object.defineProperty(big, 'size', { value: POLICY.maxBytes + 1 });
    await user.upload(await screen.findByLabelText(fr.files.upload.choose), big);

    expect(screen.getByText(fr.files.errors.file_too_large)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: fr.files.upload.send })).toBeDisabled();
    expect(FakeXhr.attempts).toHaveLength(0);
  });

  it('says so when the storage is unavailable', async () => {
    stubFetch([]);
    const { user } = renderApp('/files', { status: 'authenticated', identity: UPLOADER });
    await chooseAndSend(user);
    act(() =>
      (FakeXhr.attempts[0] as FakeXhr).respond(503, {
        code: 'SERVICE_UNAVAILABLE',
        message: 'Service temporarily unavailable',
      }),
    );
    expect(await screen.findByText(fr.files.errors.storage, { exact: false })).toBeInTheDocument();
  });
});
