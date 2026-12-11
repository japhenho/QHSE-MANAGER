import {
  type EquipmentCategoryView,
  type EquipmentSummary,
  type EquipmentView,
  PERMISSIONS,
} from '@qhse/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { identityWith, jsonResponse, renderApp, scopedIdentity } from '../../test/render-app';

const fr = translations.fr;
const tr = fr.equipment;
const EQUIPMENT = '0193a000-0000-7000-8000-000000000b01';
const CATEGORY = '0193a000-0000-7000-8000-000000000b11';
const SITE = '0193a000-0000-7000-8000-0000000000e1';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ME = { id: '0193a000-0000-7000-8000-000000000011', email: 'demo.qhse@example.test' };

const DJENO = {
  id: SITE,
  name: 'DÉMO Terminal Djeno',
  companyName: 'DÉMO Société',
  timeZone: 'Africa/Brazzaville',
};

function category(overrides: Partial<EquipmentCategoryView> = {}): EquipmentCategoryView {
  return {
    id: CATEGORY,
    code: 'FIRE_PUMP',
    labels: { fr: 'DÉMO Pompe incendie', en: 'DEMO Fire pump' },
    measuringInstrument: false,
    version: 1,
    createdAt: '2026-12-01T09:00:00.000Z',
    archivedAt: null,
    ...overrides,
  };
}

const SUMMARY: EquipmentSummary = {
  id: EQUIPMENT,
  number: 'EQP-0001',
  name: 'DÉMO Pompe incendie principale',
  site: DJENO,
  category: {
    id: CATEGORY,
    code: 'FIRE_PUMP',
    labels: category().labels,
    measuringInstrument: false,
  },
  criticality: 'CRITICAL',
  status: 'IN_SERVICE',
  location: 'DÉMO Local pompes',
};

function equipment(overrides: Partial<EquipmentView> = {}): EquipmentView {
  return {
    ...SUMMARY,
    manufacturer: null,
    model: null,
    serialNumber: 'DEMO-SN-001',
    statusReason: null,
    statusChangedAt: null,
    createdAt: '2026-12-01T09:00:00.000Z',
    createdBy: ME,
    version: 1,
    label: 'AdKPuCZdRdq0pQlapflzPA',
    canManage: true,
    availableActions: ['take_out_of_service', 'decommission'],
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
    'GET /equipment-categories': () => jsonResponse({ items: [category()], canManage: true }),
    'GET /equipment': () => page([SUMMARY]),
    'GET /equipment/options': () => jsonResponse({ sites: [DJENO], categories: [category()] }),
    [`GET /equipment/${EQUIPMENT}`]: () => jsonResponse(equipment()),
    [`GET /equipment/${EQUIPMENT}/checks`]: () =>
      jsonResponse({
        today: '2026-12-10',
        availability: { available: true, reasons: [] },
        plans: [],
        checks: [],
        canPlan: false,
        canRecord: false,
        checkTypes: [],
      }),
    [`GET /equipment/${EQUIPMENT}/history`]: () =>
      jsonResponse([
        {
          id: '0193a000-0000-7000-8000-000000000b51',
          occurredAt: '2026-12-01T09:00:00.000Z',
          action: 'equipment.created',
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

const CATEGORY_MANAGER = identityWith([PERMISSIONS.EQUIPMENT_CATEGORY_MANAGE]);
const MANAGER = identityWith([PERMISSIONS.EQUIPMENT_READ, PERMISSIONS.EQUIPMENT_MANAGE]);
const READER = scopedIdentity([PERMISSIONS.EQUIPMENT_READ]);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Equipment categories', () => {
  it('lists the categories and creates a measuring instrument', async () => {
    const calls = stubApi({
      'POST /equipment-categories': (call) =>
        jsonResponse(
          category({
            id: (call.body as { id: string }).id,
            code: 'GAS_DETECTOR',
            measuringInstrument: true,
          }),
          201,
        ),
    });
    const { user } = renderApp('/equipment-categories', {
      status: 'authenticated',
      identity: CATEGORY_MANAGER,
    });

    const row = (await screen.findByText('FIRE_PUMP')).closest('tr') as HTMLElement;
    expect(row).toHaveTextContent('DÉMO Pompe incendie');
    expect(row).toHaveTextContent(tr.categories.notMeasuring);
    expect(screen.getByRole('link', { name: fr.nav.equipmentCategories })).toBeInTheDocument();

    await user.type(screen.getByLabelText(new RegExp(tr.categories.fields.code)), 'gas_detector');
    await user.click(
      screen.getByRole('checkbox', { name: new RegExp(tr.categories.fields.measuring) }),
    );
    await user.type(
      screen.getByLabelText(new RegExp(tr.categories.fields.labelFr)),
      'DÉMO Détecteur de gaz',
    );
    await user.type(
      screen.getByLabelText(new RegExp(tr.categories.fields.labelEn)),
      'DEMO Gas detector',
    );
    await user.click(screen.getByRole('button', { name: tr.categories.create }));

    expect(await screen.findByText('Catégorie GAS_DETECTOR créée.')).toBeInTheDocument();
    const post = calls.find((call) => call.call === 'POST /equipment-categories');
    expect(post?.body).toEqual({
      id: expect.stringMatching(UUID),
      code: 'GAS_DETECTOR',
      labels: { fr: 'DÉMO Détecteur de gaz', en: 'DEMO Gas detector' },
      measuringInstrument: true,
    });
    expect(post?.idempotencyKey).toBeTruthy();
  });

  it('edits only the labels and explains a code already taken', async () => {
    const calls = stubApi({
      [`PATCH /equipment-categories/${CATEGORY}`]: () =>
        jsonResponse(category({ labels: { fr: 'DÉMO Pompe', en: 'DEMO Pump' }, version: 2 })),
      'POST /equipment-categories': () => apiError(409, 'CONFLICT', 'category_code_taken'),
    });
    const { user } = renderApp('/equipment-categories', {
      status: 'authenticated',
      identity: CATEGORY_MANAGER,
    });
    await user.click(
      await screen.findByRole('button', {
        name: tr.categories.edit.replace('{{code}}', 'FIRE_PUMP'),
      }),
    );
    expect(screen.getByLabelText(new RegExp(tr.categories.fields.code))).toBeDisabled();
    expect(
      screen.getByRole('checkbox', { name: new RegExp(tr.categories.fields.measuring) }),
    ).toBeDisabled();
    const labelFr = screen.getByLabelText(new RegExp(tr.categories.fields.labelFr));
    await user.clear(labelFr);
    await user.type(labelFr, 'DÉMO Pompe');
    const labelEn = screen.getByLabelText(new RegExp(tr.categories.fields.labelEn));
    await user.clear(labelEn);
    await user.type(labelEn, 'DEMO Pump');
    await user.click(screen.getByRole('button', { name: tr.categories.save }));
    expect(await screen.findByText('Catégorie FIRE_PUMP enregistrée.')).toBeInTheDocument();
    expect(calls.find((call) => call.call.startsWith('PATCH'))?.body).toEqual({
      version: 1,
      labels: { fr: 'DÉMO Pompe', en: 'DEMO Pump' },
    });

    await user.type(screen.getByLabelText(new RegExp(tr.categories.fields.code)), 'FIRE_PUMP');
    await user.type(screen.getByLabelText(new RegExp(tr.categories.fields.labelFr)), 'DÉMO x');
    await user.type(screen.getByLabelText(new RegExp(tr.categories.fields.labelEn)), 'DEMO x');
    await user.click(screen.getByRole('button', { name: tr.categories.create }));
    expect(await screen.findByText(tr.errors.category_code_taken)).toBeInTheDocument();
  });
});

describe('Equipment register', () => {
  it('lists the equipment; a reader does not register and filters by criticality', async () => {
    const calls = stubApi();
    const { user } = renderApp('/equipment', { status: 'authenticated', identity: READER });
    const row = (await screen.findByRole('link', { name: 'EQP-0001' })).closest(
      'tr',
    ) as HTMLElement;
    expect(row).toHaveTextContent('DÉMO Pompe incendie principale');
    expect(row).toHaveTextContent('DÉMO Local pompes');
    expect(within(row).getByText(tr.criticalities.CRITICAL)).toBeInTheDocument();
    expect(within(row).getByText(tr.statuses.IN_SERVICE)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: fr.nav.equipment })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: tr.register.open })).toBeNull();
    expect(screen.getByText(tr.list.decommissionedHidden)).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(tr.list.filterCriticality), 'CRITICAL');
    await waitFor(() =>
      expect(calls.some((call) => call.query.includes('criticality=CRITICAL'))).toBe(true),
    );
  });

  it('reads the status filter from the address', async () => {
    const calls = stubApi();
    renderApp('/equipment?status=OUT_OF_SERVICE', { status: 'authenticated', identity: READER });
    await screen.findByRole('link', { name: 'EQP-0001' });
    expect(screen.getByLabelText(tr.list.filterStatus)).toHaveValue('OUT_OF_SERVICE');
    expect(calls.find((call) => call.call === 'GET /equipment')?.query).toContain(
      'status=OUT_OF_SERVICE',
    );
  });

  it('registers equipment on a managed site and opens it', async () => {
    const calls = stubApi({ 'POST /equipment': () => jsonResponse(equipment(), 201) });
    const { user } = renderApp('/equipment', { status: 'authenticated', identity: MANAGER });
    await user.click(await screen.findByRole('button', { name: tr.register.open }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: tr.register.confirm }));
    expect(within(dialog).getAllByText(tr.fields.required).length).toBeGreaterThan(0);

    await waitFor(() => expect(within(dialog).getByLabelText(tr.fields.site)).toBeEnabled());
    await user.selectOptions(within(dialog).getByLabelText(tr.fields.site), SITE);
    await user.selectOptions(within(dialog).getByLabelText(tr.fields.category), CATEGORY);
    await user.type(
      within(dialog).getByLabelText(new RegExp(tr.fields.name)),
      'DÉMO Pompe incendie principale',
    );
    await user.selectOptions(
      within(dialog).getByLabelText(new RegExp(tr.fields.criticality)),
      'CRITICAL',
    );
    await user.type(within(dialog).getByLabelText(tr.fields.serialNumber), ' DEMO-SN-001 ');
    await user.click(within(dialog).getByRole('button', { name: tr.register.confirm }));

    expect(
      await screen.findByRole('heading', { name: 'EQP-0001 — DÉMO Pompe incendie principale' }),
    ).toBeInTheDocument();
    expect(calls.find((call) => call.call === 'POST /equipment')?.body).toEqual({
      id: expect.stringMatching(UUID),
      siteId: SITE,
      categoryId: CATEGORY,
      name: 'DÉMO Pompe incendie principale',
      criticality: 'CRITICAL',
      manufacturer: null,
      model: null,
      serialNumber: 'DEMO-SN-001',
      location: null,
    });
  });
});

describe('Equipment page', () => {
  it('takes the equipment out of service with a reason and shows the history', async () => {
    const calls = stubApi({
      [`POST /equipment/${EQUIPMENT}/transitions`]: () =>
        jsonResponse(
          equipment({
            status: 'OUT_OF_SERVICE',
            statusReason: 'DÉMO Garniture à remplacer',
            statusChangedAt: '2026-12-08T09:00:00.000Z',
            version: 2,
            availableActions: ['return_to_service', 'decommission'],
          }),
        ),
    });
    const { user } = renderApp(`/equipment/${EQUIPMENT}`, {
      status: 'authenticated',
      identity: MANAGER,
    });
    expect(
      await screen.findByRole('heading', { name: 'EQP-0001 — DÉMO Pompe incendie principale' }),
    ).toBeInTheDocument();
    expect(screen.getByText('DEMO-SN-001')).toBeInTheDocument();
    expect(await screen.findByText(tr.history.created)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: tr.actions.take_out_of_service.label }));
    const dialog = await screen.findByRole('dialog');
    await user.click(
      within(dialog).getByRole('button', { name: tr.actions.take_out_of_service.confirm }),
    );
    expect(within(dialog).getByText(tr.actions.reasonMissing)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(tr.actions.reason), 'DÉMO Garniture à remplacer');
    await user.click(
      within(dialog).getByRole('button', { name: tr.actions.take_out_of_service.confirm }),
    );

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText('DÉMO Garniture à remplacer')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: tr.actions.return_to_service.label })).toBeVisible();
    const post = calls.find((call) => call.call === `POST /equipment/${EQUIPMENT}/transitions`);
    expect(post?.body).toEqual({
      action: 'take_out_of_service',
      version: 1,
      reason: 'DÉMO Garniture à remplacer',
    });
    expect(post?.idempotencyKey).toBeTruthy();
  });

  it('sends only the changed fields with the version read', async () => {
    const calls = stubApi({
      [`PATCH /equipment/${EQUIPMENT}`]: () =>
        jsonResponse(equipment({ location: 'DÉMO Quai 2', version: 2 })),
    });
    const { user } = renderApp(`/equipment/${EQUIPMENT}`, {
      status: 'authenticated',
      identity: MANAGER,
    });
    await user.click(await screen.findByRole('button', { name: tr.edit.open }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: tr.edit.confirm });
    expect(confirm).toBeDisabled();
    const location = within(dialog).getByLabelText(tr.fields.location);
    await user.clear(location);
    await user.type(location, 'DÉMO Quai 2');
    await user.click(confirm);

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText('DÉMO Quai 2')).toBeInTheDocument();
    expect(calls.find((call) => call.call.startsWith('PATCH'))?.body).toEqual({
      version: 1,
      location: 'DÉMO Quai 2',
    });
  });

  it('shows decommissioned equipment frozen', async () => {
    stubApi({
      [`GET /equipment/${EQUIPMENT}`]: () =>
        jsonResponse(equipment({ status: 'DECOMMISSIONED', availableActions: [] })),
    });
    renderApp(`/equipment/${EQUIPMENT}`, { status: 'authenticated', identity: MANAGER });
    expect(await screen.findByText(tr.page.frozen)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: tr.edit.open })).toBeNull();
  });

  it('explains a stale version', async () => {
    stubApi({
      [`POST /equipment/${EQUIPMENT}/transitions`]: () =>
        apiError(409, 'CONFLICT', 'stale_version'),
    });
    const { user } = renderApp(`/equipment/${EQUIPMENT}`, {
      status: 'authenticated',
      identity: MANAGER,
    });
    await user.click(await screen.findByRole('button', { name: tr.actions.decommission.label }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(tr.actions.reason), 'DÉMO x');
    await user.click(within(dialog).getByRole('button', { name: tr.actions.decommission.confirm }));
    expect(await within(dialog).findByText(tr.errors.stale_version)).toBeInTheDocument();
  });
});
