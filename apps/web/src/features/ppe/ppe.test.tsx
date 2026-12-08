import {
  PERMISSIONS,
  type PpeIssueSummary,
  type PpeIssueView,
  type PpeItemView,
} from '@qhse/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { identityWith, jsonResponse, renderApp, scopedIdentity } from '../../test/render-app';

const fr = translations.fr;
const tr = fr.ppe;
const ISSUE = '0193a000-0000-7000-8000-000000000a01';
const ITEM = '0193a000-0000-7000-8000-000000000a11';
const SITE = '0193a000-0000-7000-8000-0000000000e1';
const PERSON = '0193a000-0000-7000-8000-000000000a41';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ME = { id: '0193a000-0000-7000-8000-000000000011', email: 'demo.qhse@example.test' };

const DJENO = {
  id: SITE,
  name: 'DÉMO Terminal Djeno',
  companyName: 'DÉMO Société',
  timeZone: 'Africa/Brazzaville',
};
const MOUKALA = {
  id: PERSON,
  number: 'INT-0001',
  lastName: 'DÉMO MOUKALA',
  firstName: 'Alain',
  archived: false,
};

function item(overrides: Partial<PpeItemView> = {}): PpeItemView {
  return {
    id: ITEM,
    code: 'HELMET',
    labels: { fr: 'DÉMO Casque', en: 'DEMO Helmet' },
    lifespanMonths: 36,
    version: 1,
    createdAt: '2026-12-01T09:00:00.000Z',
    archivedAt: null,
    ...overrides,
  };
}

const SUMMARY: PpeIssueSummary = {
  id: ISSUE,
  number: 'EPI-00001',
  person: MOUKALA,
  item: { id: ITEM, code: 'HELMET', labels: item().labels },
  site: DJENO,
  size: 'M',
  issuedOn: '2023-12-01',
  dueOn: '2026-12-01',
  status: 'ISSUED',
  renewal: 'DUE',
};

function issue(overrides: Partial<PpeIssueView> = {}): PpeIssueView {
  return {
    ...SUMMARY,
    today: '2026-12-08',
    returnedOn: null,
    lostOn: null,
    lossReason: null,
    closedAt: null,
    closedBy: null,
    createdAt: '2023-12-01T09:00:00.000Z',
    createdBy: ME,
    version: 1,
    availableActions: ['return', 'declare_lost'],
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
    'GET /ppe-items': () => jsonResponse({ items: [item()], canManage: true }),
    'GET /ppe-issues': () => page([SUMMARY]),
    'GET /ppe-issues/options': (call) =>
      jsonResponse(
        call.query.includes('siteId')
          ? { sites: [DJENO], items: [item()], people: [MOUKALA], today: '2026-12-08' }
          : { sites: [DJENO], items: [], people: [], today: null },
      ),
    [`GET /ppe-issues/${ISSUE}`]: () => jsonResponse(issue()),
    [`GET /ppe-issues/${ISSUE}/history`]: () =>
      jsonResponse([
        {
          id: '0193a000-0000-7000-8000-000000000a51',
          occurredAt: '2023-12-01T09:00:00.000Z',
          action: 'ppe_issue.created',
          actorEmail: ME.email,
          fromStatus: null,
          toStatus: null,
          reason: null,
        },
      ]),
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

const ITEM_MANAGER = identityWith([PERMISSIONS.PPE_ITEM_MANAGE]);
const MANAGER = identityWith([PERMISSIONS.PPE_READ, PERMISSIONS.PPE_MANAGE]);
const READER = scopedIdentity([PERMISSIONS.PPE_READ]);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('PPE catalogue', () => {
  it('lists the articles with their lifespan and creates one not renewed on a date', async () => {
    const calls = stubApi({
      'POST /ppe-items': (call) =>
        jsonResponse(
          item({ id: (call.body as { id: string }).id, code: 'GLOVES', lifespanMonths: null }),
          201,
        ),
    });
    const { user } = renderApp('/ppe-items', { status: 'authenticated', identity: ITEM_MANAGER });

    const row = (await screen.findByText('HELMET')).closest('tr') as HTMLElement;
    expect(row).toHaveTextContent('DÉMO Casque');
    expect(row).toHaveTextContent('36 mois');
    expect(screen.getByRole('link', { name: fr.nav.ppeItems })).toBeInTheDocument();

    await user.type(screen.getByLabelText(new RegExp(tr.items.fields.code)), 'gloves');
    await user.type(screen.getByLabelText(new RegExp(tr.items.fields.labelFr)), 'DÉMO Gants');
    await user.type(screen.getByLabelText(new RegExp(tr.items.fields.labelEn)), 'DEMO Gloves');
    await user.click(screen.getByRole('button', { name: tr.items.create }));

    expect(await screen.findByText('Article GLOVES créé.')).toBeInTheDocument();
    const post = calls.find((call) => call.call === 'POST /ppe-items');
    expect(post?.body).toEqual({
      id: expect.stringMatching(UUID),
      code: 'GLOVES',
      labels: { fr: 'DÉMO Gants', en: 'DEMO Gloves' },
      lifespanMonths: null,
    });
    expect(post?.idempotencyKey).toBeTruthy();
  });

  it('explains a code already taken', async () => {
    stubApi({ 'POST /ppe-items': () => apiError(409, 'CONFLICT', 'item_code_taken') });
    const { user } = renderApp('/ppe-items', { status: 'authenticated', identity: ITEM_MANAGER });
    await screen.findByText('HELMET');
    await user.type(screen.getByLabelText(new RegExp(tr.items.fields.code)), 'HELMET');
    await user.type(screen.getByLabelText(new RegExp(tr.items.fields.labelFr)), 'DÉMO x');
    await user.type(screen.getByLabelText(new RegExp(tr.items.fields.labelEn)), 'DEMO x');
    await user.type(screen.getByLabelText(tr.items.fields.months), '12');
    await user.click(screen.getByRole('button', { name: tr.items.create }));
    expect(await screen.findByText(tr.errors.item_code_taken)).toBeInTheDocument();
  });
});

describe('PPE issues', () => {
  it('lists the issues with their renewal; a reader does not issue', async () => {
    const calls = stubApi();
    const { user } = renderApp('/ppe-issues', { status: 'authenticated', identity: READER });
    const row = (await screen.findByRole('link', { name: 'EPI-00001' })).closest(
      'tr',
    ) as HTMLElement;
    expect(row).toHaveTextContent('DÉMO MOUKALA Alain (INT-0001)');
    expect(row).toHaveTextContent('HELMET — DÉMO Casque');
    expect(row).toHaveTextContent('01/12/2026');
    expect(within(row).getByText(tr.renewals.DUE)).toBeInTheDocument();
    expect(within(row).getByText(tr.statuses.ISSUED)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: fr.nav.ppeIssues })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: tr.issue.open })).toBeNull();

    await user.selectOptions(screen.getByLabelText(tr.issues.filterRenewal), 'due');
    await waitFor(() =>
      expect(calls.some((call) => call.query.includes('renewal=due'))).toBe(true),
    );
  });

  it('reads the renewal filter from the address', async () => {
    const calls = stubApi();
    renderApp('/ppe-issues?renewal=soon', { status: 'authenticated', identity: READER });
    await screen.findByRole('link', { name: 'EPI-00001' });
    expect(screen.getByLabelText(tr.issues.filterRenewal)).toHaveValue('soon');
    expect(calls.find((call) => call.call === 'GET /ppe-issues')?.query).toContain('renewal=soon');
  });

  it('issues an article to a person of the site and opens it', async () => {
    const calls = stubApi({ 'POST /ppe-issues': () => jsonResponse(issue(), 201) });
    const { user } = renderApp('/ppe-issues', { status: 'authenticated', identity: MANAGER });
    await user.click(await screen.findByRole('button', { name: tr.issue.open }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: tr.issue.confirm }));
    expect(within(dialog).getAllByText(tr.fields.required).length).toBeGreaterThan(0);

    await waitFor(() => expect(within(dialog).getByLabelText(tr.fields.site)).toBeEnabled());
    await user.selectOptions(within(dialog).getByLabelText(tr.fields.site), SITE);
    await waitFor(() => expect(within(dialog).getByLabelText(tr.fields.person)).toBeEnabled());
    await user.selectOptions(within(dialog).getByLabelText(tr.fields.person), PERSON);
    await user.selectOptions(within(dialog).getByLabelText(tr.fields.item), ITEM);
    await user.type(within(dialog).getByLabelText(new RegExp(tr.fields.size)), ' L ');
    await user.type(within(dialog).getByLabelText(new RegExp(tr.fields.issuedOn)), '2026-12-08');
    await user.click(within(dialog).getByRole('button', { name: tr.issue.confirm }));

    expect(await screen.findByRole('heading', { name: 'Dotation EPI-00001' })).toBeInTheDocument();
    expect(calls.find((call) => call.call === 'POST /ppe-issues')?.body).toEqual({
      id: expect.stringMatching(UUID),
      personId: PERSON,
      itemId: ITEM,
      size: 'L',
      issuedOn: '2026-12-08',
    });
  });
});

describe('PPE issue page', () => {
  it('declares a loss with its day and reason', async () => {
    const calls = stubApi({
      [`POST /ppe-issues/${ISSUE}/transitions`]: () =>
        jsonResponse(
          issue({
            status: 'LOST',
            renewal: null,
            lostOn: '2026-12-07',
            lossReason: 'DÉMO Perdu en mer',
            closedAt: '2026-12-08T09:00:00.000Z',
            closedBy: ME,
            version: 2,
            availableActions: [],
          }),
        ),
    });
    const { user } = renderApp(`/ppe-issues/${ISSUE}`, {
      status: 'authenticated',
      identity: MANAGER,
    });
    expect(await screen.findByRole('heading', { name: 'Dotation EPI-00001' })).toBeInTheDocument();
    expect(screen.getByText(tr.renewals.DUE)).toBeInTheDocument();
    expect(await screen.findByText(tr.history.created)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: tr.actions.declare_lost.label }));
    const dialog = await screen.findByRole('dialog');
    const day = within(dialog).getByLabelText(new RegExp(tr.actions.declare_lost.day));
    expect(day).toHaveValue('2026-12-08');
    await user.click(within(dialog).getByRole('button', { name: tr.actions.declare_lost.confirm }));
    expect(within(dialog).getByText(tr.actions.reasonMissing)).toBeInTheDocument();
    await user.clear(day);
    await user.type(day, '2026-12-07');
    await user.type(within(dialog).getByLabelText(tr.actions.reason), 'DÉMO Perdu en mer');
    await user.click(within(dialog).getByRole('button', { name: tr.actions.declare_lost.confirm }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText('DÉMO Perdu en mer')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: tr.actions.return.label })).toBeNull();
    const post = calls.find((call) => call.call === `POST /ppe-issues/${ISSUE}/transitions`);
    expect(post?.body).toEqual({
      action: 'declare_lost',
      version: 1,
      on: '2026-12-07',
      reason: 'DÉMO Perdu en mer',
    });
    expect(post?.idempotencyKey).toBeTruthy();
  });

  it('explains a refused return', async () => {
    stubApi({
      [`POST /ppe-issues/${ISSUE}/transitions`]: () =>
        apiError(400, 'VALIDATION_FAILED', 'date_in_future'),
    });
    const { user } = renderApp(`/ppe-issues/${ISSUE}`, {
      status: 'authenticated',
      identity: MANAGER,
    });
    await user.click(await screen.findByRole('button', { name: tr.actions.return.label }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: tr.actions.return.confirm }));
    expect(await within(dialog).findByText(tr.errors.date_in_future)).toBeInTheDocument();
  });
});
