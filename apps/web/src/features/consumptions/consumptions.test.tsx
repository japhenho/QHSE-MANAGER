import {
  type ConsumptionEntryView,
  type ConsumptionItemView,
  type ConsumptionPeriodView,
  type ConsumptionSiteView,
  type ConsumptionYearView,
  PERMISSIONS,
  periodsOfYear,
} from '@qhse/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { identityWith, jsonResponse, renderApp, scopedIdentity } from '../../test/render-app';
import { parseQuantity } from './quantity';

const fr = translations.fr;
const tr = fr.consumptions;
const S1 = '0193a000-0000-7000-8000-0000000000e1';
const S2 = '0193a000-0000-7000-8000-0000000000e2';
const WATER = '0193a000-0000-7000-8000-000000002001';
const POWER = '0193a000-0000-7000-8000-000000002002';
const OLD = '0193a000-0000-7000-8000-000000002003';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const YEAR = new Date().getFullYear();
const JAN = `${String(YEAR)}-01`;
const FEB = `${String(YEAR)}-02`;
const MAR = `${String(YEAR)}-03`;
const fill = (template: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce(
    (text, [key, value]) => text.replaceAll(`{{${key}}}`, String(value)),
    template,
  );
const labelled = (text: string) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);

interface Call {
  call: string;
  query: string;
  body: unknown;
  idempotencyKey: string | null;
}
type Handler = (call: Call) => Response | Promise<Response>;

function item(overrides: Partial<ConsumptionItemView> = {}): ConsumptionItemView {
  return {
    id: WATER,
    code: 'DEMO_EAU',
    labels: { fr: 'DÉMO Eau (exemple)', en: 'DEMO Water (example)' },
    unit: 'm3',
    version: 1,
    createdAt: '2026-01-02T08:00:00.000Z',
    archivedAt: null,
    ...overrides,
  };
}

const ITEMS = [
  item(),
  item({
    id: POWER,
    code: 'DEMO_ELEC',
    labels: { fr: 'DÉMO Électricité (exemple)', en: 'DEMO Electricity (example)' },
    unit: 'kWh',
  }),
];
const WATER_FIELD = 'DÉMO Eau (exemple) (m3)';
const POWER_FIELD = 'DÉMO Électricité (exemple) (kWh)';

function entry(itemId: string, quantity: string, version = 1): ConsumptionEntryView {
  return {
    id: `${itemId.slice(0, -2)}${String(version).padStart(2, '0')}`,
    itemId,
    quantity,
    version,
    updatedAt: '2026-02-03T08:00:00.000Z',
    updatedByEmail: 'demo.qhse@example.test',
  };
}

function months(
  overrides: Record<string, Partial<ConsumptionPeriodView>>,
): ConsumptionPeriodView[] {
  return periodsOfYear(YEAR).map((period) => ({
    period,
    entries: [],
    validated: null,
    // Only the first quarter is in the past: the rest has not started.
    future: period > MAR,
    ...overrides[period],
  }));
}

function site(overrides: Partial<ConsumptionSiteView> = {}): ConsumptionSiteView {
  return {
    siteId: S1,
    siteCode: 'DJE',
    siteName: 'DÉMO Terminal Djeno',
    companyName: 'DÉMO Société',
    timeZone: 'Africa/Brazzaville',
    canManage: true,
    canValidate: true,
    periods: months({
      [JAN]: {
        entries: [entry(WATER, '412.5'), entry(POWER, '18250')],
        validated: { at: '2026-02-05T09:00:00.000Z', byEmail: 'demo.qhse@example.test' },
      },
      [FEB]: { entries: [entry(WATER, '0'), entry(POWER, '17980')] },
      [MAR]: { entries: [entry(WATER, '398')] },
    }),
    ...overrides,
  };
}

const view = (
  sites: ConsumptionSiteView[],
  items: ConsumptionItemView[] = ITEMS,
): ConsumptionYearView => ({ year: YEAR, items, sites });
const apiError = (status: number, code: string, reason: string, details: object = {}) =>
  jsonResponse({ code, message: 'developer message', details: { reason, ...details } }, status);

function stubApi(overrides: Record<string, Handler> = {}) {
  const calls: Call[] = [];
  const handlers: Record<string, Handler> = {
    'GET /consumptions': () => jsonResponse(view([site()])),
    'PUT /consumptions/entries': ({ body }) => {
      const sent = body as { itemId: string; quantity: string };
      return jsonResponse(entry(sent.itemId, sent.quantity, 2));
    },
    'GET /consumption-items': () => jsonResponse({ items: ITEMS, canManage: true }),
    ...overrides,
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input));
      const call: Call = {
        call: `${init.method ?? 'GET'} ${url.pathname.replace('/api/v1', '')}`,
        query: url.search,
        body: init.body ? JSON.parse(String(init.body)) : undefined,
        idempotencyKey: new Headers(init.headers).get('Idempotency-Key'),
      };
      calls.push(call);
      const handler = handlers[call.call];
      if (!handler) throw new Error(`Unexpected API call: ${call.call}`);
      return handler(call);
    }),
  );
  return calls;
}

const MANAGER = identityWith([
  PERMISSIONS.CONSUMPTION_READ,
  PERMISSIONS.CONSUMPTION_MANAGE,
  PERMISSIONS.CONSUMPTION_VALIDATE,
  PERMISSIONS.CONSUMPTION_ITEM_MANAGE,
]);
const READER = scopedIdentity([PERMISSIONS.CONSUMPTION_READ]);
const month = (name: string) => screen.getByRole('group', { name });
const reads = (calls: Call[]) => calls.filter((call) => call.call === 'GET /consumptions');
const writes = (calls: Call[]) => calls.filter((call) => !call.call.startsWith('GET '));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('parseQuantity', () => {
  it('reads decimal quantities in their canonical form', () => {
    expect(parseQuantity('1 250,50')).toBe('1250.5');
    expect(parseQuantity('0')).toBe('0');
    expect(parseQuantity('007.100')).toBe('7.1');
    expect(parseQuantity('  ')).toBeUndefined();
    expect(parseQuantity('-3')).toBeNull();
    expect(parseQuantity('1.2345')).toBeNull();
    expect(parseQuantity('abc')).toBeNull();
  });
});

describe('consumptions page', () => {
  it('shows each month, "not entered" apart from zero, and the validated one', async () => {
    const calls = stubApi({
      'GET /consumptions': () =>
        jsonResponse(view([site({ canManage: false, canValidate: false })])),
    });
    renderApp('/consumptions', { status: 'authenticated', identity: READER });

    await screen.findByRole('group', { name: `janvier ${String(YEAR)}` });
    expect(screen.getByRole('link', { name: fr.nav.consumptions })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: fr.nav.consumptionItems })).toBeNull();
    expect(reads(calls)[0]?.query).toBe(`?year=${String(YEAR)}`);
    expect(screen.getByText(tr.notEnteredHint)).toBeInTheDocument();

    const jan = month(`janvier ${String(YEAR)}`);
    expect(within(jan).getByText(tr.status.validated)).toBeInTheDocument();
    expect(jan).toHaveTextContent('412,5');
    expect(jan).toHaveTextContent('18 250');
    expect(jan).toHaveTextContent('Validé le 05/02/2026');
    expect(jan).toHaveTextContent('demo.qhse@example.test');

    const feb = month(`février ${String(YEAR)}`);
    expect(within(feb).getByText(tr.status.complete)).toBeInTheDocument();
    expect(feb).toHaveTextContent(`${WATER_FIELD}0`);

    const mar = month(`mars ${String(YEAR)}`);
    expect(within(mar).getByText(tr.status.partial)).toBeInTheDocument();
    expect(within(mar).getByText(tr.notEntered)).toBeInTheDocument();
    expect(within(month(`avril ${String(YEAR)}`)).getByText(tr.status.future)).toBeInTheDocument();

    // A reader neither enters, validates nor imports.
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: tr.validate })).toBeNull();
    expect(screen.queryByText(tr.import.title)).toBeNull();
  });

  it('switches between the sites of the scope', async () => {
    stubApi({
      'GET /consumptions': () =>
        jsonResponse(
          view([
            site(),
            site({
              siteId: S2,
              siteCode: 'PNR',
              siteName: 'DÉMO Base Pointe-Noire',
              periods: months({}),
            }),
          ]),
        ),
    });
    const { user } = renderApp('/consumptions', { status: 'authenticated', identity: READER });

    await user.selectOptions(
      await screen.findByLabelText(tr.site),
      'PNR — DÉMO Base Pointe-Noire (DÉMO Société)',
    );
    expect(
      screen.getByRole('heading', { name: 'PNR — DÉMO Base Pointe-Noire' }),
    ).toBeInTheDocument();
    expect(within(month(`janvier ${String(YEAR)}`)).getByText(tr.status.empty)).toBeInTheDocument();
  });

  it('says so when no item is configured', async () => {
    stubApi({ 'GET /consumptions': () => jsonResponse(view([site()], [])) });
    renderApp('/consumptions', { status: 'authenticated', identity: MANAGER });
    expect(await screen.findByText(tr.noItems)).toBeInTheDocument();
  });

  it('enters the missing item as a first entry, in canonical form, then reads again', async () => {
    const calls = stubApi();
    const { user } = renderApp('/consumptions', { status: 'authenticated', identity: MANAGER });

    const mar = await screen.findByRole('group', { name: `mars ${String(YEAR)}` });
    const power = within(mar).getByLabelText(POWER_FIELD);
    expect(power).toHaveValue('');
    expect(power).toHaveAttribute('placeholder', tr.notEntered);
    // Validating needs every active item.
    expect(within(mar).queryByRole('button', { name: tr.validate })).toBeNull();

    await user.type(power, '12,3456');
    expect(within(mar).getByText(tr.invalidQuantity)).toBeInTheDocument();
    expect(within(mar).getByRole('button', { name: tr.save })).toBeDisabled();
    await user.clear(power);
    await user.type(power, '17 500,50');
    await user.click(within(mar).getByRole('button', { name: tr.save }));

    expect(await screen.findByText(tr.saved)).toBeInTheDocument();
    const [put] = writes(calls);
    expect(put?.call).toBe('PUT /consumptions/entries');
    expect(put?.idempotencyKey).toBeTruthy();
    expect(put?.body).toEqual({
      siteId: S1,
      period: MAR,
      itemId: POWER,
      quantity: '17500.5',
      version: null,
    });
    // Only the changed cell is sent.
    expect(writes(calls)).toHaveLength(1);
    await waitFor(() => expect(reads(calls)).toHaveLength(2));
  });

  it('does not let an entry go back to "not entered"', async () => {
    stubApi();
    const { user } = renderApp('/consumptions', { status: 'authenticated', identity: MANAGER });

    const feb = await screen.findByRole('group', { name: `février ${String(YEAR)}` });
    await user.clear(within(feb).getByLabelText(WATER_FIELD));
    expect(within(feb).getByText(tr.cannotClear)).toBeInTheDocument();
    expect(within(feb).getByRole('button', { name: tr.save })).toBeDisabled();
  });

  it('corrects an entry with the version read, and validates a complete month', async () => {
    let corrected = false;
    const calls = stubApi({
      'GET /consumptions': () =>
        jsonResponse(
          view([
            corrected
              ? site({
                  periods: months({
                    [FEB]: { entries: [entry(WATER, '12', 2), entry(POWER, '17980')] },
                  }),
                })
              : site(),
          ]),
        ),
      'PUT /consumptions/entries': () => {
        corrected = true;
        return jsonResponse(entry(WATER, '12', 2));
      },
      'POST /consumptions/validations': () => new Response(null, { status: 204 }),
    });
    const { user } = renderApp('/consumptions', { status: 'authenticated', identity: MANAGER });

    const feb = await screen.findByRole('group', { name: `février ${String(YEAR)}` });
    const water = within(feb).getByLabelText(WATER_FIELD);
    await user.clear(water);
    await user.type(water, '12');
    // Unsaved input: validating waits for the save.
    expect(within(feb).queryByRole('button', { name: tr.validate })).toBeNull();
    await user.click(within(feb).getByRole('button', { name: tr.save }));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]?.body).toMatchObject({ itemId: WATER, quantity: '12', version: 1 });
    await waitFor(() => expect(reads(calls)).toHaveLength(2));
    expect(screen.getByText(tr.saved)).toBeInTheDocument();
    expect(within(month(`février ${String(YEAR)}`)).getByLabelText(WATER_FIELD)).toHaveValue('12');

    await user.click(
      within(month(`février ${String(YEAR)}`)).getByRole('button', { name: tr.validate }),
    );
    expect(await screen.findByText(tr.validated)).toBeInTheDocument();
    const validation = writes(calls)[1];
    expect(validation?.call).toBe('POST /consumptions/validations');
    expect(validation?.body).toEqual({ siteId: S1, period: FEB });
    expect(validation?.idempotencyKey).toBeTruthy();
  });

  it('asks a reason before correcting a validated month', async () => {
    const calls = stubApi();
    const { user } = renderApp('/consumptions', { status: 'authenticated', identity: MANAGER });

    const jan = await screen.findByRole('group', { name: `janvier ${String(YEAR)}` });
    const water = within(jan).getByLabelText(WATER_FIELD);
    await user.clear(water);
    await user.type(water, '415');
    await user.click(within(jan).getByRole('button', { name: tr.save }));

    const dialog = await screen.findByRole('dialog', {
      name: fill(tr.correction.title, { month: `janvier ${String(YEAR)}` }),
    });
    expect(within(dialog).getByRole('button', { name: tr.correction.confirm })).toBeDisabled();
    await user.type(
      within(dialog).getByLabelText(new RegExp(tr.correction.reason)),
      'DÉMO Relevé du compteur mal recopié',
    );
    await user.click(within(dialog).getByRole('button', { name: tr.correction.confirm }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(calls)[0]?.body).toEqual({
      siteId: S1,
      period: JAN,
      itemId: WATER,
      quantity: '415',
      version: 1,
      reason: 'DÉMO Relevé du compteur mal recopié',
    });
  });

  it('shows a validated month read-only to one who may enter but not validate', async () => {
    stubApi({ 'GET /consumptions': () => jsonResponse(view([site({ canValidate: false })])) });
    renderApp('/consumptions', { status: 'authenticated', identity: MANAGER });

    const jan = await screen.findByRole('group', { name: `janvier ${String(YEAR)}` });
    expect(within(jan).queryByRole('textbox')).toBeNull();
    expect(jan).toHaveTextContent(tr.lockedHint);
    expect(within(month(`février ${String(YEAR)}`)).getAllByRole('textbox')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: tr.validate })).toBeNull();
  });

  it('shows an archived item only where it holds an entry, never as a new field', async () => {
    const archived = item({
      id: OLD,
      code: 'DEMO_GAZOLE',
      labels: { fr: 'DÉMO Gazole (exemple)', en: 'DEMO Diesel (example)' },
      unit: 'L',
      archivedAt: '2026-03-01T08:00:00.000Z',
    });
    stubApi({
      'GET /consumptions': () =>
        jsonResponse(
          view(
            [
              site({
                periods: months({
                  [FEB]: {
                    entries: [entry(WATER, '1'), entry(POWER, '2'), entry(OLD, '3400')],
                  },
                }),
              }),
            ],
            [...ITEMS, archived],
          ),
        ),
    });
    renderApp('/consumptions', { status: 'authenticated', identity: MANAGER });

    const feb = await screen.findByRole('group', { name: `février ${String(YEAR)}` });
    expect(within(feb).getByLabelText('DÉMO Gazole (exemple) (L)')).toHaveValue('3400');
    expect(
      within(month(`mars ${String(YEAR)}`)).queryByLabelText('DÉMO Gazole (exemple) (L)'),
    ).toBeNull();
  });

  it('reads the month again when it was changed meanwhile', async () => {
    const calls = stubApi({
      'PUT /consumptions/entries': () => apiError(409, 'CONFLICT', 'stale_version'),
    });
    const { user } = renderApp('/consumptions', { status: 'authenticated', identity: MANAGER });

    const mar = await screen.findByRole('group', { name: `mars ${String(YEAR)}` });
    await user.type(within(mar).getByLabelText(POWER_FIELD), '10');
    await user.click(within(mar).getByRole('button', { name: tr.save }));
    expect(await screen.findByText(tr.errors.stale_version)).toBeInTheDocument();
    await waitFor(() => expect(reads(calls)).toHaveLength(2));
  });
});

describe('consumptions import', () => {
  const csv = (text: string) => new File([text], 'conso.csv', { type: 'text/csv' });

  it('applies a file and says what changed', async () => {
    const calls = stubApi({
      'POST /consumptions/import': () => jsonResponse({ lines: 2, changed: 1, unchanged: 1 }),
    });
    const { user } = renderApp('/consumptions', { status: 'authenticated', identity: MANAGER });

    await screen.findByText(tr.import.title);
    const content = `site;periode;poste;quantite\nDJE;${MAR};DEMO_ELEC;17500\nDJE;${FEB};DEMO_EAU;0\n`;
    await user.upload(screen.getByLabelText(tr.import.choose), csv(content));

    expect(
      await screen.findByText(fill(tr.import.done, { name: 'conso.csv', lines: 2, changed: 1 })),
    ).toBeInTheDocument();
    const post = writes(calls)[0];
    expect(post?.body).toEqual({ content });
    expect(post?.idempotencyKey).toBeTruthy();
    await waitFor(() => expect(reads(calls)).toHaveLength(2));
  });

  it('lists the faulty lines of a refused file, translated', async () => {
    const calls = stubApi({
      'POST /consumptions/import': () =>
        apiError(422, 'BAD_REQUEST', 'import_invalid', {
          errors: [
            { line: 2, reason: 'item' },
            { line: 4, reason: 'validated_period' },
          ],
        }),
    });
    const { user } = renderApp('/consumptions', { status: 'authenticated', identity: MANAGER });

    await screen.findByText(tr.import.title);
    await user.upload(
      screen.getByLabelText(tr.import.choose),
      csv('site;periode;poste;quantite\nDJE;2026-01;DEMO_INCONNU;10\n'),
    );

    expect(
      await screen.findByText(fill(tr.import.rejected, { name: 'conso.csv' })),
    ).toBeInTheDocument();
    const list = screen.getByRole('list', { name: tr.import.errorList });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((line) => line.textContent),
    ).toEqual([
      fill(tr.import.line, { line: 2, reason: tr.import.errors.item }),
      fill(tr.import.line, { line: 4, reason: tr.import.errors.validated_period }),
    ]);
    // Nothing was applied: the month is not read again.
    expect(reads(calls)).toHaveLength(1);
  });
});

describe('consumption items', () => {
  it('creates an item with its unit, the code in capitals, under a client id', async () => {
    const calls = stubApi({
      'POST /consumption-items': () =>
        jsonResponse(item({ id: '0193a000-0000-7000-8000-000000002009', code: 'DEMO_GAZ' }), 201),
    });
    const { user } = renderApp('/consumption-items', {
      status: 'authenticated',
      identity: MANAGER,
    });
    expect(await screen.findByText('DÉMO Eau (exemple)')).toBeInTheDocument();
    expect(calls.find((call) => call.call === 'GET /consumption-items')?.query).toBe(
      '?status=active',
    );
    const p = tr.items;
    await user.type(screen.getByLabelText(labelled(p.fields.code)), 'demo_gaz');
    await user.click(screen.getByRole('button', { name: p.create }));
    expect(screen.getByText(p.invalid)).toBeInTheDocument();
    expect(calls.some((call) => call.call === 'POST /consumption-items')).toBe(false);

    await user.type(screen.getByLabelText(labelled(p.fields.unit)), 'Nm3');
    await user.type(screen.getByLabelText(labelled(p.fields.labelFr)), 'DÉMO Gaz');
    await user.type(screen.getByLabelText(labelled(p.fields.labelEn)), 'DEMO Gas');
    await user.click(screen.getByRole('button', { name: p.create }));
    await waitFor(() =>
      expect(calls.some((call) => call.call === 'POST /consumption-items')).toBe(true),
    );
    const post = calls.find((call) => call.call === 'POST /consumption-items');
    expect(post?.body).toEqual({
      id: expect.stringMatching(UUID),
      code: 'DEMO_GAZ',
      labels: { fr: 'DÉMO Gaz', en: 'DEMO Gas' },
      unit: 'Nm3',
    });
    expect(post?.idempotencyKey).toBeTruthy();
    expect(await screen.findByText(fill(p.created, { code: 'DEMO_GAZ' }))).toBeInTheDocument();
  });

  it('archives an item and says so', async () => {
    const calls = stubApi({
      'POST /consumption-items/0193a000-0000-7000-8000-000000002001/archive': () =>
        jsonResponse(item({ archivedAt: '2026-03-01T08:00:00.000Z', version: 2 })),
    });
    const { user } = renderApp('/consumption-items', {
      status: 'authenticated',
      identity: MANAGER,
    });
    await user.click(
      await screen.findByRole('button', { name: fill(tr.items.archive, { code: 'DEMO_EAU' }) }),
    );
    expect(
      await screen.findByText(fill(tr.items.archivedDone, { code: 'DEMO_EAU' })),
    ).toBeInTheDocument();
    const post = writes(calls)[0];
    expect(post?.call).toBe(`POST /consumption-items/${WATER}/archive`);
    expect(post?.idempotencyKey).toBeTruthy();
  });
});
