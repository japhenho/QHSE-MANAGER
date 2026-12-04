import {
  type ClassificationValueView,
  PERMISSIONS,
  type ResolvedClassificationValue,
} from '@qhse/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { identityWith, jsonResponse, renderApp, scopedIdentity } from '../../test/render-app';

const fr = translations.fr;
const SITE = '0193a000-0000-7000-8000-0000000000e1';

function value(overrides: Partial<ClassificationValueView>): ClassificationValueView {
  return {
    id: '0193a000-0000-7000-8000-000000000101',
    kind: 'EVENT_TYPE',
    code: 'NEAR_MISS',
    labels: { fr: 'DÉMO Presque-accident', en: 'DEMO Near miss' },
    rank: 2,
    siteId: null,
    siteName: null,
    active: true,
    version: 1,
    createdAt: '2026-12-01T09:00:00.000Z',
    updatedAt: '2026-12-01T09:00:00.000Z',
    deactivatedAt: null,
    ...overrides,
  };
}

const TENANT_VALUE = value({});
const SITE_VALUE = value({
  id: '0193a000-0000-7000-8000-000000000102',
  labels: { fr: 'DÉMO Quasi-accident terminal', en: 'DEMO Terminal near miss' },
  siteId: SITE,
  siteName: 'Terminal Djeno',
});
const RESOLVED: ResolvedClassificationValue[] = [
  {
    id: SITE_VALUE.id,
    kind: 'EVENT_TYPE',
    code: 'NEAR_MISS',
    labels: SITE_VALUE.labels,
    rank: 2,
    origin: 'site',
  },
  {
    id: '0193a000-0000-7000-8000-000000000103',
    kind: 'SEVERITY',
    code: 'MAJOR',
    labels: { fr: 'DÉMO Majeure', en: 'DEMO Major' },
    rank: 4,
    origin: 'tenant',
  },
];

const page = <T,>(items: T[]) =>
  jsonResponse({ items, page: 1, pageSize: 25, total: items.length });
const apiError = (status: number, code: string, reason?: string) =>
  jsonResponse(
    { code, message: 'developer message', ...(reason ? { details: { reason } } : {}) },
    status,
  );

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
    'GET /incident-classification/values': () => page([TENANT_VALUE, SITE_VALUE]),
    [`GET /incident-classification/values/${TENANT_VALUE.id}`]: () => jsonResponse(TENANT_VALUE),
    'GET /incident-classification/resolved': ({ search }) =>
      jsonResponse(search.includes(SITE) ? RESOLVED : RESOLVED.slice(1)),
    'GET /sites': () => page([{ id: SITE, name: 'Terminal Djeno' }]),
    'POST /incident-classification/values': ({ body }) =>
      jsonResponse({ ...TENANT_VALUE, ...(body as object) }, 201),
    [`PATCH /incident-classification/values/${TENANT_VALUE.id}`]: ({ body }) =>
      jsonResponse({ ...TENANT_VALUE, ...(body as object), version: 2 }),
    [`POST /incident-classification/values/${TENANT_VALUE.id}/deactivate`]: () =>
      jsonResponse({ ...TENANT_VALUE, active: false, version: 2 }),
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

const MANAGER = identityWith([
  PERMISSIONS.INCIDENT_CLASSIFICATION_READ,
  PERMISSIONS.INCIDENT_CLASSIFICATION_MANAGE,
  PERMISSIONS.ORGANIZATION_READ,
]);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('incident classification list', () => {
  it('shows the tenant and site values, and what applies on a chosen site', async () => {
    stubApi();
    const { user } = renderApp('/incident-classification', {
      status: 'authenticated',
      identity: MANAGER,
    });

    const tenantRow = (await screen.findByRole('link', { name: 'DÉMO Presque-accident' })).closest(
      'tr',
    ) as HTMLElement;
    expect(tenantRow).toHaveTextContent(fr.incidentClassification.kinds.EVENT_TYPE);
    expect(tenantRow).toHaveTextContent('NEAR_MISS');
    expect(tenantRow).toHaveTextContent(fr.incidentClassification.wholeTenant);
    const siteRow = screen
      .getByRole('link', { name: 'DÉMO Quasi-accident terminal' })
      .closest('tr') as HTMLElement;
    expect(siteRow).toHaveTextContent('Terminal Djeno');
    expect(screen.getByRole('link', { name: fr.nav.incidentClassification })).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: fr.incidentClassification.create }),
    ).toBeInTheDocument();

    const resolvedTable = () =>
      screen.findByRole('table', { name: fr.incidentClassification.resolved.title });
    expect(await within(await resolvedTable()).findByText('DÉMO Majeure')).toBeInTheDocument();
    await user.selectOptions(
      await screen.findByLabelText(fr.incidentClassification.resolved.site),
      'Terminal Djeno',
    );
    const siteCell = await waitFor(async () =>
      within(await resolvedTable()).getByText('DÉMO Quasi-accident terminal'),
    );
    expect(siteCell.closest('tr')).toHaveTextContent(fr.incidentClassification.origin.site);
  });

  it('sends the filters to the server', async () => {
    const calls = stubApi();
    const { user } = renderApp('/incident-classification', {
      status: 'authenticated',
      identity: MANAGER,
    });
    await screen.findByRole('link', { name: 'DÉMO Presque-accident' });
    await user.selectOptions(
      screen.getByLabelText(fr.incidentClassification.filters.kind),
      fr.incidentClassification.kinds.SEVERITY,
    );
    await user.selectOptions(
      screen.getByLabelText(fr.incidentClassification.filters.status),
      fr.incidentClassification.filters.statuses.inactive,
    );
    await waitFor(() =>
      expect(
        calls.some(
          (entry) =>
            entry.call === 'GET /incident-classification/values' &&
            entry.search.includes('kind=SEVERITY') &&
            entry.search.includes('status=inactive'),
        ),
      ).toBe(true),
    );
  });

  it('is offered to a reader of one site, without creation nor the list of sites', async () => {
    stubApi({ 'GET /sites': () => apiError(403, 'FORBIDDEN') });
    renderApp('/incident-classification', {
      status: 'authenticated',
      identity: scopedIdentity([PERMISSIONS.INCIDENT_CLASSIFICATION_READ]),
    });
    expect(await screen.findByRole('link', { name: 'DÉMO Presque-accident' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: fr.nav.incidentClassification })).toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: fr.incidentClassification.create }),
    ).not.toBeInTheDocument();
    expect(await screen.findByText(fr.incidentClassification.sitesUnavailable)).toBeInTheDocument();
  });

  it('is refused without the permission', async () => {
    stubApi();
    renderApp('/incident-classification', {
      status: 'authenticated',
      identity: identityWith([PERMISSIONS.DOCUMENT_READ]),
    });
    expect(await screen.findByText(fr.access.forbiddenBody)).toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: fr.nav.incidentClassification }),
    ).not.toBeInTheDocument();
  });
});

describe('classification value creation', () => {
  it('validates before sending, then sends a client id and an idempotency key', async () => {
    const calls = stubApi();
    const { user, router } = renderApp('/incident-classification/new', {
      status: 'authenticated',
      identity: MANAGER,
    });
    const ic = fr.incidentClassification;

    await user.click(await screen.findByRole('button', { name: ic.createSave }));
    expect(await screen.findByText(ic.fieldErrors.kind)).toBeInTheDocument();
    expect(screen.getByText(ic.fieldErrors.code)).toBeInTheDocument();
    expect(screen.getByText(ic.fieldErrors.rank)).toBeInTheDocument();
    expect(screen.getAllByText(ic.fieldErrors.label)).toHaveLength(2);
    expect(calls.some((entry) => entry.call === 'POST /incident-classification/values')).toBe(
      false,
    );

    await user.selectOptions(screen.getByLabelText(ic.fields.kind), ic.kinds.EVENT_TYPE);
    await user.selectOptions(screen.getByLabelText(ic.fields.level), 'Terminal Djeno');
    await user.type(screen.getByLabelText(ic.fields.code), 'spill');
    await user.type(screen.getByLabelText(ic.fields.rank), '4');
    await user.type(screen.getByLabelText(ic.fields.labels.fr), ' DÉMO Déversement ');
    await user.type(screen.getByLabelText(ic.fields.labels.en), 'DEMO Spill');
    await user.click(screen.getByRole('button', { name: ic.createSave }));

    await waitFor(() =>
      expect(calls.some((entry) => entry.call === 'POST /incident-classification/values')).toBe(
        true,
      ),
    );
    const post = calls.find((entry) => entry.call === 'POST /incident-classification/values');
    expect(post?.body).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      kind: 'EVENT_TYPE',
      code: 'SPILL',
      labels: { fr: 'DÉMO Déversement', en: 'DEMO Spill' },
      rank: 4,
      siteId: SITE,
    });
    expect(post?.idempotencyKey).toBeTruthy();
    const { id } = post?.body as { id: string };
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/incident-classification/${id}`),
    );
  });

  it('explains a code already used at that level', async () => {
    stubApi({
      'POST /incident-classification/values': () => apiError(409, 'CONFLICT', 'code_taken'),
    });
    const { user } = renderApp('/incident-classification/new', {
      status: 'authenticated',
      identity: MANAGER,
    });
    const ic = fr.incidentClassification;
    await user.selectOptions(await screen.findByLabelText(ic.fields.kind), ic.kinds.SEVERITY);
    await user.type(screen.getByLabelText(ic.fields.code), 'MAJOR');
    await user.type(screen.getByLabelText(ic.fields.rank), '4');
    await user.type(screen.getByLabelText(ic.fields.labels.fr), 'DÉMO Majeure');
    await user.type(screen.getByLabelText(ic.fields.labels.en), 'DEMO Major');
    await user.click(screen.getByRole('button', { name: ic.createSave }));
    expect(await screen.findByText(ic.errors.code_taken)).toBeInTheDocument();
  });
});

describe('classification value page', () => {
  const path = `/incident-classification/${TENANT_VALUE.id}`;
  const ic = fr.incidentClassification;

  it('changes labels and rank only, with the version that was read', async () => {
    const calls = stubApi();
    const { user } = renderApp(path, { status: 'authenticated', identity: MANAGER });

    const rank = await screen.findByLabelText(ic.fields.rank);
    expect(screen.getByLabelText(ic.fields.code)).toBeDisabled();
    expect(screen.getByLabelText(ic.fields.kind)).toBeDisabled();
    expect(screen.getByLabelText(ic.fields.level)).toBeDisabled();
    await user.clear(rank);
    await user.type(rank, '3');
    await user.click(screen.getByRole('button', { name: ic.save }));

    expect(await screen.findByText(ic.saved)).toBeInTheDocument();
    const patch = calls.find((entry) => entry.call.startsWith('PATCH'));
    expect(patch?.body).toEqual({ version: 1, labels: TENANT_VALUE.labels, rank: 3 });
    expect(patch?.idempotencyKey).toBeTruthy();
  });

  it('offers to reload when someone else changed the value', async () => {
    stubApi({
      [`PATCH /incident-classification/values/${TENANT_VALUE.id}`]: () =>
        apiError(409, 'CONFLICT', 'stale_version'),
    });
    const { user } = renderApp(path, { status: 'authenticated', identity: MANAGER });
    await user.type(await screen.findByLabelText(ic.fields.labels.en), ' (field)');
    await user.click(screen.getByRole('button', { name: ic.save }));
    expect(await screen.findByText(ic.errors.stale_version)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: ic.reload })).toBeInTheDocument();
  });

  it('deactivates after confirmation; it is never deleted', async () => {
    const calls = stubApi();
    const { user } = renderApp(path, { status: 'authenticated', identity: MANAGER });
    await user.click(await screen.findByRole('button', { name: ic.deactivate }));
    const dialog = screen.getByRole('alertdialog', {
      name: ic.deactivateConfirm.replace('{{code}}', 'NEAR_MISS'),
    });
    await user.click(within(dialog).getByRole('button', { name: ic.deactivate }));

    expect(await screen.findByText(ic.inactiveNotice)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: ic.activate })).toBeInTheDocument();
    expect(calls.map((entry) => entry.call)).toContain(
      `POST /incident-classification/values/${TENANT_VALUE.id}/deactivate`,
    );
    expect(calls.some((entry) => entry.call.startsWith('DELETE'))).toBe(false);
  });

  it('is read-only for a reader', async () => {
    stubApi();
    renderApp(path, {
      status: 'authenticated',
      identity: identityWith([PERMISSIONS.INCIDENT_CLASSIFICATION_READ]),
    });
    expect(await screen.findByText(ic.readOnly)).toBeInTheDocument();
    expect(screen.getByLabelText(ic.fields.rank)).toBeDisabled();
    expect(screen.queryByRole('button', { name: ic.save })).not.toBeInTheDocument();
  });
});
