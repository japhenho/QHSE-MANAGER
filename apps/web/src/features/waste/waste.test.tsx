import {
  PERMISSIONS,
  type WasteLotSummary,
  type WasteLotView,
  type WasteTypeView,
} from '@qhse/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { identityWith, jsonResponse, renderApp, scopedIdentity } from '../../test/render-app';
import { formatWasteQuantity } from './format';

const fr = translations.fr;
const tr = fr.waste;
const LOT = '0193a000-0000-7000-8000-000000000d01';
const TYPE = '0193a000-0000-7000-8000-000000000d11';
const OIL = '0193a000-0000-7000-8000-000000000d12';
const SITE = '0193a000-0000-7000-8000-0000000000e1';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ME = { id: '0193a000-0000-7000-8000-000000000011', email: 'demo.qhse@example.test' };

const DJENO = {
  id: SITE,
  name: 'DÉMO Terminal Djeno',
  companyName: 'DÉMO Société',
  timeZone: 'Africa/Brazzaville',
};

/** Invented type and routes (D-18): no regulatory nomenclature. */
function wasteType(overrides: Partial<WasteTypeView> = {}): WasteTypeView {
  return {
    id: TYPE,
    code: 'DEMO_RAGS',
    labels: { fr: 'DÉMO Chiffons souillés', en: 'DEMO Soiled rags' },
    hazardous: true,
    unit: 'KG',
    routes: [{ code: 'DEMO_ROUTE_A', labels: { fr: 'DÉMO Filière A', en: 'DEMO Route A' } }],
    version: 1,
    createdAt: '2026-12-01T09:00:00.000Z',
    archivedAt: null,
    ...overrides,
  };
}
const OIL_TYPE = wasteType({
  id: OIL,
  code: 'DEMO_OIL',
  labels: { fr: 'DÉMO Huiles usagées', en: 'DEMO Used oil' },
  unit: 'L',
});

const SUMMARY: WasteLotSummary = {
  id: LOT,
  number: 'DEC-0001',
  site: DJENO,
  type: {
    id: TYPE,
    code: 'DEMO_RAGS',
    labels: wasteType().labels,
    hazardous: true,
    unit: 'KG',
  },
  quantity: '12.5',
  producedOn: '2026-12-08',
  storageLocation: 'DÉMO Aire de stockage 1',
  status: 'IN_STOCK',
  manifest: null,
};

function lot(overrides: Partial<WasteLotView> = {}): WasteLotView {
  return {
    ...SUMMARY,
    notes: null,
    statusReason: null,
    statusChangedAt: null,
    createdAt: '2026-12-08T09:00:00.000Z',
    createdBy: ME,
    version: 1,
    canManage: true,
    availableActions: ['cancel'],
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
    'GET /waste-types': () => jsonResponse({ items: [OIL_TYPE, wasteType()], canManage: true }),
    'GET /waste-lots': () => page([SUMMARY]),
    'GET /waste-lots/stock': () =>
      jsonResponse({
        items: [
          {
            site: DJENO,
            type: SUMMARY.type,
            quantity: '1250.5',
            lotCount: 2,
            oldestProducedOn: '2026-12-01',
          },
        ],
      }),
    'GET /waste-lots/options': () =>
      jsonResponse({ sites: [DJENO], types: [OIL_TYPE, wasteType()] }),
    [`GET /waste-lots/${LOT}`]: () => jsonResponse(lot()),
    [`GET /waste-lots/${LOT}/history`]: () =>
      jsonResponse([
        {
          id: '0193a000-0000-7000-8000-000000000d51',
          occurredAt: '2026-12-08T09:00:00.000Z',
          action: 'waste_lot.created',
          actorEmail: ME.email,
          fromStatus: null,
          toStatus: null,
          reason: null,
          changes: [],
        },
        {
          id: '0193a000-0000-7000-8000-000000000d52',
          occurredAt: '2026-12-08T10:00:00.000Z',
          action: 'waste_lot.corrected',
          actorEmail: ME.email,
          fromStatus: 'IN_STOCK',
          toStatus: 'IN_STOCK',
          reason: 'DÉMO Nouvelle pesée',
          changes: ['quantity', 'storageLocation'],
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

/** A label exactly, a required mark allowed after it. */
const exact = (text: string) => new RegExp(`^${text}\\s*\\*?$`);

const TYPE_MANAGER = identityWith([PERMISSIONS.WASTE_TYPE_MANAGE]);
const MANAGER = identityWith([PERMISSIONS.WASTE_READ, PERMISSIONS.WASTE_MANAGE]);
const READER = scopedIdentity([PERMISSIONS.WASTE_READ]);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Waste quantities', () => {
  it('are shown exactly, in the reader’s language, never rounded', () => {
    expect(formatWasteQuantity('12.5', 'en')).toBe('12.5');
    expect(formatWasteQuantity('12.5', 'fr')).toBe('12,5');
    expect(formatWasteQuantity('0.001', 'fr')).toBe('0,001');
    expect(formatWasteQuantity('1250', 'en')).toBe('1,250');
    expect(formatWasteQuantity('999999999999999.999', 'en')).toBe('999,999,999,999,999.999');
  });
});

describe('Waste types', () => {
  it('lists the types with unit, hazard and routes, and adds one with two routes', async () => {
    const calls = stubApi({
      'POST /waste-types': (call) =>
        jsonResponse(
          wasteType({ id: (call.body as { id: string }).id, code: 'DEMO_SLUDGE', unit: 'M3' }),
          201,
        ),
    });
    const { user } = renderApp('/waste-types', { status: 'authenticated', identity: TYPE_MANAGER });

    const row = (await screen.findByText('DEMO_RAGS')).closest('tr') as HTMLElement;
    expect(row).toHaveTextContent('DÉMO Chiffons souillés');
    expect(row).toHaveTextContent('DEMO_ROUTE_A');
    expect(within(row).getByText(tr.hazardous)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: fr.nav.wasteTypes })).toBeInTheDocument();

    await user.type(screen.getByLabelText(exact(tr.types.fields.code)), 'demo_sludge');
    await user.selectOptions(screen.getByLabelText(new RegExp(tr.types.fields.unit)), 'M3');
    await user.type(screen.getByLabelText(new RegExp(tr.types.fields.labelFr)), 'DÉMO Boues');
    await user.type(screen.getByLabelText(new RegExp(tr.types.fields.labelEn)), 'DEMO Sludge');
    const routeField = (key: 'routeCode' | 'routeFr' | 'routeEn', index: number) =>
      screen.getByLabelText(new RegExp(tr.types.fields[key].replace('{{index}}', String(index))));
    await user.type(routeField('routeCode', 1), 'demo_route_a');
    await user.type(routeField('routeFr', 1), 'DÉMO Filière A');
    await user.type(routeField('routeEn', 1), 'DEMO Route A');
    await user.click(screen.getByRole('button', { name: tr.types.fields.addRoute }));
    await user.type(routeField('routeCode', 2), 'DEMO_ROUTE_B');
    await user.type(routeField('routeFr', 2), 'DÉMO Filière B');
    await user.type(routeField('routeEn', 2), 'DEMO Route B');
    await user.click(screen.getByRole('button', { name: tr.types.create }));

    expect(await screen.findByText('Type DEMO_SLUDGE ajouté.')).toBeInTheDocument();
    const post = calls.find((call) => call.call === 'POST /waste-types');
    expect(post?.body).toEqual({
      id: expect.stringMatching(UUID),
      code: 'DEMO_SLUDGE',
      labels: { fr: 'DÉMO Boues', en: 'DEMO Sludge' },
      hazardous: false,
      unit: 'M3',
      routes: [
        { code: 'DEMO_ROUTE_A', labels: { fr: 'DÉMO Filière A', en: 'DEMO Route A' } },
        { code: 'DEMO_ROUTE_B', labels: { fr: 'DÉMO Filière B', en: 'DEMO Route B' } },
      ],
    });
    expect(post?.idempotencyKey).toBeTruthy();
  });

  it('changes labels and routes only, and explains a code already taken', async () => {
    const calls = stubApi({
      [`PATCH /waste-types/${TYPE}`]: () => jsonResponse(wasteType({ version: 2 })),
      'POST /waste-types': () => apiError(409, 'CONFLICT', 'type_code_taken'),
    });
    const { user } = renderApp('/waste-types', { status: 'authenticated', identity: TYPE_MANAGER });
    await user.click(
      await screen.findByRole('button', { name: tr.types.edit.replace('{{code}}', 'DEMO_RAGS') }),
    );
    expect(screen.getByLabelText(exact(tr.types.fields.code))).toBeDisabled();
    expect(screen.getByLabelText(new RegExp(tr.types.fields.unit))).toBeDisabled();
    expect(
      screen.getByRole('checkbox', { name: new RegExp(tr.types.fields.hazardous) }),
    ).toBeDisabled();
    const routeFr = screen.getByLabelText(
      new RegExp(tr.types.fields.routeFr.replace('{{index}}', '1')),
    );
    await user.clear(routeFr);
    await user.type(routeFr, 'DÉMO Filière A révisée');
    await user.click(screen.getByRole('button', { name: tr.types.save }));
    expect(await screen.findByText('Type DEMO_RAGS enregistré.')).toBeInTheDocument();
    expect(calls.find((call) => call.call.startsWith('PATCH'))?.body).toEqual({
      version: 1,
      labels: { fr: 'DÉMO Chiffons souillés', en: 'DEMO Soiled rags' },
      routes: [
        { code: 'DEMO_ROUTE_A', labels: { fr: 'DÉMO Filière A révisée', en: 'DEMO Route A' } },
      ],
    });

    await user.type(screen.getByLabelText(exact(tr.types.fields.code)), 'DEMO_RAGS');
    await user.selectOptions(screen.getByLabelText(new RegExp(tr.types.fields.unit)), 'KG');
    await user.type(screen.getByLabelText(new RegExp(tr.types.fields.labelFr)), 'DÉMO x');
    await user.type(screen.getByLabelText(new RegExp(tr.types.fields.labelEn)), 'DEMO x');
    await user.type(
      screen.getByLabelText(new RegExp(tr.types.fields.routeCode.replace('{{index}}', '1'))),
      'DEMO_X',
    );
    await user.type(
      screen.getByLabelText(new RegExp(tr.types.fields.routeFr.replace('{{index}}', '1'))),
      'DÉMO x',
    );
    await user.type(
      screen.getByLabelText(new RegExp(tr.types.fields.routeEn.replace('{{index}}', '1'))),
      'DEMO x',
    );
    await user.click(screen.getByRole('button', { name: tr.types.create }));
    expect(await screen.findByText(tr.errors.type_code_taken)).toBeInTheDocument();
  });
});

describe('Waste register', () => {
  it('shows the stock and the lots; a reader records nothing and filters by type', async () => {
    const calls = stubApi();
    const { user } = renderApp('/waste', { status: 'authenticated', identity: READER });
    const row = (await screen.findByRole('link', { name: 'DEC-0001' })).closest(
      'tr',
    ) as HTMLElement;
    expect(row).toHaveTextContent('12,5 kg');
    expect(row).toHaveTextContent('DÉMO Aire de stockage 1');
    expect(within(row).getByText(tr.statuses.IN_STOCK)).toBeInTheDocument();
    const stock = screen.getByRole('table', { name: tr.stock.title });
    expect(await within(stock).findByText(/^1\s250,5 kg$/u)).toBeInTheDocument();
    expect(within(stock).getByText(tr.hazardous)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: fr.nav.waste })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: tr.record.open })).toBeNull();

    await user.selectOptions(screen.getByLabelText(tr.list.filterType), OIL);
    await waitFor(() =>
      expect(calls.some((call) => call.query.includes(`typeId=${OIL}`))).toBe(true),
    );
  });

  it('records a lot: required fields, an exact positive quantity, never a future day', async () => {
    const calls = stubApi({ 'POST /waste-lots': () => jsonResponse(lot(), 201) });
    const { user } = renderApp('/waste', { status: 'authenticated', identity: MANAGER });
    await user.click(await screen.findByRole('button', { name: tr.record.open }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: tr.record.open }));
    expect(within(dialog).getAllByText(tr.fields.required).length).toBeGreaterThan(0);

    await waitFor(() =>
      expect(within(dialog).getByLabelText(new RegExp(tr.fields.site))).toBeEnabled(),
    );
    await user.selectOptions(within(dialog).getByLabelText(new RegExp(tr.fields.site)), SITE);
    await user.selectOptions(within(dialog).getByLabelText(new RegExp(tr.fields.type)), TYPE);
    const quantity = within(dialog).getByLabelText(new RegExp(tr.fields.quantity));
    await user.type(quantity, '0');
    await user.type(within(dialog).getByLabelText(new RegExp(tr.fields.producedOn)), '2999-01-01');
    await user.type(
      within(dialog).getByLabelText(new RegExp(tr.fields.storageLocation)),
      'DÉMO Aire de stockage 1',
    );
    await user.click(within(dialog).getByRole('button', { name: tr.record.open }));
    expect(within(dialog).getByText(tr.fields.quantityInvalid)).toBeInTheDocument();
    expect(within(dialog).getByText(tr.errors.future_date)).toBeInTheDocument();
    expect(calls.some((call) => call.call === 'POST /waste-lots')).toBe(false);

    await user.clear(quantity);
    await user.type(quantity, '12,5');
    const day = within(dialog).getByLabelText(new RegExp(tr.fields.producedOn));
    await user.clear(day);
    await user.type(day, '2026-12-08');
    await user.click(within(dialog).getByRole('button', { name: tr.record.open }));

    expect(await screen.findByRole('heading', { name: 'Lot DEC-0001' })).toBeInTheDocument();
    expect(calls.find((call) => call.call === 'POST /waste-lots')?.body).toEqual({
      id: expect.stringMatching(UUID),
      siteId: SITE,
      typeId: TYPE,
      quantity: '12.5',
      producedOn: '2026-12-08',
      storageLocation: 'DÉMO Aire de stockage 1',
      notes: null,
    });
  });
});

describe('Waste lot page', () => {
  it('corrects only what changed, with a reason, and shows the corrections in the history', async () => {
    const calls = stubApi({
      [`PATCH /waste-lots/${LOT}`]: () => jsonResponse(lot({ quantity: '11', version: 2 })),
    });
    const { user } = renderApp(`/waste/${LOT}`, { status: 'authenticated', identity: MANAGER });
    expect(await screen.findByRole('heading', { name: 'Lot DEC-0001' })).toBeInTheDocument();
    expect(await screen.findByText(tr.history.corrected)).toBeInTheDocument();
    expect(
      screen.getByText(tr.history.changes.replace('{{fields}}', 'quantité, lieu de stockage')),
    ).toBeInTheDocument();
    expect(
      screen.getByText(tr.history.reason.replace('{{reason}}', 'DÉMO Nouvelle pesée')),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: tr.correct.open }));
    const dialog = await screen.findByRole('dialog');
    const quantity = within(dialog).getByLabelText(new RegExp(tr.fields.quantity));
    await user.clear(quantity);
    await user.type(quantity, '11');
    await user.click(within(dialog).getByRole('button', { name: tr.correct.open }));
    expect(within(dialog).getByText(tr.correct.reasonMissing)).toBeInTheDocument();
    await user.type(
      within(dialog).getByLabelText(new RegExp(tr.correct.reason)),
      'DÉMO Pesée contrôlée',
    );
    await user.click(within(dialog).getByRole('button', { name: tr.correct.open }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls.find((call) => call.call === `PATCH /waste-lots/${LOT}`)?.body).toEqual({
      version: 1,
      reason: 'DÉMO Pesée contrôlée',
      quantity: '11',
    });
  });

  it('cancels a lot with a reason; cancelled, it offers nothing more', async () => {
    const calls = stubApi({
      [`POST /waste-lots/${LOT}/transitions`]: () =>
        jsonResponse(
          lot({
            status: 'CANCELLED',
            statusReason: 'DÉMO Saisie en double',
            statusChangedAt: '2026-12-09T09:00:00.000Z',
            version: 2,
            availableActions: [],
          }),
        ),
    });
    const { user } = renderApp(`/waste/${LOT}`, { status: 'authenticated', identity: MANAGER });
    await user.click(await screen.findByRole('button', { name: tr.actions.cancel.label }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: tr.actions.cancel.confirm }));
    expect(within(dialog).getByText(tr.actions.reasonMissing)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(tr.actions.reason), 'DÉMO Saisie en double');
    await user.click(within(dialog).getByRole('button', { name: tr.actions.cancel.confirm }));

    expect(await screen.findByText(tr.page.frozen)).toBeInTheDocument();
    expect(screen.getByText('DÉMO Saisie en double')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: tr.correct.open })).toBeNull();
    expect(screen.queryByRole('button', { name: tr.actions.cancel.label })).toBeNull();
    expect(calls.find((call) => call.call.startsWith('POST'))?.body).toEqual({
      action: 'cancel',
      version: 1,
      reason: 'DÉMO Saisie en double',
    });
  });

  it('a reader sees the lot without correcting or cancelling it', async () => {
    stubApi({
      [`GET /waste-lots/${LOT}`]: () =>
        jsonResponse(lot({ canManage: false, availableActions: [] })),
    });
    renderApp(`/waste/${LOT}`, { status: 'authenticated', identity: READER });
    expect(await screen.findByRole('heading', { name: 'Lot DEC-0001' })).toBeInTheDocument();
    expect(screen.getByText('12,5 kg')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: tr.correct.open })).toBeNull();
    expect(screen.queryByRole('button', { name: tr.actions.cancel.label })).toBeNull();
  });
});
