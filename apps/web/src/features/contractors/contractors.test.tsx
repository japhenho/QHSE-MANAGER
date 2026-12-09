import {
  type ContractorSummary,
  type ContractorView,
  PERMISSIONS,
  type PermissionKey,
} from '@qhse/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { identityWith, jsonResponse, renderApp } from '../../test/render-app';

const fr = translations.fr;
const tr = fr.contractors;
const ID = '0193a000-0000-7000-8000-000000000c01';
const DOC = '0193a000-0000-7000-8000-000000000c11';
const FILE = '0193a000-0000-7000-8000-000000000c21';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const SUMMARY: ContractorSummary = {
  id: ID,
  number: 'SST-0001',
  name: 'DÉMO Levage Nord',
  activity: 'DÉMO Levage',
  status: 'PENDING',
  cleared: false,
  flags: ['not_qualified', 'document_expired'],
  updatedAt: '2026-12-01T09:00:00.000Z',
};

function contractor(overrides: Partial<ContractorView> = {}): ContractorView {
  return {
    ...SUMMARY,
    today: '2026-12-09',
    statusChangedAt: null,
    statusReason: null,
    qualifiedOn: null,
    documents: [
      {
        id: DOC,
        title: 'DÉMO Attestation d’assurance',
        required: true,
        state: 'expired',
        current: {
          id: FILE,
          fileName: 'assurance.pdf',
          sizeBytes: 2048,
          validUntil: '2026-06-30',
          receivedAt: '2026-01-05T09:00:00.000Z',
          receivedByEmail: 'demo.qhse@example.test',
        },
        earlier: [],
        withdrawnAt: null,
        withdrawalReason: null,
        version: 1,
      },
    ],
    version: 3,
    createdAt: '2026-12-01T09:00:00.000Z',
    availableActions: ['reject'],
    canManage: true,
    ...overrides,
  };
}

interface Call {
  call: string;
  query: string;
  body?: unknown;
  idempotencyKey?: string | null;
}
type Handler = (call: Call) => Response;

const page = <T,>(items: T[]) =>
  jsonResponse({ items, page: 1, pageSize: 25, total: items.length });
const apiError = (status: number, code: string, reason: string) =>
  jsonResponse({ code, message: 'developer message', details: { reason } }, status);

function stubApi(overrides: Record<string, Handler> = {}) {
  const calls: Call[] = [];
  const handlers: Record<string, Handler> = {
    'GET /contractors': () => page([SUMMARY]),
    [`GET /contractors/${ID}`]: () => jsonResponse(contractor()),
    [`GET /contractors/${ID}/history`]: () =>
      jsonResponse([
        {
          id: '0193a000-0000-7000-8000-000000000c31',
          occurredAt: '2026-12-01T09:00:00.000Z',
          action: 'contractor.document_added',
          actorEmail: 'demo.qhse@example.test',
          fromStatus: null,
          toStatus: null,
          reason: null,
          documentTitle: 'DÉMO Attestation d’assurance',
        },
      ]),
    'GET /people': () => page([]),
    ...overrides,
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input));
      const entry: Call = {
        call: `${init.method ?? 'GET'} ${url.pathname.replace('/api/v1', '')}`,
        query: url.search,
        body: init.body ? JSON.parse(String(init.body)) : undefined,
        idempotencyKey: new Headers(init.headers).get('Idempotency-Key'),
      };
      calls.push(entry);
      const handler = handlers[entry.call];
      if (!handler) throw new Error(`Unexpected API call: ${entry.call}`);
      return handler(entry);
    }),
  );
  return calls;
}

const as = (permissions: PermissionKey[]) =>
  ({ status: 'authenticated', identity: identityWith(permissions) }) as const;
const READER = as([PERMISSIONS.CONTRACTOR_READ]);
const MANAGER = as([PERMISSIONS.CONTRACTOR_READ, PERMISSIONS.CONTRACTOR_MANAGE]);
const QUALIFIER = as([PERMISSIONS.CONTRACTOR_READ, PERMISSIONS.CONTRACTOR_QUALIFY]);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('contractors register', () => {
  it('lists the contractors with their standing, never by color alone; a reader creates none', async () => {
    const calls = stubApi();
    const { user } = renderApp('/contractors', READER);
    const row = (await screen.findByRole('link', { name: 'SST-0001' })).closest(
      'tr',
    ) as HTMLElement;
    expect(row).toHaveTextContent('DÉMO Levage Nord');
    expect(within(row).getByText(tr.statuses.PENDING)).toBeInTheDocument();
    expect(within(row).getByText(tr.flags.not_qualified)).toBeInTheDocument();
    expect(within(row).getByText(tr.flags.document_expired)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: fr.nav.contractors })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: tr.create.open })).toBeNull();

    await user.selectOptions(screen.getByLabelText(tr.list.filterStanding), 'flagged');
    await waitFor(() =>
      expect(calls.some((call) => call.query.includes('standing=flagged'))).toBe(true),
    );
  });

  it('reads the standing filter from the address', async () => {
    const calls = stubApi();
    renderApp('/contractors?standing=cleared', READER);
    await screen.findByRole('link', { name: 'SST-0001' });
    expect(screen.getByLabelText(tr.list.filterStanding)).toHaveValue('cleared');
    expect(calls.find((call) => call.call === 'GET /contractors')?.query).toContain(
      'standing=cleared',
    );
  });

  it('registers a contractor and opens it', async () => {
    const calls = stubApi({ 'POST /contractors': () => jsonResponse(contractor(), 201) });
    const { user } = renderApp('/contractors', MANAGER);
    await user.click(await screen.findByRole('button', { name: tr.create.open }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: tr.create.confirm }));
    expect(within(dialog).getByText(tr.fields.required)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(tr.fields.name), ' DÉMO Levage Nord ');
    await user.type(within(dialog).getByLabelText(tr.fields.activity), 'DÉMO Levage');
    await user.click(within(dialog).getByRole('button', { name: tr.create.confirm }));

    expect(
      await screen.findByRole('heading', { name: 'SST-0001 — DÉMO Levage Nord' }),
    ).toBeInTheDocument();
    const post = calls.find((call) => call.call === 'POST /contractors');
    expect(post?.body).toEqual({
      id: expect.stringMatching(UUID),
      name: 'DÉMO Levage Nord',
      activity: 'DÉMO Levage',
    });
    expect(post?.idempotencyKey).toBeTruthy();
  });
});

describe('contractor record', () => {
  it('shows the documents with their state, the history, and no change for a reader', async () => {
    stubApi({
      [`GET /contractors/${ID}`]: () =>
        jsonResponse(contractor({ availableActions: [], canManage: false })),
    });
    renderApp(`/contractors/${ID}`, READER);
    expect(await screen.findByText('DÉMO Attestation d’assurance')).toBeInTheDocument();
    expect(screen.getAllByText(tr.documentStates.expired).length).toBeGreaterThan(0);
    expect(screen.getByText(/valide jusqu’au 30\/06\/2026/)).toBeInTheDocument();
    expect(
      await screen.findByText(`${tr.history.events.document_added} — DÉMO Attestation d’assurance`),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: tr.actions.reject.label })).toBeNull();
    // contractor:read without people:read: the workers are not listed.
    expect(screen.queryByText(tr.workers.title)).toBeNull();
  });

  it('a qualification refused for a document names the reason', async () => {
    stubApi({
      [`GET /contractors/${ID}`]: () =>
        jsonResponse(contractor({ availableActions: ['qualify', 'reject'] })),
      [`POST /contractors/${ID}/transitions`]: () =>
        apiError(409, 'CONFLICT', 'documents_incomplete'),
    });
    const { user } = renderApp(`/contractors/${ID}`, QUALIFIER);
    await user.click(await screen.findByRole('button', { name: tr.actions.qualify.label }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: tr.actions.qualify.confirm }));
    expect(await within(dialog).findByText(tr.errors.documents_incomplete)).toBeInTheDocument();
  });

  it('suspending asks a reason, then sends it with the version read', async () => {
    const calls = stubApi({
      [`GET /contractors/${ID}`]: () =>
        jsonResponse(
          contractor({
            status: 'QUALIFIED',
            cleared: true,
            flags: [],
            availableActions: ['suspend'],
          }),
        ),
      [`POST /contractors/${ID}/transitions`]: () =>
        jsonResponse(contractor({ status: 'SUSPENDED', availableActions: ['reinstate'] })),
    });
    const { user } = renderApp(`/contractors/${ID}`, QUALIFIER);
    await user.click(await screen.findByRole('button', { name: tr.actions.suspend.label }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: tr.actions.suspend.confirm }));
    expect(within(dialog).getByText(tr.actions.reasonMissing)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(tr.actions.reason), 'DÉMO Accident');
    await user.click(within(dialog).getByRole('button', { name: tr.actions.suspend.confirm }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls.find((call) => call.call === `POST /contractors/${ID}/transitions`)?.body).toEqual(
      { action: 'suspend', version: 3, reason: 'DÉMO Accident' },
    );
  });

  it('a manager asks a new document, required by default', async () => {
    const calls = stubApi({
      [`POST /contractors/${ID}/documents`]: () => jsonResponse(contractor({ version: 4 }), 201),
    });
    const { user } = renderApp(`/contractors/${ID}`, MANAGER);
    await user.type(await screen.findByLabelText(tr.documents.newTitle), 'DÉMO Agrément');
    await user.click(screen.getByRole('button', { name: tr.documents.addConfirm }));
    await waitFor(() =>
      expect(calls.find((call) => call.call === `POST /contractors/${ID}/documents`)?.body).toEqual(
        { id: expect.stringMatching(UUID), title: 'DÉMO Agrément', required: true },
      ),
    );
  });

  it('lists the workers attached for a reader of people', async () => {
    const calls = stubApi({
      'GET /people': () =>
        page([
          {
            id: '0193a000-0000-7000-8000-000000000c41',
            number: 'INT-0007',
            lastName: 'DÉMO NGOMA',
            firstName: 'Paul',
            site: { id: '0193a000-0000-7000-8000-0000000000e1', name: 'DÉMO Terminal' },
          },
        ]),
    });
    renderApp(`/contractors/${ID}`, as([PERMISSIONS.CONTRACTOR_READ, PERMISSIONS.PEOPLE_READ]));
    expect(
      await screen.findByRole('link', { name: 'DÉMO NGOMA Paul (INT-0007)' }),
    ).toBeInTheDocument();
    expect(calls.find((call) => call.call === 'GET /people')?.query).toContain(
      `contractorId=${ID}`,
    );
  });
});
