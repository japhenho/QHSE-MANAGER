import {
  type ContractorHoursView,
  PERMISSIONS,
  periodsOfYear,
  type WorkedHoursEntryView,
  type WorkedHoursPeriodView,
  type WorkedHoursSiteView,
  type WorkedHoursYearView,
} from '@qhse/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { identityWith, jsonResponse, renderApp, scopedIdentity } from '../../test/render-app';
import { parseHours } from './WorkedHoursPage';

const fr = translations.fr;
const wh = fr.workedHours;
const S1 = '0193a000-0000-7000-8000-0000000000e1';
const S2 = '0193a000-0000-7000-8000-0000000000e2';
const YEAR = new Date().getFullYear();
const JAN = `${String(YEAR)}-01`;
const FEB = `${String(YEAR)}-02`;
const MAR = `${String(YEAR)}-03`;

interface Call {
  call: string;
  query: string;
  body: unknown;
  idempotencyKey: string | null;
}
type Handler = (call: Call) => Response | Promise<Response>;

function entry(
  category: WorkedHoursEntryView['category'],
  hours: number,
  version = 1,
): WorkedHoursEntryView {
  return {
    id: `0193a000-0000-7000-8000-${category === 'OWN_STAFF' ? '0000000001' : '0000000002'}${String(version).padStart(2, '0')}`,
    category,
    hours,
    version,
    updatedAt: '2026-02-03T08:00:00.000Z',
    updatedByEmail: 'demo.qhse@example.test',
  };
}

function months(
  overrides: Record<string, Partial<WorkedHoursPeriodView>>,
): WorkedHoursPeriodView[] {
  return periodsOfYear(YEAR).map((period) => ({
    period,
    entries: [],
    validated: null,
    // Only the first quarter is in the past: the rest has not started.
    future: period > MAR,
    ...overrides[period],
  }));
}

function site(overrides: Partial<WorkedHoursSiteView> = {}): WorkedHoursSiteView {
  return {
    siteId: S1,
    siteCode: 'DJE',
    siteName: 'DÉMO Terminal Djeno',
    companyId: '0193a000-0000-7000-8000-0000000000c1',
    companyName: 'DÉMO Société',
    timeZone: 'Africa/Brazzaville',
    canManage: true,
    canValidate: true,
    periods: months({
      [JAN]: {
        entries: [entry('OWN_STAFF', 12_000), entry('CONTRACTORS', 3_400)],
        validated: { at: '2026-02-05T09:00:00.000Z', byEmail: 'demo.qhse@example.test' },
      },
      [FEB]: { entries: [entry('OWN_STAFF', 11_500), entry('CONTRACTORS', 0)] },
      [MAR]: { entries: [entry('OWN_STAFF', 12_100)] },
    }),
    ...overrides,
  };
}

const ALPHA = {
  id: '0193a000-0000-7000-8000-0000000000f1',
  number: 'SST-0001',
  name: 'DÉMO Levage',
};

/** The hours by contractor of S1: no detail unless given. */
function contractorHours(overrides: Partial<ContractorHoursView> = {}): ContractorHoursView {
  const periods = periodsOfYear(YEAR);
  return {
    siteId: S1,
    year: YEAR,
    rows: [],
    aggregate: periods.map((period) => ({ period, hours: null, version: null })),
    detailedPeriods: [],
    validatedPeriods: [JAN],
    futurePeriods: periods.filter((period) => period > MAR),
    canManage: true,
    canValidate: true,
    available: [{ ...ALPHA, status: 'QUALIFIED' }],
    ...overrides,
  };
}

const view = (sites: WorkedHoursSiteView[]): WorkedHoursYearView => ({ year: YEAR, sites });
const apiError = (status: number, code: string, reason: string, details: object = {}) =>
  jsonResponse({ code, message: 'developer message', details: { reason, ...details } }, status);

function stubApi(overrides: Record<string, Handler> = {}) {
  const calls: Call[] = [];
  const handlers: Record<string, Handler> = {
    'GET /worked-hours': () => jsonResponse(view([site()])),
    'GET /worked-hours/contractors': () => jsonResponse(contractorHours()),
    'PUT /worked-hours/entries': ({ body }) => {
      const sent = body as { category: WorkedHoursEntryView['category']; hours: number };
      return jsonResponse(entry(sent.category, sent.hours, 2));
    },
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
  PERMISSIONS.WORKED_HOURS_READ,
  PERMISSIONS.WORKED_HOURS_MANAGE,
  PERMISSIONS.WORKED_HOURS_VALIDATE,
]);
const READER = scopedIdentity([PERMISSIONS.WORKED_HOURS_READ]);
const month = (name: string) => screen.getByRole('group', { name });
const reads = (calls: Call[]) => calls.filter((call) => call.call === 'GET /worked-hours');
const writes = (calls: Call[]) => calls.filter((call) => !call.call.startsWith('GET '));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('parseHours', () => {
  it('reads whole hours, spaces between thousands included', () => {
    expect(parseHours('12 000')).toBe(12_000);
    expect(parseHours('12 000')).toBe(12_000);
    expect(parseHours('0')).toBe(0);
    expect(parseHours('  ')).toBeUndefined();
    expect(parseHours('-3')).toBeNull();
    expect(parseHours('12,5')).toBeNull();
    expect(parseHours('5000001')).toBeNull();
  });
});

describe('worked hours page', () => {
  it('shows each month, "not entered" apart from zero, and the validated one', async () => {
    // What the caller may do on a site is the server's answer.
    const calls = stubApi({
      'GET /worked-hours': () =>
        jsonResponse(view([site({ canManage: false, canValidate: false })])),
    });
    renderApp('/worked-hours', { status: 'authenticated', identity: READER });

    await screen.findByRole('group', { name: `janvier ${String(YEAR)}` });
    expect(screen.getByRole('link', { name: fr.nav.workedHours })).toBeInTheDocument();
    expect(reads(calls)[0]?.query).toBe(`?year=${String(YEAR)}`);
    expect(screen.getByText(wh.notEnteredHint)).toBeInTheDocument();

    const jan = month(`janvier ${String(YEAR)}`);
    expect(within(jan).getByText(wh.status.validated)).toBeInTheDocument();
    expect(jan).toHaveTextContent('12 000 h');
    expect(jan).toHaveTextContent('Validé le 05/02/2026');
    expect(jan).toHaveTextContent('demo.qhse@example.test');

    const feb = month(`février ${String(YEAR)}`);
    expect(within(feb).getByText(wh.status.complete)).toBeInTheDocument();
    expect(feb).toHaveTextContent('0 h');

    const mar = month(`mars ${String(YEAR)}`);
    expect(within(mar).getByText(wh.status.partial)).toBeInTheDocument();
    expect(within(mar).getByText(wh.notEntered)).toBeInTheDocument();
    expect(within(month(`avril ${String(YEAR)}`)).getByText(wh.status.future)).toBeInTheDocument();

    // A reader neither enters, validates nor imports.
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: wh.validate })).toBeNull();
    expect(screen.queryByText(wh.import.title)).toBeNull();
  });

  it('switches between the sites of the scope', async () => {
    stubApi({
      'GET /worked-hours': () =>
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
    const { user } = renderApp('/worked-hours', { status: 'authenticated', identity: READER });

    await user.selectOptions(
      await screen.findByLabelText(wh.site),
      'PNR — DÉMO Base Pointe-Noire (DÉMO Société)',
    );
    expect(
      screen.getByRole('heading', { name: 'PNR — DÉMO Base Pointe-Noire' }),
    ).toBeInTheDocument();
    expect(within(month(`janvier ${String(YEAR)}`)).getByText(wh.status.empty)).toBeInTheDocument();
  });

  it('enters the missing category as a first entry, then reads the month again', async () => {
    const calls = stubApi();
    const { user } = renderApp('/worked-hours', { status: 'authenticated', identity: MANAGER });

    await screen.findByRole('group', { name: `mars ${String(YEAR)}` });
    const mar = month(`mars ${String(YEAR)}`);
    const contractors = within(mar).getByLabelText(wh.categories.CONTRACTORS);
    expect(contractors).toHaveValue('');
    expect(contractors).toHaveAttribute('placeholder', wh.notEntered);
    // Validating needs both categories.
    expect(within(mar).queryByRole('button', { name: wh.validate })).toBeNull();

    await user.type(contractors, '12,5');
    expect(within(mar).getByText(wh.invalidHours)).toBeInTheDocument();
    expect(within(mar).getByRole('button', { name: wh.save })).toBeDisabled();
    await user.clear(contractors);
    await user.type(contractors, '2 750');
    await user.click(within(mar).getByRole('button', { name: wh.save }));

    expect(await screen.findByText(wh.saved)).toBeInTheDocument();
    const [put] = writes(calls);
    expect(put?.call).toBe('PUT /worked-hours/entries');
    expect(put?.idempotencyKey).toBeTruthy();
    expect(put?.body).toEqual({
      siteId: S1,
      period: MAR,
      category: 'CONTRACTORS',
      hours: 2750,
      version: null,
    });
    await waitFor(() => expect(reads(calls)).toHaveLength(2));
  });

  it('does not let an entry go back to "not entered"', async () => {
    stubApi();
    const { user } = renderApp('/worked-hours', { status: 'authenticated', identity: MANAGER });

    const feb = await screen.findByRole('group', { name: `février ${String(YEAR)}` });
    await user.clear(within(feb).getByLabelText(wh.categories.OWN_STAFF));
    expect(within(feb).getByText(wh.cannotClear)).toBeInTheDocument();
    expect(within(feb).getByRole('button', { name: wh.save })).toBeDisabled();
  });

  it('corrects an entry with the version read, and validates a complete month', async () => {
    let corrected = false;
    const calls = stubApi({
      'GET /worked-hours': () =>
        jsonResponse(
          view([
            corrected
              ? site({
                  periods: months({
                    [FEB]: { entries: [entry('OWN_STAFF', 11_600, 2), entry('CONTRACTORS', 0)] },
                  }),
                })
              : site(),
          ]),
        ),
      'PUT /worked-hours/entries': () => {
        corrected = true;
        return jsonResponse(entry('OWN_STAFF', 11_600, 2));
      },
      'POST /worked-hours/validations': () => new Response(null, { status: 204 }),
    });
    const { user } = renderApp('/worked-hours', { status: 'authenticated', identity: MANAGER });

    const feb = await screen.findByRole('group', { name: `février ${String(YEAR)}` });
    const own = within(feb).getByLabelText(wh.categories.OWN_STAFF);
    await user.clear(own);
    await user.type(own, '11600');
    // Unsaved input: validating waits for the save.
    expect(within(feb).queryByRole('button', { name: wh.validate })).toBeNull();
    await user.click(within(feb).getByRole('button', { name: wh.save }));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]?.body).toMatchObject({
      category: 'OWN_STAFF',
      hours: 11600,
      version: 1,
    });
    await waitFor(() => expect(reads(calls)).toHaveLength(2));
    // The row starts again from the hours read, and still says they were saved.
    expect(screen.getByText(wh.saved)).toBeInTheDocument();
    expect(
      within(month(`février ${String(YEAR)}`)).getByLabelText(wh.categories.OWN_STAFF),
    ).toHaveValue('11600');

    await user.click(
      within(month(`février ${String(YEAR)}`)).getByRole('button', { name: wh.validate }),
    );
    expect(await screen.findByText(wh.validated)).toBeInTheDocument();
    const validation = writes(calls)[1];
    expect(validation?.call).toBe('POST /worked-hours/validations');
    expect(validation?.body).toEqual({ siteId: S1, period: FEB });
    expect(validation?.idempotencyKey).toBeTruthy();
  });

  it('asks a reason before correcting a validated month', async () => {
    const calls = stubApi();
    const { user } = renderApp('/worked-hours', { status: 'authenticated', identity: MANAGER });

    const jan = await screen.findByRole('group', { name: `janvier ${String(YEAR)}` });
    const own = within(jan).getByLabelText(wh.categories.OWN_STAFF);
    await user.clear(own);
    await user.type(own, '12400');
    await user.click(within(jan).getByRole('button', { name: wh.save }));

    const dialog = await screen.findByRole('dialog', {
      name: `Corriger janvier ${String(YEAR)}, déjà validé`,
    });
    expect(within(dialog).getByRole('button', { name: wh.correction.confirm })).toBeDisabled();
    await user.type(
      within(dialog).getByLabelText(new RegExp(wh.correction.reason)),
      'DÉMO Pointage d’une équipe de nuit oublié',
    );
    await user.click(within(dialog).getByRole('button', { name: wh.correction.confirm }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(calls)[0]?.body).toEqual({
      siteId: S1,
      period: JAN,
      category: 'OWN_STAFF',
      hours: 12400,
      version: 1,
      reason: 'DÉMO Pointage d’une équipe de nuit oublié',
    });
  });

  it('shows a validated month read-only to one who may enter but not validate', async () => {
    stubApi({
      'GET /worked-hours': () => jsonResponse(view([site({ canValidate: false })])),
    });
    renderApp('/worked-hours', { status: 'authenticated', identity: MANAGER });

    const jan = await screen.findByRole('group', { name: `janvier ${String(YEAR)}` });
    expect(within(jan).queryByRole('textbox')).toBeNull();
    expect(jan).toHaveTextContent(wh.lockedHint);
    expect(within(month(`février ${String(YEAR)}`)).getAllByRole('textbox')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: wh.validate })).toBeNull();
  });

  it('reads the hours again when they were changed meanwhile', async () => {
    const calls = stubApi({
      'PUT /worked-hours/entries': () => apiError(409, 'CONFLICT', 'stale_version'),
    });
    const { user } = renderApp('/worked-hours', { status: 'authenticated', identity: MANAGER });

    const mar = await screen.findByRole('group', { name: `mars ${String(YEAR)}` });
    await user.type(within(mar).getByLabelText(wh.categories.CONTRACTORS), '10');
    await user.click(within(mar).getByRole('button', { name: wh.save }));
    expect(await screen.findByText(wh.errors.stale_version)).toBeInTheDocument();
    await waitFor(() => expect(reads(calls)).toHaveLength(2));
  });
});

describe('worked hours import', () => {
  const csv = (text: string) => new File([text], 'heures.csv', { type: 'text/csv' });

  it('applies a file and says what changed', async () => {
    const calls = stubApi({
      'POST /worked-hours/import': () => jsonResponse({ lines: 2, changed: 1, unchanged: 1 }),
    });
    const { user } = renderApp('/worked-hours', { status: 'authenticated', identity: MANAGER });

    await screen.findByText(wh.import.title);
    const content = `site;periode;categorie;heures\nDJE;${MAR};CONTRACTORS;2750\nDJE;${FEB};OWN_STAFF;11500\n`;
    await user.upload(screen.getByLabelText(wh.import.choose), csv(content));

    expect(
      await screen.findByText(
        '« heures.csv » importé : 2 lignes lues, 1 valeurs modifiées, 1 inchangées.',
      ),
    ).toBeInTheDocument();
    const post = writes(calls)[0];
    expect(post?.body).toEqual({ content });
    expect(post?.idempotencyKey).toBeTruthy();
    await waitFor(() => expect(reads(calls)).toHaveLength(2));
  });

  it('lists the faulty lines of a refused file, translated', async () => {
    const calls = stubApi({
      'POST /worked-hours/import': () =>
        apiError(422, 'BAD_REQUEST', 'import_invalid', {
          errors: [
            { line: 2, reason: 'site' },
            { line: 4, reason: 'validated_period' },
          ],
        }),
    });
    const { user } = renderApp('/worked-hours', { status: 'authenticated', identity: MANAGER });

    await screen.findByText(wh.import.title);
    await user.upload(
      screen.getByLabelText(wh.import.choose),
      csv('site;periode;categorie;heures\nXXX;2026-01;CONTRACTORS;10\n'),
    );

    expect(
      await screen.findByText(
        '« heures.csv » n’a pas été importé : corrigez les lignes ci-dessous.',
      ),
    ).toBeInTheDocument();
    const list = screen.getByRole('list', { name: wh.import.errorList });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([
      `Ligne 2 : ${wh.import.errors.site}`,
      `Ligne 4 : ${wh.import.errors.validated_period}`,
    ]);
    // Nothing was applied: the hours are not read again.
    expect(reads(calls)).toHaveLength(1);
  });
});

describe('hours by contractor', () => {
  it('shows "not entered" apart from zero, and enters the hours of a contractor', async () => {
    const detailed = contractorHours({
      rows: [
        {
          contractor: ALPHA,
          periods: periodsOfYear(YEAR).map((period) => ({
            period,
            hours: period === FEB ? 0 : null,
            version: period === FEB ? 1 : null,
          })),
          total: 0,
        },
      ],
      detailedPeriods: [FEB],
    });
    const calls = stubApi({
      'GET /worked-hours/contractors': () => jsonResponse(detailed),
      'PUT /worked-hours/contractor-entries': () => jsonResponse(detailed),
    });
    const { user } = renderApp('/worked-hours', { status: 'authenticated', identity: MANAGER });
    const card = (await screen.findByText(wh.contractors.title, { selector: 'h2' })).closest(
      'section',
    ) as HTMLElement;
    const row = (await within(card).findByRole('cell', { name: 'SST-0001 — DÉMO Levage' })).closest(
      'tr',
    ) as HTMLElement;
    // February entered as zero; the other months never entered.
    expect(within(row).getAllByText('0').length).toBeGreaterThan(0);
    expect(within(row).getAllByText('—').length).toBeGreaterThan(0);

    await user.selectOptions(within(card).getByLabelText(wh.contractors.contractor), ALPHA.id);
    await user.selectOptions(within(card).getByLabelText(wh.contractors.month), FEB);
    await user.type(within(card).getByLabelText(wh.contractors.hours), '1 200');
    await user.click(within(card).getByRole('button', { name: wh.contractors.save }));

    expect(await within(card).findByText(wh.contractors.saved)).toBeInTheDocument();
    const put = calls.find((call) => call.call === 'PUT /worked-hours/contractor-entries');
    expect(put?.body).toEqual({
      siteId: S1,
      period: FEB,
      contractorId: ALPHA.id,
      hours: 1200,
      version: 1,
    });
    expect(put?.idempotencyKey).toBeTruthy();
  });

  it('asks a reason for a validated month, and explains a refusal', async () => {
    stubApi({
      'PUT /worked-hours/contractor-entries': () =>
        apiError(409, 'CONFLICT', 'contractor_unavailable'),
    });
    const { user } = renderApp('/worked-hours', { status: 'authenticated', identity: MANAGER });
    const card = (await screen.findByText(wh.contractors.title, { selector: 'h2' })).closest(
      'section',
    ) as HTMLElement;
    await within(card).findByText(wh.contractors.empty);
    await user.selectOptions(within(card).getByLabelText(wh.contractors.contractor), ALPHA.id);
    await user.selectOptions(within(card).getByLabelText(wh.contractors.month), JAN);
    await user.type(within(card).getByLabelText(wh.contractors.hours), '10');
    await user.click(within(card).getByRole('button', { name: wh.contractors.save }));
    expect(await within(card).findByText(wh.errors.reason_required)).toBeInTheDocument();
    await user.type(within(card).getByLabelText(wh.contractors.reason), 'DÉMO Oubli');
    await user.click(within(card).getByRole('button', { name: wh.contractors.save }));
    expect(await within(card).findByText(wh.errors.contractor_unavailable)).toBeInTheDocument();
  });
});
