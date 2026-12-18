import {
  type KpiDefinitionContent,
  type KpiDefinitionView,
  type KpiResult,
  type KpiResultsView,
  type KpiVersionView,
  PERMISSIONS,
  type SpillMedium,
} from '@qhse/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { identityWith, jsonResponse, renderApp, scopedIdentity } from '../../test/render-app';
import { contentOf, parseCodes } from './DefinitionForm';
import { defaultPeriod, periodProblem } from './PeriodFilters';

const fr = translations.fr;
const k = fr.kpi;
const S1 = '0193a000-0000-7000-8000-0000000000e1';
const S2 = '0193a000-0000-7000-8000-0000000000e2';
const DEF = '0193a000-0000-7000-8000-0000000000d1';
const DEF2 = '0193a000-0000-7000-8000-0000000000d2';

const RATE: KpiDefinitionContent = {
  name: { fr: 'DÉMO Taux de fréquence', en: 'DEMO Frequency rate' },
  unit: { fr: 'par million d’heures', en: 'per million hours' },
  kind: 'LAGGING',
  formula: 'RATE',
  numerator: { source: 'INCIDENTS', eventTypes: ['ACCIDENT'], severities: [] },
  denominator: { source: 'WORKED_HOURS', population: 'ALL' },
  factor: 1_000_000,
  decimals: 2,
};
const PERCENT: KpiDefinitionContent = {
  name: { fr: 'DÉMO Inspections réalisées', en: 'DEMO Inspections completed' },
  unit: { fr: '%', en: '%' },
  kind: 'LEADING',
  formula: 'PERCENTAGE',
  numerator: { source: 'INSPECTIONS_PLANNED', completed: true },
  denominator: { source: 'INSPECTIONS_PLANNED', completed: false },
  factor: null,
  decimals: 1,
};

function version(number: number, effectiveFrom: string, content: KpiDefinitionContent) {
  return {
    id: `0193a000-0000-7000-8000-00000000010${String(number)}`,
    number,
    effectiveFrom,
    content,
    createdAt: '2026-01-05T08:00:00.000Z',
    createdByEmail: 'demo.qhse@example.test',
  } satisfies KpiVersionView;
}

function definition(overrides: Partial<KpiDefinitionView> = {}): KpiDefinitionView {
  const latest = version(1, '2026-01', RATE);
  return {
    id: DEF,
    code: 'TF',
    archived: false,
    latest,
    version: 1,
    versions: [latest],
    canManage: true,
    ...overrides,
  };
}

function result(overrides: Partial<KpiResult> = {}): KpiResult {
  const v = version(1, '2026-01', RATE);
  return {
    definitionId: DEF,
    code: 'TF',
    version: { id: v.id, number: 1, effectiveFrom: '2026-01', content: RATE },
    period: { from: '2026-01', to: '2026-03' },
    siteIds: [S1],
    numerator: 3,
    denominator: 250_000,
    value: 12,
    reason: null,
    missing: [],
    missingConsumptions: [],
    months: [],
    ...overrides,
  };
}

const resultsView = (results: KpiResult[]): KpiResultsView => ({
  from: '2026-01',
  to: '2026-03',
  sites: [
    { id: S1, code: 'DJE', name: 'DÉMO Terminal Djeno' },
    { id: S2, code: 'PNR', name: 'DÉMO Base Pointe-Noire' },
  ],
  results,
});

interface Call {
  call: string;
  query: URLSearchParams;
  body: unknown;
  idempotencyKey: string | null;
}
type Handler = (call: Call) => Response | Promise<Response>;

function stubApi(handlers: Record<string, Handler>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input));
      const call: Call = {
        call: `${init.method ?? 'GET'} ${url.pathname.replace('/api/v1', '')}`,
        query: url.searchParams,
        body: init.body ? JSON.parse(String(init.body)) : undefined,
        idempotencyKey: new Headers(init.headers).get('Idempotency-Key'),
      };
      calls.push(call);
      // `GET *`: any read not named (a page whose identifier the client chose).
      const handler = handlers[call.call] ?? handlers[`${init.method ?? 'GET'} *`];
      if (!handler) throw new Error(`Unexpected API call: ${call.call}`);
      return handler(call);
    }),
  );
  return calls;
}

/** The label of a field, whatever follows it (the "required" mark). */
const labelled = (text: string) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);

const MANAGER = identityWith([PERMISSIONS.KPI_READ, PERMISSIONS.KPI_MANAGE]);
const READER = scopedIdentity([PERMISSIONS.KPI_READ]);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const MEASURE = {
  source: 'INCIDENTS' as const,
  eventTypes: '',
  severities: '',
  done: false,
  code: '',
  media: [] as SpillMedium[],
  unit: 'L' as const,
  parameters: '',
};

describe('indicator helpers', () => {
  it('reads classification codes typed with commas or spaces, in any case', () => {
    expect(parseCodes(' accident, near_miss  ACCIDENT;spill ')).toEqual([
      'ACCIDENT',
      'NEAR_MISS',
      'SPILL',
    ]);
    expect(parseCodes('  ')).toEqual([]);
  });

  it('defaults to January up to the last month ended, and checks the period', () => {
    expect(defaultPeriod(new Date(2026, 4, 20))).toEqual({ from: '2026-01', to: '2026-04' });
    expect(defaultPeriod(new Date(2026, 0, 3))).toEqual({ from: '2025-01', to: '2025-12' });
    expect(periodProblem('2026-03', '2026-01')).toBe('order');
    expect(periodProblem('2024-01', '2026-01')).toBe('length');
    expect(periodProblem('2026', '2026-01')).toBe('invalid');
    expect(periodProblem('2024-02', '2026-01')).toBeUndefined();
  });

  it('builds a content whose factor and denominator follow the formula, with no default factor', () => {
    const draft = {
      code: '',
      effectiveFrom: '2026-01',
      nameFr: ' Nom ',
      nameEn: 'Name',
      unitFr: 'u',
      unitEn: 'u',
      kind: 'LAGGING' as const,
      formula: 'RATE' as const,
      numerator: { ...MEASURE, source: 'INCIDENTS' as const, eventTypes: 'accident' },
      denominator: { ...MEASURE, source: 'ACTIONS_DUE' as const },
      population: 'OWN_STAFF' as const,
      factor: '',
      decimals: '2',
    };
    expect(contentOf(draft)).toMatchObject({
      name: { fr: 'Nom', en: 'Name' },
      numerator: { source: 'INCIDENTS', eventTypes: ['ACCIDENT'], severities: [] },
      denominator: { source: 'WORKED_HOURS', population: 'OWN_STAFF' },
      factor: null,
    });
    expect(contentOf({ ...draft, factor: '200 000' }).factor).toBe(200_000);
    expect(contentOf({ ...draft, formula: 'COUNT', factor: '200000' })).toMatchObject({
      denominator: null,
      factor: null,
    });
  });

  it('builds environmental measures: codes upper-cased, media in a fixed order, a unit, never a factor', () => {
    const draft = {
      code: '',
      effectiveFrom: '2026-01',
      nameFr: 'Nom',
      nameEn: 'Name',
      unitFr: '%',
      unitEn: '%',
      kind: 'LEADING' as const,
      formula: 'PERCENTAGE' as const,
      numerator: {
        ...MEASURE,
        source: 'EMISSION_READINGS' as const,
        parameters: 'ph, dco ph',
        done: true,
      },
      denominator: { ...MEASURE, source: 'EMISSION_READINGS' as const, parameters: 'ph dco' },
      population: 'ALL' as const,
      factor: '1000',
      decimals: '1',
    };
    expect(contentOf(draft)).toMatchObject({
      numerator: { source: 'EMISSION_READINGS', parameters: ['PH', 'DCO'], exceededOnly: true },
      denominator: { source: 'EMISSION_READINGS', parameters: ['PH', 'DCO'], exceededOnly: false },
      factor: null,
    });
    const count = { ...draft, formula: 'COUNT' as const };
    expect(
      contentOf({
        ...count,
        numerator: {
          ...MEASURE,
          source: 'SPILLED_QUANTITY',
          unit: 'M3',
          media: ['SEA', 'SOIL'],
        },
      }).numerator,
    ).toEqual({ source: 'SPILLED_QUANTITY', unit: 'M3', media: ['SOIL', 'SEA'] });
    expect(
      contentOf({ ...count, numerator: { ...MEASURE, source: 'WASTE_PRODUCED', code: ' huiles ' } })
        .numerator,
    ).toEqual({ source: 'WASTE_PRODUCED', wasteType: 'HUILES' });
    expect(
      contentOf({ ...count, numerator: { ...MEASURE, source: 'CONSUMPTION', code: 'eau' } })
        .numerator,
    ).toEqual({ source: 'CONSUMPTION', item: 'EAU' });
  });
});

describe('indicator results page', () => {
  it('shows a value with what was used, and "not computable" with its reason, never zero', async () => {
    const calls = stubApi({
      'GET /kpi/results': () =>
        jsonResponse(
          resultsView([
            result(),
            result({
              definitionId: DEF2,
              code: 'INS',
              version: { id: 'v', number: 2, effectiveFrom: '2026-02', content: PERCENT },
              numerator: 0,
              denominator: 0,
              value: null,
              reason: 'denominator_zero',
            }),
            result({
              definitionId: '0193a000-0000-7000-8000-0000000000d3',
              code: 'TF-ALL',
              siteIds: [S1, S2],
              denominator: null,
              value: null,
              reason: 'hours_missing',
              missing: [
                { siteId: S2, siteCode: 'PNR', period: '2026-02', categories: ['CONTRACTORS'] },
              ],
            }),
          ]),
        ),
    });
    renderApp('/kpi', { status: 'authenticated', identity: READER });

    const list = await screen.findByRole('list', { name: k.resultsLabel });
    expect(screen.getByRole('link', { name: fr.nav.kpi })).toBeInTheDocument();
    const query = calls[0]?.query;
    expect(query?.get('from')).toMatch(/^\d{4}-01$/);
    expect(query?.has('siteId')).toBe(false);

    // The cards themselves, not the lists of links inside them.
    const [rate, zero, missing] = Array.from(list.children) as HTMLElement[];
    expect(rate).toHaveTextContent('12,00par million d’heures');
    expect(rate).toHaveTextContent(
      '3 — Incidents survenus (déclarés, non rejetés) — types : ACCIDENT',
    );
    expect(rate).toHaveTextContent('250 000');
    expect(rate).toHaveTextContent('Numérateur × 1 000 000 ÷ heures travaillées');
    expect(
      within(rate!).getByRole('link', { name: /TF, version 1 \(depuis janvier 2026\)/ }),
    ).toHaveAttribute('href', `/kpi/definitions/${DEF}`);

    expect(within(zero!).getByText(k.notComputable.label)).toBeInTheDocument();
    expect(zero).toHaveTextContent(k.notComputable.denominator_zero);
    expect(zero).not.toHaveTextContent('0,0 %');

    expect(missing).toHaveTextContent(k.notComputable.hours_missing);
    expect(missing).toHaveTextContent(k.notMeasured);
    expect(within(missing!).getByRole('list', { name: k.missingTitle })).toHaveTextContent(
      'PNR — février 2026 : Sous-traitants',
    );
    expect(missing).toHaveTextContent('2 sites');
  });

  it('a consumption not entered is never zero: not computable, with the cells missing and no records', async () => {
    const WATER: KpiDefinitionContent = {
      name: { fr: 'DÉMO Eau consommée', en: 'DEMO Water consumed' },
      unit: { fr: 'm³', en: 'm³' },
      kind: 'LAGGING',
      formula: 'COUNT',
      numerator: { source: 'CONSUMPTION', item: 'DEMO_EAU' },
      denominator: null,
      factor: null,
      decimals: 0,
    };
    const SPILLS: KpiDefinitionContent = {
      ...WATER,
      name: { fr: 'DÉMO Déversements', en: 'DEMO Spills' },
      unit: { fr: 'déversements', en: 'spills' },
      numerator: { source: 'SPILLS', media: ['SEA'] },
    };
    stubApi({
      'GET /kpi/results': () =>
        jsonResponse(
          resultsView([
            result({
              code: 'EAU',
              version: { id: 'v', number: 1, effectiveFrom: '2026-01', content: WATER },
              numerator: null,
              denominator: null,
              value: null,
              reason: 'consumption_missing',
              missingConsumptions: [
                { siteId: S1, siteCode: 'LBV', period: '2026-03', item: 'DEMO_EAU' },
              ],
            }),
            result({
              definitionId: DEF2,
              code: 'DEV',
              version: { id: 'w', number: 1, effectiveFrom: '2026-01', content: SPILLS },
              numerator: 2,
              denominator: null,
              value: 2,
            }),
          ]),
        ),
    });
    renderApp('/kpi', { status: 'authenticated', identity: READER });

    const list = await screen.findByRole('list', { name: k.resultsLabel });
    const [water, spills] = Array.from(list.children) as HTMLElement[];
    expect(within(water!).getByText(k.notComputable.label)).toBeInTheDocument();
    expect(water).toHaveTextContent(k.notComputable.consumption_missing);
    expect(water).toHaveTextContent('Consommation saisie — poste : DEMO_EAU');
    expect(
      within(water!).getByRole('list', { name: k.missingConsumptionsTitle }),
    ).toHaveTextContent('mars 2026 : DEMO_EAU');
    expect(within(water!).queryByRole('link', { name: k.records.numeratorLink })).toBeNull();

    expect(spills).toHaveTextContent('Déversements survenus — milieux : Mer');
    expect(
      within(spills!).getByRole('link', { name: k.records.numeratorLink }),
    ).toBeInTheDocument();
  });

  it('asks for one site, and refuses a period in the wrong order without calling', async () => {
    const calls = stubApi({ 'GET /kpi/results': () => jsonResponse(resultsView([result()])) });
    const { user } = renderApp('/kpi', { status: 'authenticated', identity: READER });

    await screen.findByRole('option', { name: 'PNR — DÉMO Base Pointe-Noire' });
    await user.selectOptions(screen.getByLabelText(k.site), 'PNR — DÉMO Base Pointe-Noire');
    await waitFor(() => expect(calls.at(-1)?.query.get('siteId')).toBe(S2));

    const count = calls.length;
    const from = screen.getByLabelText(k.from);
    await user.clear(from);
    await user.type(from, '2099-01');
    expect(await screen.findByText(k.period.order)).toBeInTheDocument();
    expect(calls).toHaveLength(count);
  });

  it('a reader sees the definitions but neither creates nor changes one', async () => {
    stubApi({
      'GET /kpi/definitions': () => jsonResponse([definition()]),
      [`GET /kpi/definitions/${DEF}`]: () => jsonResponse(definition({ canManage: false })),
    });
    const { user } = renderApp('/kpi/definitions', { status: 'authenticated', identity: READER });

    const link = await screen.findByRole('link', { name: 'TF' });
    expect(screen.getByText('Version 1, depuis janvier 2026')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: k.definitions.new })).toBeNull();
    await user.click(link);
    expect(await screen.findByText(k.definitions.versions)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: k.definitions.newVersion })).toBeNull();
    expect(screen.queryByRole('button', { name: k.definitions.archive })).toBeNull();
  });
});

describe('indicator definitions', () => {
  it('creates an indicator: the factor has no default and must be chosen', async () => {
    const calls = stubApi({
      'POST /kpi/definitions': ({ body }) =>
        jsonResponse(definition({ id: (body as { id: string }).id, code: 'TF-200K' }), 201),
      'GET *': () => jsonResponse(definition({ code: 'TF-200K' })),
    });
    const { user, router } = renderApp('/kpi/definitions/new', {
      status: 'authenticated',
      identity: MANAGER,
    });

    await user.type(await screen.findByLabelText(labelled(k.form.code)), 'tf-200k');
    await user.type(screen.getByLabelText(labelled(k.form.nameFr)), 'DÉMO Taux 200k');
    await user.type(screen.getByLabelText(labelled(k.form.nameEn)), 'DEMO Rate 200k');
    await user.type(screen.getByLabelText(labelled(k.form.unitFr)), 'par 200 000 h');
    await user.type(screen.getByLabelText(labelled(k.form.unitEn)), 'per 200,000 h');
    await user.type(screen.getByLabelText(labelled(k.form.eventTypes)), 'accident');
    expect(screen.getByLabelText(labelled(k.form.factor))).toHaveValue('');
    await user.click(screen.getByRole('button', { name: k.form.create }));
    expect(await screen.findByText(k.form.factorInvalid)).toBeInTheDocument();
    expect(calls.filter((call) => call.call.startsWith('POST'))).toHaveLength(0);

    await user.type(screen.getByLabelText(labelled(k.form.factor)), '200 000');
    await user.click(screen.getByRole('button', { name: k.form.create }));

    const post = calls.find((call) => call.call === 'POST /kpi/definitions');
    const id = (post?.body as { id: string }).id;
    await waitFor(() => expect(router.state.location.pathname).toBe(`/kpi/definitions/${id}`));
    expect(post?.idempotencyKey).toBeTruthy();
    expect(post?.body).toEqual({
      id: expect.any(String) as unknown as string,
      code: 'TF-200K',
      effectiveFrom: `${String(new Date().getFullYear())}-01`,
      content: {
        name: { fr: 'DÉMO Taux 200k', en: 'DEMO Rate 200k' },
        unit: { fr: 'par 200 000 h', en: 'per 200,000 h' },
        kind: 'LAGGING',
        formula: 'RATE',
        numerator: { source: 'INCIDENTS', eventTypes: ['ACCIDENT'], severities: [] },
        denominator: { source: 'WORKED_HOURS', population: 'ALL' },
        factor: 200_000,
        decimals: 2,
      },
    });
  });

  it('adds a version from a month on, with the version read, and shows the server refusal', async () => {
    let refused = true;
    let current = definition();
    const calls = stubApi({
      [`GET /kpi/definitions/${DEF}`]: () => jsonResponse(current),
      [`POST /kpi/definitions/${DEF}/versions`]: () => {
        if (refused) {
          refused = false;
          return jsonResponse(
            {
              code: 'BAD_REQUEST',
              message: 'developer message',
              details: { reason: 'unknown_classification', codes: ['NOPE'] },
            },
            400,
          );
        }
        const next = version(2, '2026-07', { ...RATE, factor: 200_000 });
        current = definition({
          latest: next,
          versions: [next, version(1, '2026-01', RATE)],
          version: 2,
        });
        return jsonResponse(current, 201);
      },
    });
    const { user } = renderApp(`/kpi/definitions/${DEF}`, {
      status: 'authenticated',
      identity: MANAGER,
    });

    await user.click(await screen.findByRole('button', { name: k.definitions.newVersion }));
    const factor = screen.getByLabelText(labelled(k.form.factor));
    expect(factor).toHaveValue('1000000');
    await user.clear(factor);
    await user.type(factor, '200000');
    const month = screen.getByLabelText(labelled(k.form.effectiveFrom));
    expect(month).toHaveAttribute('min', '2026-01');
    await user.clear(month);
    await user.type(month, '2026-07');
    await user.click(screen.getByRole('button', { name: k.form.saveVersion }));
    expect(
      await screen.findByText('Ces codes de classification n’existent pas : NOPE.'),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: k.form.saveVersion }));
    expect(
      await screen.findByRole('heading', { name: /Version 2, depuis juillet 2026/ }),
    ).toBeInTheDocument();
    const posts = calls.filter((call) => call.call.startsWith('POST'));
    expect(posts[1]?.body).toMatchObject({
      version: 1,
      effectiveFrom: '2026-07',
      content: { factor: 200_000 },
    });
    expect(posts[1]?.idempotencyKey).toBe(posts[0]?.idempotencyKey);
  });

  it('archives after confirmation, then restores', async () => {
    let current = definition();
    const calls = stubApi({
      [`GET /kpi/definitions/${DEF}`]: () => jsonResponse(current),
      [`POST /kpi/definitions/${DEF}/archive`]: () => {
        current = definition({ archived: true, version: 2 });
        return jsonResponse(current);
      },
      [`POST /kpi/definitions/${DEF}/restore`]: () => {
        current = definition({ version: 3 });
        return jsonResponse(current);
      },
    });
    const { user } = renderApp(`/kpi/definitions/${DEF}`, {
      status: 'authenticated',
      identity: MANAGER,
    });

    await user.click(await screen.findByRole('button', { name: k.definitions.archive }));
    const dialog = await screen.findByRole('alertdialog', { name: k.definitions.archiveTitle });
    await user.click(within(dialog).getByRole('button', { name: k.definitions.archive }));
    expect(await screen.findByText(k.definitions.archivedNotice)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: k.definitions.newVersion })).toBeNull();
    await user.click(screen.getByRole('button', { name: k.definitions.restore }));
    await waitFor(() => expect(screen.queryByText(k.definitions.archivedNotice)).toBeNull());
    expect(calls.filter((call) => call.call.startsWith('POST')).map((call) => call.body)).toEqual([
      { version: 1 },
      { version: 2 },
    ]);
  });
});
