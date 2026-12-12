import { PERMISSIONS, type SpillSummary, type SpillView } from '@qhse/shared';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { identityWith, jsonResponse, renderApp, scopedIdentity } from '../../test/render-app';

const fr = translations.fr;
const tr = fr.spills;
const SPILL = '0193a000-0000-7000-8000-000000000f01';
const SITE = '0193a000-0000-7000-8000-0000000000e1';
const INCIDENT = '0193a000-0000-7000-8000-000000000f21';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ME = { id: '0193a000-0000-7000-8000-000000000011', email: 'demo.qhse@example.test' };

const DJENO = {
  id: SITE,
  name: 'DÉMO Terminal Djeno',
  companyName: 'DÉMO Société',
  timeZone: 'Africa/Brazzaville',
};

/** Invented product and quantities (D-18): no regulatory threshold. */
const SUMMARY: SpillSummary = {
  id: SPILL,
  number: 'DEV-0001',
  site: DJENO,
  occurredAt: '2026-12-08T08:30:00.000Z',
  occurredAtLocal: '2026-12-08T09:30',
  product: 'DÉMO Gazole',
  estimatedQuantity: '120.5',
  unit: 'L',
  media: ['SOIL', 'FRESHWATER'],
  recoveredQuantity: null,
  status: 'DECLARED',
  createdAt: '2026-12-08T09:00:00.000Z',
};

function spill(overrides: Partial<SpillView> = {}): SpillView {
  return {
    ...SUMMARY,
    location: 'DÉMO Aire de dépotage',
    description: null,
    containmentMeasures: null,
    cleanupMeasures: null,
    incident: null,
    incidentHidden: false,
    statusReason: null,
    statusChangedAt: null,
    createdBy: ME,
    version: 1,
    canManage: true,
    blockers: ['containment_measures_missing'],
    availableActions: [],
    actionable: true,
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
    'GET /spills': () => page([SUMMARY]),
    'GET /spills/options': () => jsonResponse({ sites: [DJENO] }),
    'GET /incidents': () =>
      page([
        { id: INCIDENT, number: 'INC-0007', title: 'DÉMO Fuite sur flexible', status: 'SUBMITTED' },
        { id: SPILL, number: 'INC-0008', title: 'DÉMO Brouillon', status: 'DRAFT' },
      ]),
    [`GET /spills/${SPILL}`]: () => jsonResponse(spill()),
    [`GET /spills/${SPILL}/photos`]: () => jsonResponse({ items: [], canAdd: true, limit: 20 }),
    [`GET /spills/${SPILL}/history`]: () =>
      jsonResponse([
        {
          id: '0193a000-0000-7000-8000-000000000f51',
          occurredAt: '2026-12-08T09:00:00.000Z',
          action: 'spill.declared',
          actorEmail: ME.email,
          fromStatus: null,
          toStatus: null,
          reason: null,
          changes: [],
        },
        {
          id: '0193a000-0000-7000-8000-000000000f52',
          occurredAt: '2026-12-08T10:00:00.000Z',
          action: 'spill.returned',
          actorEmail: ME.email,
          fromStatus: 'CONTAINED',
          toStatus: 'DECLARED',
          reason: 'DÉMO Fuite reprise',
          changes: [],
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

const MANAGER = identityWith([
  PERMISSIONS.SPILL_READ,
  PERMISSIONS.SPILL_REPORT,
  PERMISSIONS.SPILL_MANAGE,
  PERMISSIONS.INCIDENT_READ,
  PERMISSIONS.CAPA_READ,
  PERMISSIONS.CAPA_MANAGE,
]);
const READER = scopedIdentity([PERMISSIONS.SPILL_READ]);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Spill register', () => {
  it('lists the spills with exact quantities and media; a reader reports nothing and filters by medium', async () => {
    const calls = stubApi();
    const { user } = renderApp('/spills', { status: 'authenticated', identity: READER });
    const row = (await screen.findByRole('link', { name: 'DEV-0001' })).closest(
      'tr',
    ) as HTMLElement;
    expect(row).toHaveTextContent('120,5 L');
    expect(row).toHaveTextContent('Sol, Eau douce');
    expect(within(row).getByText(tr.statuses.DECLARED)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: fr.nav.spills })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: tr.report.open })).toBeNull();

    await user.selectOptions(screen.getByLabelText(tr.list.filterMedium), 'SEA');
    await waitFor(() => expect(calls.some((call) => call.query.includes('medium=SEA'))).toBe(true));
  });

  it('reports a spill: required fields, at least one medium, never in the future, a submitted incident of the site', async () => {
    const calls = stubApi({ 'POST /spills': () => jsonResponse(spill(), 201) });
    const { user } = renderApp('/spills', { status: 'authenticated', identity: MANAGER });
    await user.click(await screen.findByRole('button', { name: tr.report.open }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: tr.report.open }));
    expect(within(dialog).getAllByText(tr.fields.required).length).toBeGreaterThan(0);
    expect(within(dialog).getByText(tr.fields.mediaMissing)).toBeInTheDocument();

    await waitFor(() =>
      expect(within(dialog).getByLabelText(new RegExp(tr.fields.site))).toBeEnabled(),
    );
    await user.selectOptions(within(dialog).getByLabelText(new RegExp(tr.fields.site)), SITE);
    const when = within(dialog).getByLabelText(new RegExp(tr.fields.occurredAt));
    fireEvent.change(when, { target: { value: '2999-01-01T10:00' } });
    await user.type(within(dialog).getByLabelText(new RegExp(tr.fields.product)), 'DÉMO Gazole');
    await user.type(
      within(dialog).getByLabelText(new RegExp(tr.fields.estimatedQuantity)),
      '120,5',
    );
    await user.selectOptions(within(dialog).getByLabelText(new RegExp(tr.fields.unit)), 'L');
    await user.click(within(dialog).getByRole('checkbox', { name: tr.media.SOIL }));
    await user.click(within(dialog).getByRole('button', { name: tr.report.open }));
    expect(within(dialog).getByText(tr.errors.future_date)).toBeInTheDocument();
    expect(calls.some((call) => call.call === 'POST /spills')).toBe(false);

    fireEvent.change(when, { target: { value: '2026-12-08T09:30' } });
    // Drafts are never offered: only submitted incidents of the site.
    const incident = await within(dialog).findByRole('option', { name: /INC-0007/ });
    expect(within(dialog).queryByRole('option', { name: /INC-0008/ })).toBeNull();
    await user.selectOptions(
      within(dialog).getByLabelText(new RegExp(tr.fields.incident)),
      incident,
    );
    await user.click(within(dialog).getByRole('button', { name: tr.report.open }));
    await waitFor(() => expect(calls.some((call) => call.call === 'POST /spills')).toBe(true));
    const post = calls.find((call) => call.call === 'POST /spills');
    expect(post?.body).toEqual({
      id: expect.stringMatching(UUID),
      siteId: SITE,
      occurredAtLocal: '2026-12-08T09:30',
      product: 'DÉMO Gazole',
      estimatedQuantity: '120.5',
      unit: 'L',
      media: ['SOIL'],
      location: null,
      description: null,
      containmentMeasures: null,
      cleanupMeasures: null,
      recoveredQuantity: null,
      incidentId: INCIDENT,
    });
    expect(post?.idempotencyKey).toBeTruthy();
    expect(
      await screen.findByRole('heading', { name: tr.page.title.replace('{{number}}', 'DEV-0001') }),
    ).toBeInTheDocument();
  });
});

describe('Spill page', () => {
  it('shows the steps, what blocks the next one, the history with the reason; completes only the fields changed', async () => {
    const calls = stubApi({
      [`PATCH /spills/${SPILL}`]: () =>
        jsonResponse(
          spill({
            containmentMeasures: 'DÉMO Boudins absorbants',
            blockers: [],
            availableActions: ['contain'],
            version: 2,
          }),
        ),
    });
    const { user } = renderApp(`/spills/${SPILL}`, { status: 'authenticated', identity: MANAGER });
    const steps = await screen.findByRole('list', { name: tr.page.steps });
    expect(within(steps).getByText(`1. ${tr.statuses.DECLARED}`)).toHaveAttribute(
      'aria-current',
      'step',
    );
    expect(screen.getByText(tr.errors.containment_measures_missing)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: tr.actions.contain.label })).toBeNull();
    expect(await screen.findByText('Motif : DÉMO Fuite reprise')).toBeInTheDocument();
    expect(screen.getByText(tr.history.returned)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: tr.photos.title })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: tr.edit.open }));
    const dialog = await screen.findByRole('dialog');
    await user.type(
      within(dialog).getByLabelText(new RegExp(tr.fields.containmentMeasures)),
      'DÉMO Boudins absorbants',
    );
    await user.click(within(dialog).getByRole('button', { name: tr.edit.save }));
    await waitFor(() => expect(calls.some((call) => call.call.startsWith('PATCH'))).toBe(true));
    expect(calls.find((call) => call.call.startsWith('PATCH'))?.body).toEqual({
      version: 1,
      containmentMeasures: 'DÉMO Boudins absorbants',
    });
    expect(await screen.findByRole('button', { name: tr.actions.contain.label })).toBeEnabled();
  });

  it('sends a step back only with a reason, and explains a refusal by its code', async () => {
    const cleaned = spill({
      status: 'CLEANED',
      containmentMeasures: 'DÉMO Boudins',
      cleanupMeasures: 'DÉMO Terre excavée',
      blockers: ['recovered_quantity_missing'],
      availableActions: ['return'],
    });
    const calls = stubApi({
      [`GET /spills/${SPILL}`]: () => jsonResponse(cleaned),
      [`POST /spills/${SPILL}/transitions`]: () =>
        apiError(409, 'CONFLICT', 'transition_not_allowed'),
    });
    const { user } = renderApp(`/spills/${SPILL}`, { status: 'authenticated', identity: MANAGER });
    await user.click(await screen.findByRole('button', { name: tr.actions.return.label }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: tr.actions.return.confirm }));
    expect(within(dialog).getByText(tr.actions.reasonMissing)).toBeInTheDocument();
    expect(calls.some((call) => call.call.endsWith('/transitions'))).toBe(false);

    await user.type(within(dialog).getByLabelText(tr.actions.reason), 'DÉMO Nappe résiduelle');
    await user.click(within(dialog).getByRole('button', { name: tr.actions.return.confirm }));
    expect(await within(dialog).findByText(tr.errors.transition_not_allowed)).toBeInTheDocument();
    expect(calls.find((call) => call.call.endsWith('/transitions'))?.body).toEqual({
      action: 'return',
      version: 1,
      reason: 'DÉMO Nappe résiduelle',
    });
  });

  it('offers a corrective action until closed; closed, the spill is frozen; a hidden incident is only mentioned', async () => {
    stubApi({
      [`GET /spills/${SPILL}`]: () => jsonResponse(spill({ incidentHidden: true })),
    });
    const first = renderApp(`/spills/${SPILL}`, { status: 'authenticated', identity: MANAGER });
    const link = await screen.findByRole('link', { name: tr.createAction });
    expect(link).toHaveAttribute('href', `/capa/new?spillId=${SPILL}`);
    expect(screen.getByText(tr.page.incidentHidden)).toBeInTheDocument();
    first.unmount();

    stubApi({
      [`GET /spills/${SPILL}`]: () =>
        jsonResponse(
          spill({
            status: 'CLOSED',
            recoveredQuantity: '0',
            blockers: [],
            canManage: false,
            actionable: false,
            incident: { id: INCIDENT, number: 'INC-0007' },
          }),
        ),
      [`GET /spills/${SPILL}/photos`]: () => jsonResponse({ items: [], canAdd: false, limit: 20 }),
    });
    renderApp(`/spills/${SPILL}`, { status: 'authenticated', identity: MANAGER });
    expect(await screen.findByText(tr.page.frozen)).toBeInTheDocument();
    expect(screen.getByText('0 L')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'INC-0007' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: tr.createAction })).toBeNull();
    expect(screen.queryByRole('button', { name: tr.edit.open })).toBeNull();
  });
});
