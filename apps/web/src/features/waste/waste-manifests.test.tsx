import {
  PERMISSIONS,
  type WasteLotSummary,
  type WasteManifestSummary,
  type WasteManifestView,
  type WasteTypeView,
} from '@qhse/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { browser } from '../../lib/browser';
import { FakeXhr } from '../../test/fake-xhr';
import { identityWith, jsonResponse, renderApp, scopedIdentity } from '../../test/render-app';

const fr = translations.fr;
const tr = fr.wasteManifests;
const MANIFEST = '0193a000-0000-7000-8000-000000000f01';
const LOT = '0193a000-0000-7000-8000-000000000d01';
const FREE_LOT = '0193a000-0000-7000-8000-000000000d02';
const TYPE = '0193a000-0000-7000-8000-000000000d11';
const SITE = '0193a000-0000-7000-8000-0000000000e1';
const COLLECTOR = '0193a000-0000-7000-8000-000000000c01';
const RECEIPT = '0193a000-0000-7000-8000-000000000f21';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ME = { id: '0193a000-0000-7000-8000-000000000011', email: 'demo.qhse@example.test' };

const DJENO = {
  id: SITE,
  name: 'DÉMO Terminal Djeno',
  companyName: 'DÉMO Société',
  timeZone: 'Africa/Brazzaville',
};
/** Invented type and routes (D-18): no regulatory nomenclature. */
const TYPE_VIEW: WasteTypeView = {
  id: TYPE,
  code: 'DEMO_RAGS',
  labels: { fr: 'DÉMO Chiffons souillés', en: 'DEMO Soiled rags' },
  hazardous: true,
  unit: 'KG',
  routes: [
    { code: 'DEMO_ROUTE_A', labels: { fr: 'DÉMO Filière A', en: 'DEMO Route A' } },
    { code: 'DEMO_ROUTE_B', labels: { fr: 'DÉMO Filière B', en: 'DEMO Route B' } },
  ],
  version: 1,
  createdAt: '2026-12-01T09:00:00.000Z',
  archivedAt: null,
};
const TYPE_SUMMARY = {
  id: TYPE,
  code: 'DEMO_RAGS',
  labels: TYPE_VIEW.labels,
  hazardous: true,
  unit: 'KG' as const,
};
const COLLECTOR_REF = { id: COLLECTOR, number: 'STT-0001', name: 'DÉMO Collecte Services' };

function lotSummary(overrides: Partial<WasteLotSummary> = {}): WasteLotSummary {
  return {
    id: LOT,
    number: 'DEC-0001',
    site: DJENO,
    type: TYPE_SUMMARY,
    quantity: '12.5',
    producedOn: '2026-12-08',
    storageLocation: 'DÉMO Aire de stockage 1',
    status: 'IN_STOCK',
    manifest: { id: MANIFEST, number: 'ENL-0001', status: 'DRAFT' },
    ...overrides,
  };
}

const SUMMARY: WasteManifestSummary = {
  id: MANIFEST,
  number: 'ENL-0001',
  site: DJENO,
  type: TYPE_SUMMARY,
  collector: COLLECTOR_REF,
  status: 'DRAFT',
  lotCount: 1,
  quantity: '12.5',
  removedOn: null,
  receivedQuantity: null,
  createdAt: '2026-12-09T09:00:00.000Z',
};

function manifest(overrides: Partial<WasteManifestView> = {}): WasteManifestView {
  return {
    ...SUMMARY,
    carrier: 'DÉMO Transports',
    destination: 'DÉMO Centre de traitement',
    plannedRoute: { code: 'DEMO_ROUTE_A', labels: TYPE_VIEW.routes[0]?.labels ?? null },
    notes: null,
    lots: [lotSummary()],
    collectorStanding: { cleared: true, flags: [] },
    receivedOn: null,
    actualRoute: null,
    discrepancyReason: null,
    receiptFiles: [],
    statusReason: null,
    statusChangedAt: null,
    createdBy: ME,
    version: 1,
    canManage: true,
    blockers: [],
    availableActions: ['remove', 'cancel'],
    ...overrides,
  };
}

const REMOVED = manifest({
  status: 'REMOVED',
  removedOn: '2026-12-10',
  lots: [lotSummary({ status: 'REMOVED', manifest: { ...SUMMARY, status: 'REMOVED' } })],
  collectorStanding: null,
  statusChangedAt: '2026-12-10T09:00:00.000Z',
  version: 3,
  blockers: ['receipt_missing'],
  availableActions: [],
});

interface Call {
  call: string;
  query: string;
  body?: unknown;
  idempotencyKey?: string | null;
}
type Handler = (call: Call) => Response;

const page = <T,>(items: T[]) =>
  jsonResponse({ items, page: 1, pageSize: 25, total: items.length });

function stubApi(overrides: Record<string, Handler> = {}) {
  const calls: Call[] = [];
  const handlers: Record<string, Handler> = {
    'GET /waste-types': () => jsonResponse({ items: [TYPE_VIEW], canManage: false }),
    'GET /waste-manifests': () => page([SUMMARY]),
    'GET /waste-manifests/options': () =>
      jsonResponse({
        sites: [DJENO],
        types: [TYPE_VIEW],
        collectors: [{ ...COLLECTOR_REF, status: 'QUALIFIED' }],
      }),
    [`GET /waste-manifests/${MANIFEST}`]: () => jsonResponse(manifest()),
    [`GET /waste-manifests/${MANIFEST}/history`]: () =>
      jsonResponse([
        {
          id: '0193a000-0000-7000-8000-000000000f51',
          occurredAt: '2026-12-09T09:00:00.000Z',
          action: 'waste_manifest.created',
          actorEmail: ME.email,
          fromStatus: null,
          toStatus: null,
          reason: null,
        },
      ]),
    'GET /waste-lots': () =>
      page([lotSummary({ id: FREE_LOT, number: 'DEC-0002', quantity: '3', manifest: null })]),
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

const MANAGER = identityWith([PERMISSIONS.WASTE_READ, PERMISSIONS.WASTE_MANAGE]);
const READER = scopedIdentity([PERMISSIONS.WASTE_READ]);
const field = (dialog: HTMLElement, label: string) =>
  within(dialog).getByLabelText(new RegExp(`^${label}`));

beforeEach(() => {
  FakeXhr.attempts = [];
  vi.stubGlobal('XMLHttpRequest', FakeXhr);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Waste removals list', () => {
  it('lists the manifests; a reader prepares none and filters by status', async () => {
    const calls = stubApi();
    const { user } = renderApp('/waste-manifests', { status: 'authenticated', identity: READER });
    const row = (await screen.findByRole('link', { name: 'ENL-0001' })).closest(
      'tr',
    ) as HTMLElement;
    expect(row).toHaveTextContent('12,5 kg');
    expect(row).toHaveTextContent('DÉMO Collecte Services');
    expect(within(row).getByText(tr.statuses.DRAFT)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: fr.nav.wasteManifests })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: tr.create.open })).toBeNull();

    await user.selectOptions(screen.getByLabelText(tr.list.filterStatus), 'REMOVED');
    await waitFor(() =>
      expect(calls.some((call) => call.query.includes('status=REMOVED'))).toBe(true),
    );
  });

  it('prepares a draft with a collector of the register and a route of the type', async () => {
    const calls = stubApi({ 'POST /waste-manifests': () => jsonResponse(manifest(), 201) });
    const { user } = renderApp('/waste-manifests', {
      status: 'authenticated',
      identity: MANAGER,
    });
    await user.click(await screen.findByRole('button', { name: tr.create.open }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: tr.create.open }));
    expect(within(dialog).getAllByText(fr.waste.fields.required).length).toBeGreaterThan(0);

    await waitFor(() => expect(field(dialog, fr.waste.fields.site)).toBeEnabled());
    await user.selectOptions(field(dialog, fr.waste.fields.site), SITE);
    // No route before a type: the routes are those of the type.
    expect(field(dialog, tr.fields.plannedRoute)).toBeDisabled();
    await user.selectOptions(field(dialog, fr.waste.fields.type), TYPE);
    await user.selectOptions(field(dialog, tr.fields.collector), COLLECTOR);
    await user.type(field(dialog, tr.fields.carrier), 'DÉMO Transports');
    await user.type(field(dialog, tr.fields.destination), 'DÉMO Centre de traitement');
    await user.selectOptions(field(dialog, tr.fields.plannedRoute), 'DEMO_ROUTE_B');
    await user.click(within(dialog).getByRole('button', { name: tr.create.open }));

    expect(await screen.findByRole('heading', { name: 'Bordereau ENL-0001' })).toBeInTheDocument();
    const post = calls.find((call) => call.call === 'POST /waste-manifests');
    expect(post?.body).toEqual({
      id: expect.stringMatching(UUID),
      siteId: SITE,
      typeId: TYPE,
      collectorId: COLLECTOR,
      carrier: 'DÉMO Transports',
      destination: 'DÉMO Centre de traitement',
      plannedRouteCode: 'DEMO_ROUTE_B',
      notes: null,
    });
    expect(post?.idempotencyKey).toBeTruthy();
  });
});

describe('Waste manifest page', () => {
  it('chooses the lots among the free lots of the site and type, then records the removal', async () => {
    const calls = stubApi({
      [`PUT /waste-manifests/${MANIFEST}/lots`]: () =>
        jsonResponse(
          manifest({
            lots: [lotSummary(), lotSummary({ id: FREE_LOT, number: 'DEC-0002', quantity: '3' })],
            lotCount: 2,
            quantity: '15.5',
            version: 2,
          }),
        ),
      [`POST /waste-manifests/${MANIFEST}/transitions`]: () => jsonResponse(REMOVED),
    });
    const { user } = renderApp(`/waste-manifests/${MANIFEST}`, {
      status: 'authenticated',
      identity: MANAGER,
    });
    expect(await screen.findByText(tr.history.created)).toBeInTheDocument();
    expect(screen.getByText(fr.contractors.standing.cleared)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: tr.lots.edit }));
    const free = await screen.findByRole('checkbox', { name: /DEC-0002/ });
    expect(screen.getByRole('checkbox', { name: /DEC-0001/ })).toBeChecked();
    const query = calls.find((call) => call.call === 'GET /waste-lots')?.query ?? '';
    expect(query).toContain('unassigned=true');
    expect(query).toContain(`siteId=${SITE}`);
    expect(query).toContain(`typeId=${TYPE}`);
    await user.click(free);
    await user.click(screen.getByRole('button', { name: tr.lots.save }));
    expect(await screen.findByText(/15,5 kg/)).toBeInTheDocument();
    expect(calls.find((call) => call.call.endsWith('/lots'))?.body).toEqual({
      version: 1,
      lotIds: [LOT, FREE_LOT],
    });

    await user.click(screen.getByRole('button', { name: tr.actions.remove.label }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: tr.actions.remove.confirm }));
    expect(await screen.findByText(tr.blockers.receipt_missing)).toBeInTheDocument();
    expect(calls.find((call) => call.call.endsWith('/transitions'))?.body).toEqual({
      action: 'remove',
      version: 2,
    });
  });

  it('a gap between removed and received needs a reason before the receipt is sent', async () => {
    const calls = stubApi({
      [`GET /waste-manifests/${MANIFEST}`]: () => jsonResponse(REMOVED),
      [`PUT /waste-manifests/${MANIFEST}/receipt`]: () =>
        jsonResponse({
          ...REMOVED,
          receivedOn: '2026-12-10',
          receivedQuantity: '12',
          actualRoute: REMOVED.plannedRoute,
          discrepancyReason: 'DÉMO Égouttage',
          version: 4,
          blockers: [],
          availableActions: ['receive'],
        }),
    });
    const { user } = renderApp(`/waste-manifests/${MANIFEST}`, {
      status: 'authenticated',
      identity: MANAGER,
    });
    const card = (await screen.findByRole('heading', { name: tr.receipt.title })).closest(
      'section',
    ) as HTMLElement;
    await user.type(within(card).getByLabelText(new RegExp(tr.fields.receivedOn)), '2026-12-10');
    await user.type(within(card).getByLabelText(new RegExp(tr.fields.receivedQuantity)), '12');
    const reason = within(card).getByLabelText(new RegExp(tr.fields.discrepancyReason));
    await user.click(within(card).getByRole('button', { name: tr.receipt.save }));
    expect(within(card).getByText(fr.waste.fields.required)).toBeInTheDocument();
    expect(calls.some((call) => call.call.endsWith('/receipt'))).toBe(false);

    await user.type(reason, 'DÉMO Égouttage');
    await user.click(within(card).getByRole('button', { name: tr.receipt.save }));
    expect(
      await screen.findByRole('button', { name: tr.actions.receive.label }),
    ).toBeInTheDocument();
    expect(calls.find((call) => call.call.endsWith('/receipt'))?.body).toEqual({
      version: 3,
      receivedOn: '2026-12-10',
      receivedQuantity: '12',
      actualRouteCode: 'DEMO_ROUTE_A',
      discrepancyReason: 'DÉMO Égouttage',
    });
  });

  it('attaches a receipt file, opens it by a signed link, and closes the manifest', async () => {
    const received = manifest({
      ...REMOVED,
      status: 'RECEIVED',
      receivedOn: '2026-12-10',
      receivedQuantity: '12.5',
      actualRoute: REMOVED.plannedRoute,
      version: 5,
      blockers: ['receipt_file_required'],
      availableActions: [],
    });
    const withFile = {
      ...received,
      receiptFiles: [
        {
          id: RECEIPT,
          originalName: 'demo-reception.pdf',
          mediaType: 'application/pdf',
          sizeBytes: 2048,
          createdAt: '2026-12-10T12:00:00.000Z',
          createdBy: ME,
        },
      ],
      version: 6,
      blockers: [],
      availableActions: ['close' as const],
    };
    const calls = stubApi({
      [`GET /waste-manifests/${MANIFEST}`]: () => jsonResponse(received),
      [`POST /waste-manifests/${MANIFEST}/receipt-files/${RECEIPT}/download-link`]: () =>
        jsonResponse({ url: 'https://files.example.test/signed', expiresAt: '2026-12-10' }),
      [`POST /waste-manifests/${MANIFEST}/transitions`]: () =>
        jsonResponse({ ...withFile, status: 'CLOSED', availableActions: [] }),
    });
    const opened = vi.spyOn(browser, 'open').mockImplementation(() => undefined);
    const { user } = renderApp(`/waste-manifests/${MANIFEST}`, {
      status: 'authenticated',
      identity: MANAGER,
    });
    expect(await screen.findByText(tr.blockers.receipt_file_required)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: tr.receipt.title })).toBeNull();

    const file = new File(['%PDF-1.4'], 'demo-reception.pdf', { type: 'application/pdf' });
    await user.upload(screen.getByLabelText(tr.files.add), file);
    const attempt = FakeXhr.attempts[0] as FakeXhr;
    expect(attempt.url).toContain(`/waste-manifests/${MANIFEST}/receipt-files`);
    expect(attempt.form?.get('id')).toMatch(UUID);
    attempt.respond(201, withFile);

    await user.click(
      await screen.findByRole('button', {
        name: tr.files.download.replace('{{name}}', 'demo-reception.pdf'),
      }),
    );
    await waitFor(() => expect(opened).toHaveBeenCalledWith('https://files.example.test/signed'));

    await user.click(screen.getByRole('button', { name: tr.actions.close.label }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: tr.actions.close.confirm }));
    expect(await screen.findByText(tr.page.frozen.CLOSED)).toBeInTheDocument();
    expect(screen.queryByLabelText(tr.files.add)).toBeNull();
    expect(calls.find((call) => call.call.endsWith('/transitions'))?.body).toEqual({
      action: 'close',
      version: 6,
    });
  });

  it('cancels a draft only with a reason; a reader changes nothing', async () => {
    const calls = stubApi({
      [`POST /waste-manifests/${MANIFEST}/transitions`]: () =>
        jsonResponse(
          manifest({
            status: 'CANCELLED',
            statusReason: 'DÉMO Enlèvement reporté',
            version: 2,
            availableActions: [],
          }),
        ),
    });
    const { user } = renderApp(`/waste-manifests/${MANIFEST}`, {
      status: 'authenticated',
      identity: MANAGER,
    });
    await user.click(await screen.findByRole('button', { name: tr.actions.cancel.label }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: tr.actions.cancel.confirm }));
    expect(within(dialog).getByText(fr.waste.actions.reasonMissing)).toBeInTheDocument();
    await user.type(
      within(dialog).getByLabelText(fr.waste.actions.reason),
      'DÉMO Enlèvement reporté',
    );
    await user.click(within(dialog).getByRole('button', { name: tr.actions.cancel.confirm }));
    expect(await screen.findByText(tr.page.frozen.CANCELLED)).toBeInTheDocument();
    expect(calls.find((call) => call.call.endsWith('/transitions'))?.body).toEqual({
      action: 'cancel',
      version: 1,
      reason: 'DÉMO Enlèvement reporté',
    });
  });

  it('a reader sees the manifest without any action', async () => {
    stubApi({
      [`GET /waste-manifests/${MANIFEST}`]: () =>
        jsonResponse(manifest({ canManage: false, availableActions: [] })),
    });
    renderApp(`/waste-manifests/${MANIFEST}`, { status: 'authenticated', identity: READER });
    expect(await screen.findByRole('heading', { name: 'Bordereau ENL-0001' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: tr.form.open })).toBeNull();
    expect(screen.queryByRole('button', { name: tr.lots.edit })).toBeNull();
    expect(screen.queryByRole('button', { name: tr.actions.remove.label })).toBeNull();
  });
});

describe('Waste lot and its manifest', () => {
  it('a removed lot links to its manifest and changes no more', async () => {
    stubApi({
      [`GET /waste-lots/${LOT}`]: () =>
        jsonResponse({
          ...lotSummary({
            status: 'REMOVED',
            manifest: { id: MANIFEST, number: 'ENL-0001', status: 'REMOVED' },
          }),
          notes: null,
          statusReason: 'ENL-0001',
          statusChangedAt: '2026-12-10T09:00:00.000Z',
          createdAt: '2026-12-08T09:00:00.000Z',
          createdBy: ME,
          version: 2,
          canManage: true,
          availableActions: [],
        }),
      [`GET /waste-lots/${LOT}/history`]: () =>
        jsonResponse([
          {
            id: '0193a000-0000-7000-8000-000000000d53',
            occurredAt: '2026-12-10T09:00:00.000Z',
            action: 'waste_lot.removed',
            actorEmail: ME.email,
            fromStatus: 'IN_STOCK',
            toStatus: 'REMOVED',
            reason: 'ENL-0001',
            changes: [],
          },
        ]),
    });
    renderApp(`/waste/${LOT}`, { status: 'authenticated', identity: MANAGER });
    expect(
      await screen.findByText(fr.waste.page.removed.replace('{{number}}', 'ENL-0001'), {
        exact: false,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', {
        name: fr.waste.page.openManifest.replace('{{number}}', 'ENL-0001'),
      }),
    ).toHaveAttribute('href', `/waste-manifests/${MANIFEST}`);
    expect(await screen.findByText(fr.waste.history.removed)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: fr.waste.correct.open })).toBeNull();
  });
});
