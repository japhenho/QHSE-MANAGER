import {
  type DashboardView,
  type KpiDefinitionContent,
  type KpiRecordsView,
  type KpiResult,
  PERMISSIONS,
} from '@qhse/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { identityWith, jsonResponse, renderApp } from '../../test/render-app';

const fr = translations.fr;
const d = fr.dashboard;
const k = fr.kpi;
const S1 = '0193a000-0000-7000-8000-0000000000e1';
const S2 = '0193a000-0000-7000-8000-0000000000e2';
const DEF = '0193a000-0000-7000-8000-0000000000d1';
const ACTION = '0193a000-0000-7000-8000-0000000000a1';
const INCIDENT = '0193a000-0000-7000-8000-0000000000b1';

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

const month = (
  period: string,
  value: number | null,
  numerator: number,
  denominator: number,
): KpiResult['months'][number] => ({
  period,
  versionNumber: 1,
  numerator,
  denominator,
  value,
  reason: value === null ? 'denominator_zero' : null,
});

const INDICATOR: KpiResult = {
  definitionId: DEF,
  code: 'DEMO-INSPECTIONS',
  version: { id: 'v1', number: 1, effectiveFrom: '2026-01', content: PERCENT },
  period: { from: '2026-01', to: '2026-03' },
  siteIds: [S1],
  numerator: 3,
  denominator: 4,
  value: 75,
  reason: null,
  missing: [],
  missingConsumptions: [],
  months: [month('2026-01', 50, 1, 2), month('2026-02', null, 0, 0), month('2026-03', 100, 2, 2)],
};

const SITES = [
  { id: S1, code: 'DJE', name: 'DÉMO Terminal Djeno' },
  { id: S2, code: 'PNR', name: 'DÉMO Base Pointe-Noire' },
];

function view(overrides: Partial<DashboardView> = {}): DashboardView {
  return { from: '2026-01', to: '2026-03', sites: SITES, ...overrides };
}

interface Call {
  call: string;
  query: URLSearchParams;
}

function stubApi(handlers: Record<string, (call: Call) => Response>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input));
      const call = {
        call: `${init.method ?? 'GET'} ${url.pathname.replace('/api/v1', '')}`,
        query: url.searchParams,
      };
      calls.push(call);
      const handler = handlers[call.call];
      if (!handler) throw new Error(`Unexpected API call: ${call.call}`);
      return handler(call);
    }),
  );
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('dashboard', () => {
  it('shows the widgets the server sent, each leading to its list and its records', async () => {
    const calls = stubApi({
      'GET /dashboard': () =>
        jsonResponse(
          view({
            indicators: [INDICATOR],
            overdueActions: {
              total: 7,
              items: [
                {
                  id: ACTION,
                  number: 'CAPA-0001',
                  title: 'DÉMO Remplacer le garde-corps',
                  status: 'OPEN',
                  siteName: 'DÉMO Terminal Djeno',
                  date: '2026-01-10',
                  timeZone: 'Africa/Brazzaville',
                },
              ],
            },
            myActions: { total: 0, items: [] },
          }),
        ),
    });
    renderApp('/');

    expect(await screen.findByRole('heading', { level: 1, name: d.title })).toBeInTheDocument();
    const lists = await screen.findByRole('list', { name: d.listsLabel });
    const overdue = within(lists).getByRole('region', { name: d.lists.overdueActions.title });
    expect(within(overdue).getByRole('link', { name: 'CAPA-0001' })).toHaveAttribute(
      'href',
      `/capa/${ACTION}`,
    );
    expect(overdue).toHaveTextContent('DÉMO Remplacer le garde-corps');
    expect(overdue).toHaveTextContent('10/01/2026');
    expect(within(overdue).getByRole('link', { name: 'Voir les 7 dans la liste' })).toHaveAttribute(
      'href',
      '/capa?overdue=true',
    );
    const mine = within(lists).getByRole('region', { name: d.lists.myActions.title });
    expect(mine).toHaveTextContent(d.lists.myActions.empty);
    // Widgets the server did not send are not shown.
    expect(
      screen.queryByRole('region', { name: d.lists.incidentsToProcess.title }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: d.lists.overdueInspections.title }),
    ).not.toBeInTheDocument();

    // The indicator: its value, its definition, and the way to the records it counts.
    const card = screen.getByRole('region', { name: 'DÉMO Inspections réalisées' });
    expect(card).toHaveTextContent('75,0%');
    expect(card).toHaveTextContent(k.formulaText.PERCENTAGE);
    expect(within(card).getByRole('link', { name: k.records.numeratorLink })).toHaveAttribute(
      'href',
      `/kpi/records?definitionId=${DEF}&from=2026-01&to=2026-03`,
    );
    expect(within(card).getByRole('link', { name: k.records.denominatorLink })).toHaveAttribute(
      'href',
      `/kpi/records?definitionId=${DEF}&from=2026-01&to=2026-03&measure=denominator`,
    );
    // The trend, loaded on demand: February is not computable, never drawn as zero.
    const chart = await within(card).findByRole('img', {
      name: 'Évolution mensuelle — DÉMO Inspections réalisées',
    });
    expect(chart.querySelectorAll('[data-testid="not-computable-mark"]')).toHaveLength(1);
    expect(chart.querySelectorAll('polyline')).toHaveLength(0);
    expect(card).toHaveTextContent(k.trend.notComputableKey);
    const table = within(card).getByRole('table');
    const rows = within(table).getAllByRole('row');
    expect(rows[2]).toHaveTextContent(
      `février 2026${k.notComputable.label} — ${k.notComputable.denominator_zero}00v1`,
    );
    expect(rows[1]).toHaveTextContent('janvier 202650,012v1');
    expect(calls.map((call) => call.call)).toEqual(['GET /dashboard']);
    expect(calls[0]?.query.get('from')).toMatch(/^\d{4}-01$/);
  });

  it('narrows to a site: the lists lead to the same site, an indicator outside the scope says so', async () => {
    const calls = stubApi({
      'GET /dashboard': ({ query }) =>
        jsonResponse(
          query.get('siteId')
            ? view({
                indicators: [
                  {
                    ...INDICATOR,
                    siteIds: [],
                    numerator: null,
                    denominator: null,
                    value: null,
                    reason: 'no_site',
                    months: [],
                  },
                ],
                incidentsToProcess: {
                  total: 1,
                  items: [
                    {
                      id: INCIDENT,
                      number: 'INC-0001',
                      title: null,
                      status: 'SUBMITTED',
                      siteName: 'DÉMO Base Pointe-Noire',
                      date: '2026-02-03T07:00:00.000Z',
                      timeZone: 'Africa/Brazzaville',
                    },
                  ],
                },
              })
            : view({ indicators: [INDICATOR], incidentsToProcess: { total: 0, items: [] } }),
        ),
    });
    const { user } = renderApp('/');
    await screen.findByRole('option', { name: 'PNR — DÉMO Base Pointe-Noire' });
    await user.selectOptions(screen.getByLabelText(k.site), S2);

    const incidents = await screen.findByRole('region', {
      name: d.lists.incidentsToProcess.title,
    });
    await within(incidents).findByRole('link', { name: 'INC-0001' });
    expect(incidents).toHaveTextContent('03/02/2026 08:00 UTC+1');
    expect(within(incidents).getByRole('link', { name: 'Voir dans la liste' })).toHaveAttribute(
      'href',
      `/incidents?status=SUBMITTED&siteId=${S2}`,
    );
    const card = screen.getByRole('region', { name: 'DÉMO Inspections réalisées' });
    expect(card).toHaveTextContent(k.notComputable.label);
    expect(card).toHaveTextContent(d.indicatorNotOnSite);
    expect(card).not.toHaveTextContent('0,0');
    expect(calls.at(-1)?.query.get('siteId')).toBe(S2);
  });

  it('without any widget, says so instead of showing an empty page', async () => {
    stubApi({ 'GET /dashboard': () => jsonResponse(view({ sites: [] })) });
    renderApp('/', { status: 'authenticated', identity: identityWith([]) });
    expect(await screen.findByText(d.empty)).toBeInTheDocument();
    expect(screen.queryByLabelText(k.from)).not.toBeInTheDocument();
  });
});

describe('records counted by an indicator', () => {
  const READER = identityWith([PERMISSIONS.KPI_READ]);

  it('lists what is counted where the user reads the domain, and counts the rest', async () => {
    const records: KpiRecordsView = {
      definitionId: DEF,
      code: 'DEMO-INSPECTIONS',
      version: INDICATOR.version,
      measure: 'denominator',
      period: { from: '2026-01', to: '2026-03' },
      counted: 4,
      items: [
        {
          type: 'INSPECTION',
          id: ACTION,
          number: 'INS-0001',
          title: null,
          status: 'PLANNED',
          siteCode: 'DJE',
          date: '2026-02-05',
          timeZone: 'Africa/Brazzaville',
        },
      ],
      visibleTotal: 1,
      hidden: 3,
    };
    const calls = stubApi({ 'GET /kpi/records': () => jsonResponse(records) });
    renderApp(`/kpi/records?definitionId=${DEF}&from=2026-01&to=2026-03&measure=denominator`, {
      status: 'authenticated',
      identity: READER,
    });

    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'Enregistrements comptés — DÉMO Inspections réalisées',
      }),
    ).toBeInTheDocument();
    expect(calls[0]?.query.get('measure')).toBe('denominator');
    expect(
      screen.getByText('L’indicateur compte 4 enregistrements sur votre périmètre.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/3 enregistrements comptés se trouvent sur des sites/),
    ).toBeInTheDocument();
    const table = screen.getByRole('table', { name: k.records.caption });
    expect(within(table).getByRole('link', { name: 'INS-0001' })).toHaveAttribute(
      'href',
      `/inspections/${ACTION}`,
    );
    expect(table).toHaveTextContent('05/02/2026');
    expect(screen.getByRole('link', { name: k.records.numeratorLink })).toHaveAttribute(
      'href',
      `/kpi/records?definitionId=${DEF}&from=2026-01&to=2026-03`,
    );
  });

  it('refuses an incomplete link without calling the API', async () => {
    const calls = stubApi({});
    renderApp('/kpi/records?definitionId=nope&from=2026-01&to=2026-03', {
      status: 'authenticated',
      identity: READER,
    });
    expect(await screen.findByText(k.records.invalidLink)).toBeInTheDocument();
    expect(calls).toEqual([]);
  });
});

describe('lists opened from the dashboard', () => {
  it('the actions list reads its filters from the address, and the site filter can be removed', async () => {
    const calls = stubApi({
      'GET /capa': () => jsonResponse({ items: [], page: 1, pageSize: 20, total: 0 }),
    });
    const { user } = renderApp(`/capa?mine=true&active=true&siteId=${S1}&status=BOGUS`, {
      status: 'authenticated',
      identity: identityWith([PERMISSIONS.CAPA_READ]),
    });
    await waitFor(() => expect(calls).toHaveLength(1));
    const first = calls[0]?.query;
    expect(first?.get('mine')).toBe('true');
    expect(first?.get('active')).toBe('true');
    expect(first?.get('siteId')).toBe(S1);
    expect(first?.has('status')).toBe(false);
    expect(await screen.findByLabelText(fr.capa.filters.active)).toBeChecked();

    await user.click(screen.getByRole('button', { name: fr.lists.siteFilter.clear }));
    await waitFor(() => expect(calls.at(-1)?.query.has('siteId')).toBe(false));
    expect(screen.queryByText(fr.lists.siteFilter.text)).not.toBeInTheDocument();
  });

  it('the incidents and inspections lists read theirs too', async () => {
    const empty = () => jsonResponse({ items: [], page: 1, pageSize: 20, total: 0 });
    const calls = stubApi({ 'GET /incidents': empty, 'GET /inspections': empty });
    renderApp(`/incidents?status=SUBMITTED&siteId=${S2}`, {
      status: 'authenticated',
      identity: identityWith([PERMISSIONS.INCIDENT_READ, PERMISSIONS.INSPECTION_READ]),
    });
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.query.get('status')).toBe('SUBMITTED');
    expect(calls[0]?.query.get('siteId')).toBe(S2);
    expect(await screen.findByLabelText(fr.incidents.filters.status)).toHaveValue('SUBMITTED');
  });
});
