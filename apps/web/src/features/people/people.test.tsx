import { PERMISSIONS, type PersonFormOptions, type PersonView } from '@qhse/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { identityWith, jsonResponse, renderApp, scopedIdentity } from '../../test/render-app';

const fr = translations.fr;
const p = fr.people;
const PERSON = '0193a000-0000-7000-8000-000000000701';
const SITE = '0193a000-0000-7000-8000-0000000000e1';
const COMPANY = '0193a000-0000-7000-8000-0000000000c1';
const ACCOUNT = { id: '0193a000-0000-7000-8000-000000000011', email: 'demo.user@example.test' };

function person(overrides: Partial<PersonView> = {}): PersonView {
  return {
    id: PERSON,
    number: 'PER-0001',
    lastName: 'DÉMO MOUSSAVOU',
    firstName: 'Jean',
    employeeNumber: 'MAT-0001',
    site: { id: SITE, name: 'DÉMO Terminal' },
    employer: { id: COMPANY, name: 'DÉMO Société' },
    contractor: null,
    hasAccount: false,
    account: null,
    version: 1,
    createdAt: '2026-12-01T09:00:00.000Z',
    archivedAt: null,
    canManage: true,
    ...overrides,
  };
}

const OPTIONS: PersonFormOptions = {
  sites: [{ id: SITE, name: 'DÉMO Terminal', companyId: COMPANY }],
  employers: [{ id: COMPANY, name: 'DÉMO Société' }],
  contractors: [],
  canLinkAccount: false,
};

const page = <T,>(items: T[]) =>
  jsonResponse({ items, page: 1, pageSize: 25, total: items.length });

interface Call {
  call: string;
  search: string;
  body?: unknown;
  idempotencyKey?: string | null;
}
type Handler = (call: Call) => Response;

function stubApi(overrides: Record<string, Handler> = {}) {
  const calls: Call[] = [];
  const handlers: Record<string, Handler> = {
    'GET /people': () => page([person()]),
    'GET /people/options': () => jsonResponse(OPTIONS),
    [`GET /people/${PERSON}`]: () => jsonResponse(person()),
    'GET /users': () => page([{ ...ACCOUNT, status: 'ACTIVE', assignments: [] }]),
    ...overrides,
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input));
      const entry: Call = {
        call: `${init.method ?? 'GET'} ${url.pathname.replace('/api/v1', '')}`,
        search: url.search,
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

const MANAGER = scopedIdentity([PERMISSIONS.PEOPLE_READ, PERMISSIONS.PEOPLE_MANAGE]);
const ADMIN = identityWith([
  PERMISSIONS.PEOPLE_READ,
  PERMISSIONS.PEOPLE_MANAGE,
  PERMISSIONS.USER_READ,
]);
const READER = scopedIdentity([PERMISSIONS.PEOPLE_READ]);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('register of people', () => {
  it('lists people with their site and employer, and offers a new one to a manager', async () => {
    const calls = stubApi();
    renderApp('/people', { status: 'authenticated', identity: MANAGER });

    const row = (await screen.findByRole('link', { name: 'PER-0001' })).closest(
      'tr',
    ) as HTMLElement;
    expect(within(row).getByText('DÉMO MOUSSAVOU Jean')).toBeInTheDocument();
    expect(within(row).getByText('MAT-0001')).toBeInTheDocument();
    expect(within(row).getByText('DÉMO Terminal')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: fr.nav.people })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: p.create.open })).toBeInTheDocument();
    expect(calls.find((call) => call.call === 'GET /people')?.search).toContain('status=active');
  });

  it('a reader sees no creation and may list archived people', async () => {
    const calls = stubApi();
    const { user } = renderApp('/people', { status: 'authenticated', identity: READER });

    await screen.findByRole('link', { name: 'PER-0001' });
    expect(screen.queryByRole('link', { name: p.create.open })).toBeNull();
    await user.selectOptions(screen.getByLabelText(p.filters.status), 'archived');
    await waitFor(() =>
      expect(calls.filter((call) => call.call === 'GET /people').at(-1)?.search).toContain(
        'status=archived',
      ),
    );
  });

  it('registers a person with a normalised staff number and opens them', async () => {
    const calls = stubApi({ 'POST /people': () => jsonResponse(person(), 201) });
    const { user, router } = renderApp('/people/new', {
      status: 'authenticated',
      identity: MANAGER,
    });

    await screen.findByRole('option', { name: 'DÉMO Terminal' });
    expect(screen.queryByLabelText(p.fields.accountChoice)).toBeNull();
    await user.type(screen.getByLabelText(p.fields.lastName), 'DÉMO MOUSSAVOU');
    await user.type(screen.getByLabelText(p.fields.employeeNumber), 'mat 0001');
    await user.click(screen.getByRole('button', { name: p.create.confirm }));
    expect(await screen.findByText(p.fieldErrors.firstName)).toBeInTheDocument();
    expect(screen.getByText(p.fieldErrors.employeeNumber)).toBeInTheDocument();
    expect(screen.getByText(p.fieldErrors.siteId)).toBeInTheDocument();
    expect(calls.some((call) => call.call === 'POST /people')).toBe(false);

    await user.type(screen.getByLabelText(p.fields.firstName), 'Jean');
    await user.clear(screen.getByLabelText(p.fields.employeeNumber));
    await user.type(screen.getByLabelText(p.fields.employeeNumber), 'mat-0001');
    await user.selectOptions(screen.getByLabelText(p.fields.site), SITE);
    await user.selectOptions(screen.getByLabelText(p.fields.employer), COMPANY);
    await user.click(screen.getByRole('button', { name: p.create.confirm }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/people/${PERSON}`));
    const post = calls.find((call) => call.call === 'POST /people');
    expect(post?.idempotencyKey).toBeTruthy();
    expect(post?.body).toEqual({
      id: expect.any(String),
      siteId: SITE,
      employerId: COMPANY,
      contractorId: null,
      lastName: 'DÉMO MOUSSAVOU',
      firstName: 'Jean',
      employeeNumber: 'MAT-0001',
    });
  });
});

describe('person page', () => {
  it('sends only what changed, with the version read; a stale version offers a reload', async () => {
    let attempts = 0;
    const calls = stubApi({
      [`PATCH /people/${PERSON}`]: () => {
        attempts += 1;
        return attempts === 1
          ? jsonResponse(
              {
                code: 'CONFLICT',
                message: 'stale',
                details: { reason: 'stale_version' },
                requestId: 'r',
              },
              409,
            )
          : jsonResponse(person({ firstName: 'Paul', version: 2 }));
      },
    });
    const { user } = renderApp(`/people/${PERSON}`, {
      status: 'authenticated',
      identity: MANAGER,
    });

    const firstName = await screen.findByLabelText(p.fields.firstName);
    await screen.findByRole('option', { name: 'DÉMO Société' });
    await user.clear(firstName);
    await user.type(firstName, 'Paul');
    await user.click(screen.getByRole('button', { name: p.save }));
    expect(await screen.findByText(p.errors.stale_version)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: p.reload })).toBeInTheDocument();
    expect(calls.find((call) => call.call === `PATCH /people/${PERSON}`)?.body).toEqual({
      firstName: 'Paul',
      version: 1,
    });
    await user.click(screen.getByRole('button', { name: p.save }));
    expect(await screen.findByText(p.saved)).toBeInTheDocument();
  });

  it('links an account when the caller may read users', async () => {
    const calls = stubApi({
      'GET /people/options': () => jsonResponse({ ...OPTIONS, canLinkAccount: true }),
      [`PATCH /people/${PERSON}`]: () =>
        jsonResponse(person({ hasAccount: true, account: ACCOUNT, version: 2 })),
    });
    const { user } = renderApp(`/people/${PERSON}`, { status: 'authenticated', identity: ADMIN });

    await screen.findByRole('option', { name: ACCOUNT.email });
    await user.selectOptions(screen.getByLabelText(p.fields.accountChoice), ACCOUNT.id);
    await user.click(screen.getByRole('button', { name: p.save }));
    expect(await screen.findByText(p.saved)).toBeInTheDocument();
    expect(calls.find((call) => call.call === `PATCH /people/${PERSON}`)?.body).toEqual({
      userId: ACCOUNT.id,
      version: 1,
    });
  });

  it('archives after a confirmation; an archived person is read-only', async () => {
    const calls = stubApi({
      [`POST /people/${PERSON}/archive`]: () =>
        jsonResponse(person({ archivedAt: '2026-12-02T09:00:00.000Z', version: 2 })),
    });
    const { user } = renderApp(`/people/${PERSON}`, {
      status: 'authenticated',
      identity: MANAGER,
    });

    await user.click(await screen.findByRole('button', { name: p.archive }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: p.archive }));
    expect(await screen.findByText(p.archivedNotice)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: p.restore })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: p.save })).toBeNull();
    expect(screen.getByLabelText(p.fields.lastName)).toBeDisabled();
    expect(
      calls.find((call) => call.call === `POST /people/${PERSON}/archive`)?.idempotencyKey,
    ).toBeTruthy();
  });

  it('a reader sees the person, read-only, without the account e-mail', async () => {
    const calls = stubApi({
      [`GET /people/${PERSON}`]: () => jsonResponse(person({ canManage: false, hasAccount: true })),
    });
    renderApp(`/people/${PERSON}`, { status: 'authenticated', identity: READER });

    expect(await screen.findByText(p.readOnly)).toBeInTheDocument();
    expect(screen.getByText(p.accountLinkedHidden)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: p.archive })).toBeNull();
    expect(calls.some((call) => call.call === 'GET /people/options')).toBe(false);
  });
});
