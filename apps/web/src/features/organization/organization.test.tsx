import { type CompanyView, PERMISSIONS, type SiteView } from '@qhse/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { identityWith, jsonResponse, renderApp, scopedIdentity } from '../../test/render-app';

const fr = translations.fr.organization;
const frCommon = translations.fr.common;
const en = translations.en.organization;

const COMPANY: CompanyView = {
  id: '0193a000-0000-7000-8000-0000000000c1',
  code: 'ACME-CG',
  name: 'ACME Congo',
  version: 2,
  createdAt: '2026-11-13T10:00:00.000Z',
  archivedAt: null,
};
const SITE: SiteView = {
  id: '0193a000-0000-7000-8000-0000000000s1',
  companyId: COMPANY.id,
  companyName: COMPANY.name,
  code: 'DJENO',
  name: 'Terminal de Djeno',
  countryCode: 'CG',
  timeZone: 'Africa/Brazzaville',
  currencyCode: 'XAF',
  incidentSelfClosureAllowed: false,
  investigationSelfApprovalAllowed: false,
  capaClosureWithoutEvidenceAllowed: false,
  capaClosureWithoutVerificationAllowed: false,
  auditOwnSiteAllowed: false,
  version: 4,
  createdAt: '2026-11-13T10:00:00.000Z',
  archivedAt: null,
};

const page = <T,>(items: T[]) =>
  jsonResponse({ items, page: 1, pageSize: 25, total: items.length });
const conflict = (reason: string) =>
  jsonResponse({ code: 'CONFLICT', message: 'developer message', details: { reason } }, 409);

interface Call {
  method: string;
  path: string;
  search: URLSearchParams;
  body: unknown;
  idempotencyKey: string | undefined;
}

function stubApi(handlers: Record<string, (call: Call) => Response>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input));
      const call: Call = {
        method: init.method ?? 'GET',
        path: url.pathname.replace('/api/v1', ''),
        search: url.searchParams,
        body: init.body ? JSON.parse(String(init.body)) : undefined,
        idempotencyKey: (init.headers as Record<string, string> | undefined)?.['Idempotency-Key'],
      };
      calls.push(call);
      const handler = handlers[`${call.method} ${call.path}`];
      if (!handler) throw new Error(`Unexpected API call: ${call.method} ${call.path}`);
      return handler(call);
    }),
  );
  return calls;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const READ_ONLY = {
  status: 'authenticated',
  identity: identityWith([PERMISSIONS.ORGANIZATION_READ]),
} as const;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('organisation lists', () => {
  it('opens on the companies and switches between the three lists', async () => {
    stubApi({
      'GET /companies': () => page([COMPANY]),
      'GET /sites': () => page([SITE]),
      'GET /departments': () => page([]),
    });
    const { user, router } = renderApp('/organization');

    expect(await screen.findByRole('link', { name: 'ACME Congo' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/organization/companies');

    const tabs = screen.getByRole('navigation', { name: fr.tabsLabel });
    await user.click(within(tabs).getByRole('link', { name: fr.sites.tab }));
    expect(await screen.findByRole('link', { name: 'Terminal de Djeno' })).toBeInTheDocument();

    // Each list is its own page: the tabs were re-rendered.
    await user.click(
      within(screen.getByRole('navigation', { name: fr.tabsLabel })).getByRole('link', {
        name: fr.departments.tab,
      }),
    );
    expect(await screen.findByText(fr.departments.emptyTitle)).toBeInTheDocument();
    expect(screen.getByText(fr.departments.emptyBody)).toBeInTheDocument();
  });

  it('shows a site with its company, country in the user language, time zone and currency', async () => {
    stubApi({ 'GET /sites': () => page([SITE]), 'GET /companies': () => page([COMPANY]) });
    const { user } = renderApp('/organization/sites');

    const row = (await screen.findByRole('link', { name: 'Terminal de Djeno' })).closest(
      'tr',
    ) as HTMLElement;
    expect(within(row).getByText('DJENO')).toBeInTheDocument();
    expect(within(row).getByText('ACME Congo')).toBeInTheDocument();
    expect(within(row).getByText('Congo-Brazzaville')).toBeInTheDocument();
    expect(within(row).getByText('Africa/Brazzaville')).toBeInTheDocument();
    expect(within(row).getByText('XAF')).toBeInTheDocument();
    expect(within(row).getByText(fr.statusActive)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'English' }));
    expect(await within(row).findByText('Congo - Brazzaville')).toBeInTheDocument();
    expect(within(row).getByText(en.statusActive)).toBeInTheDocument();
  });

  it('sorts by a column and reverses on a second click', async () => {
    const calls = stubApi({ 'GET /companies': () => page([COMPANY]) });
    const { user } = renderApp('/organization/companies');
    await screen.findByRole('table');

    const sortByCode = screen.getByRole('button', {
      name: frCommon.sortBy.replace('{{column}}', fr.fields.code),
    });
    await user.click(sortByCode);
    await waitFor(() => expect(calls.at(-1)?.search.get('sort')).toBe('code'));
    expect(calls.at(-1)?.search.get('order')).toBe('asc');
    expect(sortByCode.closest('th')).toHaveAttribute('aria-sort', 'ascending');

    await user.click(sortByCode);
    await waitFor(() => expect(calls.at(-1)?.search.get('order')).toBe('desc'));
    expect(sortByCode.closest('th')).toHaveAttribute('aria-sort', 'descending');
  });

  it('hides archived records by default and shows them on request', async () => {
    const calls = stubApi({
      'GET /companies': (call) =>
        page(
          call.search.get('status') === 'archived'
            ? [{ ...COMPANY, archivedAt: '2026-11-14T00:00:00.000Z' }]
            : [],
        ),
    });
    const { user } = renderApp('/organization/companies');

    expect(await screen.findByText(fr.companies.emptyTitle)).toBeInTheDocument();
    expect(calls[0]?.search.get('status')).toBe('active');

    await user.selectOptions(screen.getByLabelText(fr.filters.status), fr.filters.archived);
    const row = (await screen.findByRole('link', { name: 'ACME Congo' })).closest(
      'tr',
    ) as HTMLElement;
    expect(within(row).getByText(fr.statusArchived)).toBeInTheDocument();
  });

  it('searches, and filters sites by company', async () => {
    const calls = stubApi({
      'GET /sites': () => page([SITE]),
      'GET /companies': () => page([COMPANY]),
    });
    const { user } = renderApp('/organization/sites');
    await screen.findByRole('table');

    await user.type(screen.getByLabelText(fr.filters.search), 'djeno');
    await user.click(screen.getByRole('button', { name: fr.filters.searchSubmit }));
    await waitFor(() => expect(calls.at(-1)?.search.get('search')).toBe('djeno'));

    await user.selectOptions(screen.getByLabelText(fr.fields.company), 'ACME Congo');
    await waitFor(() => expect(calls.at(-1)?.search.get('companyId')).toBe(COMPANY.id));
    expect(calls.at(-1)?.search.get('page')).toBe('1');
  });

  it('offers no "new" button to a user who may only read', async () => {
    stubApi({ 'GET /companies': () => page([COMPANY]) });
    renderApp('/organization/companies', READ_ONLY);
    await screen.findByRole('table');
    expect(screen.queryByRole('link', { name: fr.companies.create })).not.toBeInTheDocument();
  });
});

describe('organisation forms', () => {
  it('creates a site with a country, a time zone and a currency chosen from reference lists', async () => {
    const calls = stubApi({
      'GET /companies': () => page([COMPANY]),
      'POST /sites': () => jsonResponse(SITE, 201),
      [`GET /sites/${SITE.id}`]: () => jsonResponse(SITE),
    });
    const { user, router } = renderApp('/organization/sites/new');

    await screen.findByRole('option', { name: 'ACME Congo' });
    await user.selectOptions(screen.getByLabelText(fr.fields.company), 'ACME Congo');
    await user.type(screen.getByLabelText(fr.fields.code), 'djeno');
    await user.type(screen.getByLabelText(fr.fields.name), 'Terminal de Djeno');
    await user.selectOptions(screen.getByLabelText(fr.fields.country), 'Congo-Brazzaville');
    await user.selectOptions(screen.getByLabelText(fr.fields.timeZone), 'Africa/Brazzaville');
    await user.selectOptions(screen.getByLabelText(fr.fields.currency), 'XAF');
    await user.click(screen.getByRole('button', { name: fr.save }));

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/organization/sites/${SITE.id}`),
    );
    const post = calls.find((call) => call.method === 'POST');
    expect(post?.idempotencyKey).toMatch(UUID);
    expect(post?.body).toEqual({
      id: expect.stringMatching(UUID),
      companyId: COMPANY.id,
      code: 'DJENO',
      name: 'Terminal de Djeno',
      countryCode: 'CG',
      timeZone: 'Africa/Brazzaville',
      currencyCode: 'XAF',
    });
  });

  it('shows when a site was created, in the time zone of that site', async () => {
    // 23:30 UTC on 13 November is already 14 November in Lubumbashi (UTC+2).
    const lubumbashi = {
      ...SITE,
      timeZone: 'Africa/Lubumbashi',
      createdAt: '2026-11-13T23:30:00.000Z',
    };
    stubApi({ [`GET /sites/${SITE.id}`]: () => jsonResponse(lubumbashi) });
    renderApp(`/organization/sites/${SITE.id}`);

    const line = await screen.findByText(/14\/11\/2026 01:30 UTC\+2/);
    expect(line.textContent?.replace(/[\u202f\u00a0]/g, ' ')).toContain(
      fr.createdAtHint.replace('{{zone}}', 'Africa/Lubumbashi'),
    );
  });

  it('retrying a creation after a lost answer reuses the same identifier and key: no duplicate', async () => {
    let attempts = 0;
    const calls = stubApi({
      'POST /companies': () => {
        attempts += 1;
        if (attempts === 1) throw new TypeError('Failed to fetch'); // the answer is lost
        return jsonResponse(COMPANY, 201);
      },
      [`GET /companies/${COMPANY.id}`]: () => jsonResponse(COMPANY),
    });
    const { user, router } = renderApp('/organization/companies/new');

    await user.type(await screen.findByLabelText(fr.fields.code), 'ACME-CG');
    await user.type(screen.getByLabelText(fr.fields.name), 'ACME Congo');
    await user.click(screen.getByRole('button', { name: fr.save }));
    expect(await screen.findByText(translations.fr.errors.network)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: fr.save }));

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/organization/companies/${COMPANY.id}`),
    );
    const posts = calls.filter((call) => call.method === 'POST');
    expect(posts).toHaveLength(2);
    expect(posts[1]?.idempotencyKey).toBe(posts[0]?.idempotencyKey);
    expect((posts[1]?.body as { id: string }).id).toBe((posts[0]?.body as { id: string }).id);
  });

  it('a different submission after a change gets a new key, but keeps the identifier', async () => {
    const calls = stubApi({ 'POST /companies': () => conflict('code_taken') });
    const { user } = renderApp('/organization/companies/new');

    await user.type(await screen.findByLabelText(fr.fields.code), 'ACME-CG');
    await user.type(screen.getByLabelText(fr.fields.name), 'ACME Congo');
    await user.click(screen.getByRole('button', { name: fr.save }));
    await screen.findByText(fr.errors.code_taken);
    await user.type(screen.getByLabelText(fr.fields.code), '2');
    await user.click(screen.getByRole('button', { name: fr.save }));

    await waitFor(() => expect(calls.filter((call) => call.method === 'POST')).toHaveLength(2));
    const [first, second] = calls.filter((call) => call.method === 'POST');
    expect(second?.idempotencyKey).not.toBe(first?.idempotencyKey);
    expect((second?.body as { id: string }).id).toBe((first?.body as { id: string }).id);
  });

  it('confirms a successful edit and allows a second edit with the new version', async () => {
    const calls = stubApi({
      [`GET /companies/${COMPANY.id}`]: () => jsonResponse(COMPANY),
      [`PATCH /companies/${COMPANY.id}`]: (call) =>
        jsonResponse({
          ...COMPANY,
          name: (call.body as { name: string }).name,
          version: (call.body as { version: number }).version + 1,
        }),
    });
    const { user } = renderApp(`/organization/companies/${COMPANY.id}`);

    const name = await screen.findByLabelText(fr.fields.name);
    await user.type(name, ' SA');
    await user.click(screen.getByRole('button', { name: fr.save }));
    expect(await screen.findByText(fr.saved)).toBeInTheDocument();

    await user.type(screen.getByLabelText(fr.fields.name), ' bis');
    await user.click(screen.getByRole('button', { name: fr.save }));
    await waitFor(() => expect(calls.filter((call) => call.method === 'PATCH')).toHaveLength(2));
    expect(calls.filter((call) => call.method === 'PATCH').map((call) => call.body)).toEqual([
      { name: 'ACME Congo SA', version: 2 },
      { name: 'ACME Congo SA bis', version: 3 },
    ]);
  });

  it('on a version conflict, offers to reload the record and shows what was saved meanwhile', async () => {
    let reads = 0;
    stubApi({
      [`GET /companies/${COMPANY.id}`]: () =>
        jsonResponse(
          (reads += 1) === 1 ? COMPANY : { ...COMPANY, name: 'Renamed by a colleague', version: 3 },
        ),
      [`PATCH /companies/${COMPANY.id}`]: () => conflict('stale_version'),
    });
    const { user } = renderApp(`/organization/companies/${COMPANY.id}`);

    const name = await screen.findByLabelText(fr.fields.name);
    await user.clear(name);
    await user.type(name, 'My edit');
    await user.click(screen.getByRole('button', { name: fr.save }));
    expect(await screen.findByText(fr.errors.stale_version)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: fr.reload }));

    await waitFor(() =>
      expect(screen.getByLabelText(fr.fields.name)).toHaveValue('Renamed by a colleague'),
    );
    expect(screen.queryByText(fr.errors.stale_version)).not.toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('points at every missing field before calling the API', async () => {
    const calls = stubApi({ 'GET /companies': () => page([COMPANY]) });
    const { user } = renderApp('/organization/sites/new');

    await user.click(await screen.findByRole('button', { name: fr.save }));

    expect(await screen.findByRole('alert')).toHaveTextContent(fr.invalid);
    for (const message of Object.values(fr.fieldErrors).filter(
      (text) => text !== fr.fieldErrors.siteId,
    )) {
      expect(screen.getByText(message)).toBeInTheDocument();
    }
    expect(screen.getByLabelText(fr.fields.country)).toHaveAttribute('aria-invalid', 'true');
    expect(calls.some((call) => call.method === 'POST')).toBe(false);
  });

  it('edits a record sending only what changed with the version, and explains a conflict', async () => {
    const calls = stubApi({
      [`GET /sites/${SITE.id}`]: () => jsonResponse(SITE),
      [`PATCH /sites/${SITE.id}`]: () => conflict('stale_version'),
    });
    const { user } = renderApp(`/organization/sites/${SITE.id}`);

    const name = await screen.findByLabelText(fr.fields.name);
    expect(name).toHaveValue('Terminal de Djeno');
    // The company is fixed at creation.
    expect(screen.getByLabelText(fr.fields.company)).toBeDisabled();
    expect(screen.getByLabelText(fr.fields.company)).toHaveValue('ACME Congo');
    // Nothing to save yet.
    expect(screen.getByRole('button', { name: fr.save })).toBeDisabled();

    await user.clear(name);
    await user.type(name, 'Terminal Djeno Nord');
    await user.click(screen.getByRole('button', { name: fr.save }));

    expect(await screen.findByText(fr.errors.stale_version)).toBeInTheDocument();
    expect(calls.find((call) => call.method === 'PATCH')?.body).toEqual({
      name: 'Terminal Djeno Nord',
      version: 4,
    });
  });

  it('explains a code already in use', async () => {
    stubApi({ 'POST /companies': () => conflict('code_taken') });
    const { user } = renderApp('/organization/companies/new');

    await user.type(await screen.findByLabelText(fr.fields.code), 'ACME-CG');
    await user.type(screen.getByLabelText(fr.fields.name), 'ACME bis');
    await user.click(screen.getByRole('button', { name: fr.save }));

    expect(await screen.findByText(fr.errors.code_taken)).toBeInTheDocument();
  });

  it('archives after confirmation, and explains why a parent with active children cannot be archived', async () => {
    const calls = stubApi({
      [`GET /companies/${COMPANY.id}`]: () => jsonResponse(COMPANY),
      [`POST /companies/${COMPANY.id}/archive`]: () => conflict('has_active_children'),
    });
    const { user } = renderApp(`/organization/companies/${COMPANY.id}`);

    await user.click(await screen.findByRole('button', { name: fr.archive }));
    expect(calls.some((call) => call.method === 'POST')).toBe(false);
    expect(
      screen.getByText(fr.archiveConfirm.replace('{{name}}', 'ACME Congo')),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: fr.archiveConfirmYes }));
    expect(await screen.findByText(fr.errors.has_active_children)).toBeInTheDocument();
  });

  it('an archived record is read-only and can be restored', async () => {
    const archived = { ...COMPANY, archivedAt: '2026-11-14T00:00:00.000Z', version: 3 };
    const calls = stubApi({
      [`GET /companies/${COMPANY.id}`]: () => jsonResponse(archived),
      [`POST /companies/${COMPANY.id}/restore`]: () => jsonResponse({ ...COMPANY, version: 4 }),
    });
    const { user } = renderApp(`/organization/companies/${COMPANY.id}`);

    expect(await screen.findByText(fr.archivedNotice)).toBeInTheDocument();
    expect(screen.getByLabelText(fr.fields.name)).toBeDisabled();
    expect(screen.queryByRole('button', { name: fr.save })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: fr.archive })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: fr.restore }));

    await waitFor(() => expect(screen.getByLabelText(fr.fields.name)).toBeEnabled());
    expect(calls.some((call) => call.path.endsWith('/restore'))).toBe(true);
    expect(screen.queryByText(fr.archivedNotice)).not.toBeInTheDocument();
  });

  it('a user who may only read sees the record without any action', async () => {
    stubApi({ [`GET /companies/${COMPANY.id}`]: () => jsonResponse(COMPANY) });
    renderApp(`/organization/companies/${COMPANY.id}`, READ_ONLY);

    expect(await screen.findByText(fr.readOnly)).toBeInTheDocument();
    expect(screen.getByLabelText(fr.fields.name)).toBeDisabled();
    expect(screen.queryByRole('button', { name: fr.save })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: fr.archive })).not.toBeInTheDocument();
  });

  it('opening the creation form without the right to manage shows "access denied"', async () => {
    const calls = stubApi({});
    renderApp('/organization/companies/new', READ_ONLY);
    expect(
      await screen.findByRole('heading', { level: 1, name: translations.fr.access.forbiddenTitle }),
    ).toBeInTheDocument();
    expect(calls).toEqual([]);
  });
});

describe('workflow rules of a site', () => {
  it('a manager of the whole tenant lets reporters close their own incidents, saved at once', async () => {
    const calls = stubApi({
      [`GET /sites/${SITE.id}`]: () => jsonResponse(SITE),
      [`PATCH /sites/${SITE.id}`]: (call) =>
        jsonResponse({ ...SITE, ...(call.body as object), version: SITE.version + 1 }),
    });
    const { user } = renderApp(`/organization/sites/${SITE.id}`);

    const box = await screen.findByRole('checkbox', { name: fr.sites.rules.selfClosure });
    expect(box).not.toBeChecked();
    expect(screen.getByText(fr.sites.rules.selfClosureHint)).toBeInTheDocument();
    await user.click(box);

    await waitFor(() => expect(box).toBeChecked());
    const patch = calls.find((call) => call.method === 'PATCH');
    expect(patch?.body).toEqual({ version: SITE.version, incidentSelfClosureAllowed: true });
    expect(patch?.idempotencyKey).toMatch(UUID);
  });

  it('a manager of some sites only sees the rule without changing it', async () => {
    stubApi({ [`GET /sites/${SITE.id}`]: () => jsonResponse(SITE) });
    renderApp(`/organization/sites/${SITE.id}`, {
      status: 'authenticated',
      identity: scopedIdentity([PERMISSIONS.ORGANIZATION_MANAGE], [PERMISSIONS.ORGANIZATION_READ]),
    });

    const box = await screen.findByRole('checkbox', { name: fr.sites.rules.selfClosure });
    expect(box).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: fr.sites.rules.selfApproval })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: fr.sites.rules.capaEvidence })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: fr.sites.rules.capaVerification })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: fr.sites.rules.auditOwnSite })).toBeDisabled();
    // Said once per rule.
    expect(screen.getAllByText(fr.sites.rules.tenantWideOnly)).toHaveLength(5);
  });

  it('a manager of the whole tenant lets the people of a site audit it (lot P3-09)', async () => {
    const calls = stubApi({
      [`GET /sites/${SITE.id}`]: () => jsonResponse(SITE),
      [`PATCH /sites/${SITE.id}`]: (call) =>
        jsonResponse({ ...SITE, ...(call.body as object), version: SITE.version + 1 }),
    });
    const { user } = renderApp(`/organization/sites/${SITE.id}`);

    const box = await screen.findByRole('checkbox', { name: fr.sites.rules.auditOwnSite });
    expect(box).not.toBeChecked();
    expect(screen.getByText(fr.sites.rules.auditOwnSiteHint)).toBeInTheDocument();
    await user.click(box);

    await waitFor(() => expect(box).toBeChecked());
    const patch = calls.find((call) => call.method === 'PATCH');
    expect(patch?.body).toEqual({ version: SITE.version, auditOwnSiteAllowed: true });
  });

  it('a manager of the whole tenant lifts the evidence and verification requirements of critical actions (lot P2-07)', async () => {
    const calls = stubApi({
      [`GET /sites/${SITE.id}`]: () => jsonResponse(SITE),
      [`PATCH /sites/${SITE.id}`]: (call) =>
        jsonResponse({ ...SITE, ...(call.body as object), version: SITE.version + 1 }),
    });
    const { user } = renderApp(`/organization/sites/${SITE.id}`);

    const evidence = await screen.findByRole('checkbox', { name: fr.sites.rules.capaEvidence });
    expect(screen.getByText(fr.sites.rules.capaEvidenceHint)).toBeInTheDocument();
    await user.click(evidence);
    await waitFor(() => expect(evidence).toBeChecked());

    const verification = screen.getByRole('checkbox', { name: fr.sites.rules.capaVerification });
    await user.click(verification);
    await waitFor(() => expect(verification).toBeChecked());

    const patches = calls.filter((call) => call.method === 'PATCH').map((call) => call.body);
    expect(patches).toEqual([
      { version: SITE.version, capaClosureWithoutEvidenceAllowed: true },
      { version: SITE.version + 1, capaClosureWithoutVerificationAllowed: true },
    ]);
  });

  it('a manager of the whole tenant lets a team approve its own investigation (lot P2-05)', async () => {
    const calls = stubApi({
      [`GET /sites/${SITE.id}`]: () => jsonResponse(SITE),
      [`PATCH /sites/${SITE.id}`]: (call) =>
        jsonResponse({ ...SITE, ...(call.body as object), version: SITE.version + 1 }),
    });
    const { user } = renderApp(`/organization/sites/${SITE.id}`);

    const box = await screen.findByRole('checkbox', { name: fr.sites.rules.selfApproval });
    expect(box).not.toBeChecked();
    expect(screen.getByText(fr.sites.rules.selfApprovalHint)).toBeInTheDocument();
    await user.click(box);

    await waitFor(() => expect(box).toBeChecked());
    const patch = calls.find((call) => call.method === 'PATCH');
    expect(patch?.body).toEqual({ version: SITE.version, investigationSelfApprovalAllowed: true });
    // The other rule is left as it was.
    expect(screen.getByRole('checkbox', { name: fr.sites.rules.selfClosure })).not.toBeChecked();
  });
});

describe('unsaved changes', () => {
  const handlers = {
    [`GET /companies/${COMPANY.id}`]: () => jsonResponse(COMPANY),
    'GET /companies': () => page([COMPANY]),
  };

  it('asks before leaving a form with unsaved input, and stays on request', async () => {
    stubApi(handlers);
    const { user, router } = renderApp(`/organization/companies/${COMPANY.id}`);

    await user.type(await screen.findByLabelText(fr.fields.name), ' SA');
    await user.click(screen.getByRole('link', { name: fr.companies.back }));

    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent(frCommon.unsaved.title);
    expect(router.state.location.pathname).toBe(`/organization/companies/${COMPANY.id}`);

    await user.click(within(dialog).getByRole('button', { name: frCommon.unsaved.stay }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.getByLabelText(fr.fields.name)).toHaveValue('ACME Congo SA');
  });

  it('leaves when the user confirms', async () => {
    stubApi(handlers);
    const { user, router } = renderApp(`/organization/companies/${COMPANY.id}`);

    await user.type(await screen.findByLabelText(fr.fields.name), ' SA');
    await user.click(screen.getByRole('link', { name: fr.companies.back }));
    await user.click(await screen.findByRole('button', { name: frCommon.unsaved.leave }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/organization/companies'));
  });

  it('does not ask when nothing was changed', async () => {
    stubApi(handlers);
    const { user, router } = renderApp(`/organization/companies/${COMPANY.id}`);

    await screen.findByLabelText(fr.fields.name);
    await user.click(screen.getByRole('link', { name: fr.companies.back }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/organization/companies'));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('warns the browser before a reload or a tab close only while there is unsaved input', async () => {
    stubApi(handlers);
    const { user } = renderApp(`/organization/companies/${COMPANY.id}`);
    const name = await screen.findByLabelText(fr.fields.name);

    const fire = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(fire()).toBe(false);
    await user.type(name, ' SA');
    expect(fire()).toBe(true);
  });
});
