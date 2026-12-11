import { type EquipmentView, PERMISSIONS } from '@qhse/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { browser } from '../../lib/browser';
import { identityWith, jsonResponse, renderApp, scopedIdentity } from '../../test/render-app';

const fr = translations.fr;
const tr = fr.equipment;
const EQUIPMENT = '0193a000-0000-7000-8000-000000000c01';
const OTHER = '0193a000-0000-7000-8000-000000000c02';
const LABEL = 'AdKPuCZdRdq0pQlapflzPA';
const NEW_LABEL = 'bn-n79HNToeeW_yyAE62Hg';
const ME = { id: '0193a000-0000-7000-8000-000000000011', email: 'demo.qhse@example.test' };
const DJENO = {
  id: '0193a000-0000-7000-8000-0000000000e1',
  name: 'DÉMO Terminal Djeno',
  companyName: 'DÉMO Société',
  timeZone: 'Africa/Brazzaville',
};

function equipment(overrides: Partial<EquipmentView> = {}): EquipmentView {
  return {
    id: EQUIPMENT,
    number: 'EQP-0007',
    name: 'DÉMO Extincteur CO2',
    site: DJENO,
    category: {
      id: '0193a000-0000-7000-8000-000000000c11',
      code: 'EXTINGUISHER',
      labels: { fr: 'DÉMO Extincteur', en: 'DEMO Extinguisher' },
      measuringInstrument: false,
    },
    criticality: 'CRITICAL',
    status: 'IN_SERVICE',
    location: null,
    manufacturer: null,
    model: null,
    serialNumber: null,
    statusReason: null,
    statusChangedAt: null,
    createdAt: '2026-12-01T09:00:00.000Z',
    createdBy: ME,
    version: 1,
    label: LABEL,
    canManage: true,
    availableActions: [],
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

const pdfFile = (name: string) => () =>
  new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${name}"`,
    },
  });

function stubApi(overrides: Record<string, Handler> = {}) {
  const calls: Call[] = [];
  const handlers: Record<string, Handler> = {
    [`GET /equipment/${EQUIPMENT}`]: () => jsonResponse(equipment()),
    [`GET /equipment/${EQUIPMENT}/checks`]: () =>
      jsonResponse({
        today: '2026-12-12',
        availability: { available: true, reasons: [] },
        plans: [],
        checks: [],
        canPlan: false,
        canRecord: false,
        checkTypes: [],
      }),
    [`GET /equipment/${EQUIPMENT}/history`]: () => jsonResponse([]),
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

const MANAGER = identityWith([PERMISSIONS.EQUIPMENT_READ, PERMISSIONS.EQUIPMENT_MANAGE]);
const READER = scopedIdentity([PERMISSIONS.EQUIPMENT_READ]);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Scanned labels (P4-04)', () => {
  it('opens the equipment a label leads to', async () => {
    const calls = stubApi({
      [`GET /equipment-labels/${LABEL}`]: () => jsonResponse({ equipmentId: EQUIPMENT }),
    });
    const { router } = renderApp(`/e/${LABEL}`, { status: 'authenticated', identity: READER });
    expect(
      await screen.findByRole('heading', { name: 'EQP-0007 — DÉMO Extincteur CO2' }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/equipment/${EQUIPMENT}`);
    expect(calls[0]?.call).toBe(`GET /equipment-labels/${LABEL}`);
  });

  it('answers the same for a replaced label, one out of reach, or anything else', async () => {
    stubApi({
      [`GET /equipment-labels/${LABEL}`]: () =>
        jsonResponse({ code: 'NOT_FOUND', message: 'developer message' }, 404),
    });
    renderApp(`/e/${LABEL}`, { status: 'authenticated', identity: READER });
    expect(await screen.findByText(tr.labels.unknownTitle)).toBeInTheDocument();
    expect(screen.getByText(tr.labels.unknownBody)).toBeInTheDocument();
    expect(screen.queryByText('developer message')).toBeNull();
  });

  it('asks nothing of the server for what is not a label', async () => {
    const calls = stubApi();
    renderApp(`/e/${OTHER}`, { status: 'authenticated', identity: READER });
    expect(await screen.findByText(tr.labels.unknownTitle)).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  it('sends whoever is not signed in to the sign-in page first', async () => {
    const calls = stubApi();
    const { router } = renderApp(`/e/${LABEL}`, { status: 'anonymous' });
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(router.state.location.state).toEqual({ from: `/e/${LABEL}` });
    expect(calls).toHaveLength(0);
  });
});

describe('Label of a piece of equipment (P4-04)', () => {
  it('prints the label and replaces it with a reason', async () => {
    const calls = stubApi({
      [`GET /equipment-labels/sheet`]: pdfFile('etiquettes-EQP-0007.pdf'),
      [`POST /equipment/${EQUIPMENT}/label`]: () =>
        jsonResponse(equipment({ label: NEW_LABEL, version: 2 })),
    });
    const saved = vi.spyOn(browser, 'save').mockImplementation(() => undefined);
    const { user } = renderApp(`/equipment/${EQUIPMENT}`, {
      status: 'authenticated',
      identity: MANAGER,
    });
    expect(await screen.findByText(`${window.location.origin}/e/${LABEL}`)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: tr.labels.printLabel }));
    await screen.findByText(fr.pdf.done.replace('{{name}}', 'etiquettes-EQP-0007.pdf'));
    const print = calls.find((call) => call.call === 'GET /equipment-labels/sheet');
    expect(new URLSearchParams(print?.query).get('ids')).toBe(EQUIPMENT);
    expect(new URLSearchParams(print?.query).get('locale')).toBe('fr');
    expect(saved).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: tr.labels.regenerate }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: tr.labels.regenerateConfirm }));
    expect(within(dialog).getByText(tr.actions.reasonMissing)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(tr.actions.reason), 'DÉMO Étiquette arrachée');
    await user.click(within(dialog).getByRole('button', { name: tr.labels.regenerateConfirm }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText(tr.labels.regenerated)).toBeInTheDocument();
    expect(screen.getByText(`${window.location.origin}/e/${NEW_LABEL}`)).toBeInTheDocument();
    const post = calls.find((call) => call.call === `POST /equipment/${EQUIPMENT}/label`);
    expect(post?.body).toEqual({ version: 1, reason: 'DÉMO Étiquette arrachée' });
    expect(post?.idempotencyKey).toBeTruthy();
  });

  it('lets a reader print but not replace a label; decommissioned equipment keeps it', async () => {
    stubApi({
      [`GET /equipment/${EQUIPMENT}`]: () => jsonResponse(equipment({ canManage: false })),
    });
    const reader = renderApp(`/equipment/${EQUIPMENT}`, {
      status: 'authenticated',
      identity: READER,
    });
    expect(await screen.findByRole('button', { name: tr.labels.printLabel })).toBeVisible();
    expect(screen.queryByRole('button', { name: tr.labels.regenerate })).toBeNull();
    reader.unmount();

    stubApi({
      [`GET /equipment/${EQUIPMENT}`]: () => jsonResponse(equipment({ status: 'DECOMMISSIONED' })),
    });
    renderApp(`/equipment/${EQUIPMENT}`, { status: 'authenticated', identity: MANAGER });
    expect(await screen.findByText(tr.labels.frozen)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: tr.labels.printLabel })).toBeVisible();
    expect(screen.queryByRole('button', { name: tr.labels.regenerate })).toBeNull();
  });

  it('prints the labels of the equipment of the list page', async () => {
    const calls = stubApi({
      'GET /equipment': () =>
        jsonResponse({
          items: [equipment(), equipment({ id: OTHER, number: 'EQP-0008' })],
          page: 1,
          pageSize: 25,
          total: 2,
        }),
      'GET /equipment-categories': () => jsonResponse({ items: [], canManage: false }),
      'GET /equipment-labels/sheet': pdfFile('etiquettes-EQP-0007-EQP-0008.pdf'),
    });
    vi.spyOn(browser, 'save').mockImplementation(() => undefined);
    const { user } = renderApp('/equipment', { status: 'authenticated', identity: READER });
    await user.click(await screen.findByRole('button', { name: tr.labels.printPageLabel }));
    await screen.findByText(fr.pdf.done.replace('{{name}}', 'etiquettes-EQP-0007-EQP-0008.pdf'));
    const print = calls.find((call) => call.call === 'GET /equipment-labels/sheet');
    expect(new URLSearchParams(print?.query).get('ids')).toBe(`${EQUIPMENT},${OTHER}`);
  });
});
