import {
  type DocumentVersionView,
  type DocumentView,
  PERMISSIONS,
  plainSpaces,
} from '@qhse/shared';
import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { identityWith, jsonResponse, renderApp, scopedIdentity } from '../../test/render-app';
import { browser } from './DocumentDetailPage';

const fr = translations.fr;
const COMPANY = '0193a000-0000-7000-8000-0000000000c1';
const SITE = '0193a000-0000-7000-8000-0000000000e1';
const AUTHOR = { id: '0193a000-0000-7000-8000-0000000000a1', email: 'qhse@demo.example.test' };

function version(number: number, isCurrent: boolean): DocumentVersionView {
  return {
    id: `0193a000-0000-7000-8000-00000000010${String(number)}`,
    versionNumber: number,
    isCurrent,
    changeNote: number === 1 ? 'Première émission' : null,
    file: {
      id: `0193a000-0000-7000-8000-00000000020${String(number)}`,
      originalName: `Consignation v${String(number)}.pdf`,
      mediaType: 'application/pdf',
      sizeBytes: 2048,
      sha256: 'b'.repeat(64),
      scanStatus: 'NOT_SCANNED',
    },
    createdBy: AUTHOR,
    // 09:30 UTC is 10:30 in Brazzaville (UTC+01:00).
    createdAt: '2026-12-01T09:30:00.000Z',
  };
}

const V1 = version(1, false);
const V2 = version(2, true);

const DOCUMENT: DocumentView = {
  id: '0193a000-0000-7000-8000-0000000000d1',
  number: 'PRO-0007',
  type: 'PROCEDURE',
  title: 'Consignation électrique',
  companyId: COMPANY,
  companyName: 'Démo Énergie',
  siteId: SITE,
  siteName: 'Terminal Djeno',
  siteTimeZone: 'Africa/Brazzaville',
  version: 3,
  currentVersion: V2,
  createdBy: AUTHOR,
  createdAt: '2026-12-01T09:00:00.000Z',
  updatedAt: '2026-12-01T09:30:00.000Z',
  archivedAt: null,
};

/** Stand-in for XMLHttpRequest: each instance is one upload attempt the test drives. */
class FakeXhr {
  static attempts: FakeXhr[] = [];
  url = '';
  form: FormData | undefined;
  status = 0;
  responseText = '';
  upload: { onprogress: ((event: ProgressEvent) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  constructor() {
    FakeXhr.attempts.push(this);
  }
  open(_method: string, url: string) {
    this.url = url;
  }
  setRequestHeader() {}
  send(body: FormData) {
    this.form = body;
  }
  abort() {
    this.onabort?.();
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

interface Call {
  call: string;
  body?: unknown;
  idempotencyKey?: string | null;
}

function stubApi(document: DocumentView = DOCUMENT) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input));
      const call = `${init.method ?? 'GET'} ${url.pathname.replace('/api/v1', '')}`;
      const headers = new Headers(init.headers);
      calls.push({
        call,
        body: init.body ? JSON.parse(String(init.body)) : undefined,
        idempotencyKey: headers.get('Idempotency-Key'),
      });
      const page = (items: unknown[]) =>
        jsonResponse({ items, page: 1, pageSize: 25, total: items.length });
      if (call === 'GET /documents') return page([document]);
      if (call === `GET /documents/${document.id}`) return jsonResponse(document);
      if (call === `GET /documents/${document.id}/versions`) return page([V2, V1]);
      if (call === `POST /documents/${document.id}/versions/${V1.id}/download-link`) {
        return jsonResponse({
          url: 'http://localhost:3000/api/v1/files/content/v1.sig',
          expiresAt: '2026-12-01T09:35:00.000Z',
        });
      }
      if (call === 'GET /companies') {
        return page([{ id: COMPANY, name: 'Démo Énergie', code: 'DEMO' }]);
      }
      if (call === 'GET /sites') {
        return page([
          { id: SITE, name: 'Terminal Djeno', companyId: COMPANY, companyName: 'Démo Énergie' },
        ]);
      }
      if (call === 'POST /documents') {
        return jsonResponse(
          { ...document, ...(init.body ? JSON.parse(String(init.body)) : {}) },
          201,
        );
      }
      throw new Error(`Unexpected API call: ${call}`);
    }),
  );
  return calls;
}

const MANAGER = identityWith([
  PERMISSIONS.DOCUMENT_READ,
  PERMISSIONS.DOCUMENT_MANAGE,
  PERMISSIONS.ORGANIZATION_READ,
]);

beforeEach(() => {
  FakeXhr.attempts = [];
  vi.stubGlobal('XMLHttpRequest', FakeXhr);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('documents list', () => {
  it('shows number, title, type, location and current version; the menu leads to it', async () => {
    stubApi();
    renderApp('/documents', { status: 'authenticated', identity: MANAGER });

    const link = await screen.findByRole('link', { name: DOCUMENT.title });
    const row = link.closest('tr') as HTMLElement;
    expect(row).toHaveTextContent('PRO-0007');
    expect(row).toHaveTextContent(fr.documents.types.PROCEDURE);
    expect(row).toHaveTextContent('Démo Énergie — Terminal Djeno');
    expect(row).toHaveTextContent('Version 2');
    expect(screen.getByRole('link', { name: fr.nav.documents })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: fr.documents.create })).toBeInTheDocument();
  });

  it('is offered to a user who reads documents on one site only, without creation', async () => {
    stubApi();
    renderApp('/documents', {
      status: 'authenticated',
      identity: scopedIdentity([PERMISSIONS.DOCUMENT_READ]),
    });
    expect(await screen.findByRole('link', { name: DOCUMENT.title })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: fr.nav.documents })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: fr.documents.create })).not.toBeInTheDocument();
  });

  it('is refused without the permission', async () => {
    stubApi();
    renderApp('/documents', {
      status: 'authenticated',
      identity: identityWith([PERMISSIONS.FILE_READ]),
    });
    expect(await screen.findByText(fr.access.forbiddenBody)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: fr.nav.documents })).not.toBeInTheDocument();
  });
});

describe('document creation', () => {
  it('validates before sending, then sends a client id and an idempotency key', async () => {
    const calls = stubApi();
    const { user, router } = renderApp('/documents/new', {
      status: 'authenticated',
      identity: MANAGER,
    });

    await user.click(await screen.findByRole('button', { name: fr.documents.save }));
    expect(await screen.findByText(fr.documents.fieldErrors.type)).toBeInTheDocument();
    expect(screen.getByText(fr.documents.fieldErrors.place)).toBeInTheDocument();
    expect(calls.some((entry) => entry.call === 'POST /documents')).toBe(false);

    await user.selectOptions(
      screen.getByLabelText(fr.documents.fields.type),
      fr.documents.types.FORM,
    );
    await user.selectOptions(
      screen.getByLabelText(fr.documents.fields.place),
      'Démo Énergie — Terminal Djeno',
    );
    await user.type(screen.getByLabelText(fr.documents.fields.title), '  Permis de feu ');
    await user.click(screen.getByRole('button', { name: fr.documents.save }));

    await waitFor(() => expect(calls.some((entry) => entry.call === 'POST /documents')).toBe(true));
    const post = calls.find((entry) => entry.call === 'POST /documents');
    expect(post?.body).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      type: 'FORM',
      title: 'Permis de feu',
      companyId: COMPANY,
      siteId: SITE,
    });
    expect(post?.idempotencyKey).toBeTruthy();
    // The created document is opened under the identifier chosen by the client.
    const { id } = post?.body as { id: string };
    await waitFor(() => expect(router.state.location.pathname).toBe(`/documents/${id}`));
    expect(JSON.stringify(post?.body)).not.toContain('number');
  });

  it('offers a whole company as a location', async () => {
    stubApi();
    renderApp('/documents/new', { status: 'authenticated', identity: MANAGER });
    expect(
      await screen.findByRole('option', { name: 'Démo Énergie — toute l’entreprise' }),
    ).toBeInTheDocument();
  });
});

describe('document page', () => {
  it('shows the versions, dates in the site zone, and downloads an older version', async () => {
    const calls = stubApi();
    const open = vi.spyOn(browser, 'open').mockImplementation(() => undefined);
    const { user } = renderApp(`/documents/${DOCUMENT.id}`, {
      status: 'authenticated',
      identity: MANAGER,
    });

    expect(
      await screen.findByRole('heading', { name: 'PRO-0007 · Consignation électrique' }),
    ).toBeInTheDocument();
    expect(await screen.findByText('Consignation v1.pdf')).toBeInTheDocument();
    const rows = screen.getAllByRole('row');
    expect(rows[1]).toHaveTextContent('Version 2');
    expect(rows[1]).toHaveTextContent(fr.documents.versions.current);
    expect(rows[2]).toHaveTextContent('Première émission');
    expect(plainSpaces(rows[2]?.textContent ?? '')).toContain('10:30');
    expect(screen.getByText(/fuseau du site : Africa\/Brazzaville/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Télécharger la version 1' }));
    await waitFor(() =>
      expect(open).toHaveBeenCalledWith('http://localhost:3000/api/v1/files/content/v1.sig'),
    );
    expect(calls.map((entry) => entry.call)).toContain(
      `POST /documents/${DOCUMENT.id}/versions/${V1.id}/download-link`,
    );
  });

  it('publishes a version with the document version read, and resumes with the same id', async () => {
    stubApi();
    const { user } = renderApp(`/documents/${DOCUMENT.id}`, {
      status: 'authenticated',
      identity: MANAGER,
    });
    await user.upload(
      await screen.findByLabelText(fr.documents.upload.choose),
      new File([new Uint8Array(64)], 'Consignation v3.pdf', { type: 'application/pdf' }),
    );
    await user.type(screen.getByLabelText(fr.documents.upload.changeNote), 'Ajout du cadenas');
    await user.click(screen.getByRole('button', { name: fr.documents.upload.send }));

    const first = FakeXhr.attempts[0] as FakeXhr;
    expect(first.url).toMatch(new RegExp(`/api/v1/documents/${DOCUMENT.id}/versions$`));
    expect(first.form?.get('version')).toBe('3');
    expect(first.form?.get('changeNote')).toBe('Ajout du cadenas');
    act(() => first.fail());
    expect(await screen.findByText(fr.documents.upload.retryHint)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: fr.documents.upload.retry }));
    const second = FakeXhr.attempts[1] as FakeXhr;
    expect(second.form?.get('id')).toBe(first.form?.get('id'));
    act(() => second.respond(201, version(3, true)));
    expect(await screen.findByText('Version 3 publiée.')).toBeInTheDocument();
  });

  it('offers to reload when someone else published a version first', async () => {
    stubApi();
    const { user } = renderApp(`/documents/${DOCUMENT.id}`, {
      status: 'authenticated',
      identity: MANAGER,
    });
    await user.upload(
      await screen.findByLabelText(fr.documents.upload.choose),
      new File([new Uint8Array(64)], 'v3.pdf', { type: 'application/pdf' }),
    );
    await user.click(screen.getByRole('button', { name: fr.documents.upload.send }));
    act(() =>
      (FakeXhr.attempts[0] as FakeXhr).respond(409, {
        code: 'CONFLICT',
        message: 'developer text',
        details: { reason: 'stale_version' },
      }),
    );
    expect(await screen.findByText(fr.documents.errors.stale_version)).toBeInTheDocument();
    expect(screen.queryByText('developer text')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: fr.documents.upload.reload })).toBeInTheDocument();
  });

  it('is read-only for a reader, and for an archived document', async () => {
    stubApi({ ...DOCUMENT, archivedAt: '2026-12-02T08:00:00.000Z' });
    renderApp(`/documents/${DOCUMENT.id}`, { status: 'authenticated', identity: MANAGER });
    expect(await screen.findByText(fr.documents.detail.archivedNotice)).toBeInTheDocument();
    expect(screen.queryByLabelText(fr.documents.upload.choose)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: fr.documents.restore })).toBeInTheDocument();
  });

  it('hides publishing and archiving from a user who only reads', async () => {
    stubApi();
    renderApp(`/documents/${DOCUMENT.id}`, {
      status: 'authenticated',
      identity: identityWith([PERMISSIONS.DOCUMENT_READ]),
    });
    expect(await screen.findByText('Consignation v1.pdf')).toBeInTheDocument();
    expect(screen.queryByLabelText(fr.documents.upload.choose)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: fr.documents.archive })).not.toBeInTheDocument();
  });
});
