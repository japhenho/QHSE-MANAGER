import {
  type DocumentVersionView,
  type DocumentView,
  PERMISSIONS,
  plainSpaces,
} from '@qhse/shared';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { identityWith, jsonResponse, renderApp, scopedIdentity } from '../../test/render-app';
import { browser } from '../../lib/browser';
import { FakeXhr } from '../../test/fake-xhr';

const fr = translations.fr;
const COMPANY = '0193a000-0000-7000-8000-0000000000c1';
const SITE = '0193a000-0000-7000-8000-0000000000e1';
const AUTHOR = { id: '0193a000-0000-7000-8000-0000000000a1', email: 'qhse@demo.example.test' };

const REVIEWER = { id: '0193a000-0000-7000-8000-0000000000a2', email: 'verif@demo.example.test' };
const APPROVER = { id: '0193a000-0000-7000-8000-0000000000a3', email: 'appro@demo.example.test' };
const READER = { id: '0193a000-0000-7000-8000-0000000000a4', email: 'lecteur@demo.example.test' };

function version(
  number: number,
  isCurrent: boolean,
  extra: Partial<DocumentVersionView> = {},
): DocumentVersionView {
  return {
    id: `0193a000-0000-7000-8000-00000000010${String(number)}`,
    versionNumber: number,
    status: isCurrent || number === 1 ? 'PUBLISHED' : 'DRAFT',
    reviewer: null,
    approver: null,
    reviewIntervalMonths: null,
    publishedAt: isCurrent || number === 1 ? '2026-12-01T10:00:00.000Z' : null,
    reviewDueOn: null,
    availableActions: [],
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
    ...extra,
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
  workingVersion: null,
  reviewDue: false,
  isRecipient: false,
  acknowledgedAt: null,
  canManage: true,
  createdBy: AUTHOR,
  createdAt: '2026-12-01T09:00:00.000Z',
  updatedAt: '2026-12-01T09:30:00.000Z',
  archivedAt: null,
};

const recipientsView = {
  currentVersionId: V2.id,
  currentVersionNumber: 2,
  recipients: [
    {
      user: REVIEWER,
      addedAt: '2026-12-01T10:30:00.000Z',
      addedBy: AUTHOR,
      acknowledgedAt: '2026-12-01T11:30:00.000Z',
    },
  ],
  acknowledged: 1,
};

interface Call {
  call: string;
  search?: string;
  body?: unknown;
  idempotencyKey?: string | null;
}

function stubApi(document: DocumentView = DOCUMENT) {
  const calls: Call[] = [];
  let acknowledgedAt: string | null = null;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input));
      const call = `${init.method ?? 'GET'} ${url.pathname.replace('/api/v1', '')}`;
      const headers = new Headers(init.headers);
      calls.push({
        call,
        search: url.search,
        body: init.body ? JSON.parse(String(init.body)) : undefined,
        idempotencyKey: headers.get('Idempotency-Key'),
      });
      const page = (items: unknown[]) =>
        jsonResponse({ items, page: 1, pageSize: 25, total: items.length });
      if (call === 'GET /documents') return page([document]);
      if (call === `GET /documents/${document.id}`) {
        return jsonResponse(acknowledgedAt ? { ...document, acknowledgedAt } : document);
      }
      if (call === `GET /documents/${document.id}/versions`) {
        return page([...(document.workingVersion ? [document.workingVersion] : []), V2, V1]);
      }
      if (call === `GET /documents/${document.id}/history`) {
        return jsonResponse([
          {
            id: '0193a000-0000-7000-8000-000000000301',
            occurredAt: '2026-12-01T09:40:00.000Z',
            action: 'document.version_returned',
            actorEmail: REVIEWER.email,
            fromStatus: 'IN_REVIEW',
            toStatus: 'DRAFT',
            reason: 'Ajouter le schéma unifilaire',
            versionNumber: 3,
            userEmail: null,
          },
        ]);
      }
      if (call === `GET /documents/${document.id}/recipients`) {
        return jsonResponse(recipientsView);
      }
      if (call === `GET /documents/${document.id}/candidates`) {
        return jsonResponse(
          url.searchParams.get('role') === 'approver' ? [REVIEWER, APPROVER] : [READER, REVIEWER],
        );
      }
      if (call === `POST /documents/${document.id}/recipients`) {
        return jsonResponse({
          ...recipientsView,
          recipients: [
            ...recipientsView.recipients,
            {
              user: READER,
              addedAt: '2026-12-01T11:00:00.000Z',
              addedBy: AUTHOR,
              acknowledgedAt: null,
            },
          ],
        });
      }
      if (call.startsWith(`POST /documents/${document.id}/recipients/`)) {
        return jsonResponse({ ...recipientsView, recipients: [], acknowledged: 0 });
      }
      if (
        call.startsWith(`POST /documents/${document.id}/versions/`) &&
        call.endsWith('/transitions')
      ) {
        return jsonResponse({ ...document, workingVersion: null, version: document.version + 1 });
      }
      if (call === `POST /documents/${document.id}/acknowledgements`) {
        acknowledgedAt = '2026-12-01T12:00:00.000Z';
        return jsonResponse({ ...document, acknowledgedAt });
      }
      if (call === 'GET /documents/reading-list') {
        return jsonResponse([
          {
            documentId: document.id,
            number: document.number,
            title: document.title,
            versionId: V2.id,
            versionNumber: 2,
            publishedAt: '2026-12-01T10:00:00.000Z',
          },
        ]);
      }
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
    act(() => second.respond(201, version(3, false)));
    expect(await screen.findByText('Version 3 déposée en brouillon.')).toBeInTheDocument();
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
    stubApi({ ...DOCUMENT, canManage: false });
    renderApp(`/documents/${DOCUMENT.id}`, {
      status: 'authenticated',
      identity: identityWith([PERMISSIONS.DOCUMENT_READ]),
    });
    expect(await screen.findByText('Consignation v1.pdf')).toBeInTheDocument();
    expect(screen.queryByLabelText(fr.documents.upload.choose)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: fr.documents.archive })).not.toBeInTheDocument();
  });
});

describe('validation circuit', () => {
  const DRAFT = version(3, false, { availableActions: ['submit', 'abandon'] });

  it('submits a draft with two different people and an optional review interval', async () => {
    const calls = stubApi({ ...DOCUMENT, workingVersion: DRAFT });
    const { user } = renderApp(`/documents/${DOCUMENT.id}`, {
      status: 'authenticated',
      identity: MANAGER,
    });
    expect(
      await screen.findByRole('heading', { name: 'Version 3 en cours de validation' }),
    ).toBeInTheDocument();
    // One version at a time: no upload while one is in its circuit.
    expect(screen.getByText(fr.documents.upload.busy)).toBeInTheDocument();
    expect(screen.queryByLabelText(fr.documents.upload.choose)).not.toBeInTheDocument();

    await user.click(
      screen.getByRole('button', { name: fr.documents.circuit.actions.submit.label }),
    );
    const dialog = await screen.findByRole('dialog');
    const reviewer = await screen.findByLabelText(fr.documents.circuit.reviewerField);
    await waitFor(() => expect(reviewer).toBeEnabled());
    await user.selectOptions(reviewer, REVIEWER.email);
    await user.selectOptions(
      screen.getByLabelText(fr.documents.circuit.approverField),
      REVIEWER.email,
    );
    await user.type(screen.getByLabelText(fr.documents.circuit.intervalField), '99');
    await user.click(
      screen.getByRole('button', { name: fr.documents.circuit.actions.submit.confirm }),
    );
    expect(dialog).toHaveTextContent(fr.documents.circuit.samePerson);
    expect(dialog).toHaveTextContent('Indiquez un nombre entier entre 1 et 60.');
    expect(calls.some((entry) => entry.call.endsWith('/transitions'))).toBe(false);

    await user.selectOptions(
      screen.getByLabelText(fr.documents.circuit.approverField),
      APPROVER.email,
    );
    await user.clear(screen.getByLabelText(fr.documents.circuit.intervalField));
    await user.type(screen.getByLabelText(fr.documents.circuit.intervalField), '24');
    await user.click(
      screen.getByRole('button', { name: fr.documents.circuit.actions.submit.confirm }),
    );
    expect(await screen.findByText('Version 3 soumise à la vérification.')).toBeInTheDocument();
    const post = calls.find((entry) => entry.call.endsWith('/transitions'));
    expect(post?.call).toBe(`POST /documents/${DOCUMENT.id}/versions/${DRAFT.id}/transitions`);
    expect(post?.body).toEqual({
      action: 'submit',
      version: 3,
      reviewerId: REVIEWER.id,
      approverId: APPROVER.id,
      reviewIntervalMonths: 24,
    });
    expect(post?.idempotencyKey).toBeTruthy();
  });

  it('lets the named reviewer send a version back, with a reason', async () => {
    const inReview = version(3, false, {
      status: 'IN_REVIEW',
      reviewer: REVIEWER,
      approver: APPROVER,
      availableActions: ['review', 'return'],
    });
    const calls = stubApi({ ...DOCUMENT, canManage: false, workingVersion: inReview });
    const { user } = renderApp(`/documents/${DOCUMENT.id}`, {
      status: 'authenticated',
      identity: identityWith([PERMISSIONS.DOCUMENT_READ, PERMISSIONS.DOCUMENT_APPROVE]),
    });
    expect(await screen.findByText(`En attente de ${REVIEWER.email}.`)).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: fr.documents.circuit.actions.return.label }),
    );
    await user.click(
      await screen.findByRole('button', { name: fr.documents.circuit.actions.return.confirm }),
    );
    expect(await screen.findByText(fr.documents.circuit.reasonMissing)).toBeInTheDocument();
    await user.type(screen.getByLabelText(fr.documents.circuit.reason), 'Schéma manquant');
    await user.click(
      screen.getByRole('button', { name: fr.documents.circuit.actions.return.confirm }),
    );
    expect(await screen.findByText('Version 3 renvoyée à son auteur.')).toBeInTheDocument();
    expect(calls.find((entry) => entry.call.endsWith('/transitions'))?.body).toEqual({
      action: 'return',
      version: 3,
      reason: 'Schéma manquant',
    });
  });

  it('shows the refusal of a step by its code, never the server message', async () => {
    const inApproval = version(3, false, {
      status: 'IN_APPROVAL',
      reviewer: REVIEWER,
      approver: APPROVER,
      availableActions: ['approve'],
    });
    stubApi({ ...DOCUMENT, workingVersion: inApproval });
    const fetchMock = vi.mocked(fetch);
    const fallback = fetchMock.getMockImplementation();
    fetchMock.mockImplementation(async (input, init) => {
      if (String(input).endsWith('/transitions')) {
        return jsonResponse(
          { code: 'FORBIDDEN', message: 'developer text', details: { reason: 'not_assignee' } },
          403,
        );
      }
      return (fallback as typeof fetch)(input, init);
    });
    const { user } = renderApp(`/documents/${DOCUMENT.id}`, {
      status: 'authenticated',
      identity: MANAGER,
    });
    await user.click(
      await screen.findByRole('button', { name: fr.documents.circuit.actions.approve.label }),
    );
    await user.click(
      await screen.findByRole('button', { name: fr.documents.circuit.actions.approve.confirm }),
    );
    expect(await screen.findByText(fr.documents.errors.not_assignee)).toBeInTheDocument();
    expect(screen.queryByText('developer text')).not.toBeInTheDocument();
  });

  it('shows the statuses of the versions and the history with its reasons', async () => {
    stubApi({ ...DOCUMENT, workingVersion: version(3, false, { status: 'IN_REVIEW' }) });
    renderApp(`/documents/${DOCUMENT.id}`, { status: 'authenticated', identity: MANAGER });
    const history = await screen.findByRole('region', { name: fr.documents.history.title });
    expect(
      await within(history).findByText(/Version renvoyée à l’auteur — version 3/),
    ).toBeInTheDocument();
    expect(history).toHaveTextContent('Motif : Ajouter le schéma unifilaire');
    const versions = await screen.findAllByRole('row');
    expect(versions.some((row) => row.textContent?.includes(fr.documents.statuses.IN_REVIEW))).toBe(
      true,
    );
  });

  it('marks a document due for review', async () => {
    stubApi({
      ...DOCUMENT,
      reviewDue: true,
      currentVersion: { ...V2, reviewDueOn: '2026-11-30', reviewIntervalMonths: 12 },
    });
    renderApp(`/documents/${DOCUMENT.id}`, { status: 'authenticated', identity: MANAGER });
    expect(await screen.findByText(fr.documents.detail.reviewDueNotice)).toBeInTheDocument();
    expect(screen.getByText('30/11/2026')).toBeInTheDocument();
  });
});

describe('distribution and reading', () => {
  it('lists the recipients with their reading, adds and removes one', async () => {
    const calls = stubApi();
    const { user } = renderApp(`/documents/${DOCUMENT.id}`, {
      status: 'authenticated',
      identity: MANAGER,
    });
    const card = await screen.findByRole('region', { name: fr.documents.recipients.title });
    expect(await within(card).findByText('1 sur 1 ont lu la version 2.')).toBeInTheDocument();
    // A recipient already present is not offered again.
    const field = await within(card).findByLabelText(fr.documents.recipients.addField);
    expect(within(field).queryByRole('option', { name: REVIEWER.email })).not.toBeInTheDocument();
    await user.selectOptions(field, READER.email);
    await user.click(within(card).getByRole('button', { name: fr.documents.recipients.add }));
    await waitFor(() =>
      expect(
        calls.find((entry) => entry.call === `POST /documents/${DOCUMENT.id}/recipients`)?.body,
      ).toEqual({
        userIds: [READER.id],
      }),
    );
    await user.click(
      within(card).getByRole('button', { name: `Retirer ${REVIEWER.email} de la diffusion` }),
    );
    await waitFor(() =>
      expect(calls.map((entry) => entry.call)).toContain(
        `POST /documents/${DOCUMENT.id}/recipients/${REVIEWER.id}/remove`,
      ),
    );
  });

  it('lets a recipient confirm reading the current version', async () => {
    const calls = stubApi({ ...DOCUMENT, canManage: false, isRecipient: true });
    const { user } = renderApp(`/documents/${DOCUMENT.id}`, {
      status: 'authenticated',
      identity: identityWith([PERMISSIONS.DOCUMENT_READ]),
    });
    await user.click(await screen.findByRole('button', { name: 'J’ai lu la version 2' }));
    expect(
      await screen.findByText(/Vous avez confirmé avoir lu la version 2 le/),
    ).toBeInTheDocument();
    const post = calls.find((entry) => entry.call.endsWith('/acknowledgements'));
    expect(post?.body).toEqual({ versionId: V2.id });
    expect(post?.idempotencyKey).toBeTruthy();
  });

  it('lists what the user still has to read', async () => {
    stubApi();
    renderApp('/documents/reading', {
      status: 'authenticated',
      identity: scopedIdentity([PERMISSIONS.DOCUMENT_READ]),
    });
    const link = await screen.findByRole('link', { name: DOCUMENT.title });
    expect(link.closest('tr')).toHaveTextContent('Version 2');
    expect(screen.getByRole('link', { name: fr.nav.documentReading })).toBeInTheDocument();
  });

  it('filters the list on versions in progress and reviews due', async () => {
    const calls = stubApi();
    const { user } = renderApp('/documents', { status: 'authenticated', identity: MANAGER });
    await screen.findByRole('link', { name: DOCUMENT.title });
    await user.selectOptions(
      screen.getByLabelText(fr.documents.filters.workflow),
      fr.documents.filters.workflowInProgress,
    );
    await user.selectOptions(
      screen.getByLabelText(fr.documents.filters.review),
      fr.documents.filters.reviewDue,
    );
    await waitFor(() =>
      expect(
        calls.some(
          (entry) =>
            entry.call === 'GET /documents' &&
            entry.search?.includes('workflow=in_progress') &&
            entry.search.includes('review=due'),
        ),
      ).toBe(true),
    );
  });

  it('does not offer the circuit filter to a reader', async () => {
    stubApi();
    renderApp('/documents', {
      status: 'authenticated',
      identity: identityWith([PERMISSIONS.DOCUMENT_READ]),
    });
    await screen.findByRole('link', { name: DOCUMENT.title });
    expect(screen.queryByLabelText(fr.documents.filters.workflow)).not.toBeInTheDocument();
    expect(screen.getByLabelText(fr.documents.filters.review)).toBeInTheDocument();
  });
});
