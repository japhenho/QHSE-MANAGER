import {
  PERMISSIONS,
  type RiskAssessmentView,
  type RiskMatrixDefinition,
  type RiskSummary,
  type RiskView,
} from '@qhse/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { identityWith, jsonResponse, renderApp, scopedIdentity } from '../../test/render-app';

const fr = translations.fr;
const r = fr.risks;
const RISK = '0193a000-0000-7000-8000-000000000501';
const ASSESSMENT = '0193a000-0000-7000-8000-000000000502';
const SITE = '0193a000-0000-7000-8000-0000000000e1';
const PERSON = { id: '0193a000-0000-7000-8000-000000000011', email: 'demo.user@example.test' };

/** 2 × 2: LOW only for the lowest cell; HIGH demands measures. */
const MATRIX: RiskMatrixDefinition = {
  likelihood: [
    { labels: { fr: 'DÉMO Rare', en: 'DEMO Rare' } },
    { labels: { fr: 'DÉMO Fréquent', en: 'DEMO Frequent' } },
  ],
  severity: [
    { labels: { fr: 'DÉMO Mineure', en: 'DEMO Minor' } },
    { labels: { fr: 'DÉMO Grave', en: 'DEMO Serious' } },
  ],
  levels: [
    {
      code: 'LOW',
      labels: { fr: 'DÉMO Faible', en: 'DEMO Low' },
      color: 'green',
      requiresMeasures: false,
    },
    {
      code: 'HIGH',
      labels: { fr: 'DÉMO Élevé', en: 'DEMO High' },
      color: 'red',
      requiresMeasures: true,
    },
  ],
  grid: [
    ['LOW', 'HIGH'],
    ['HIGH', 'HIGH'],
  ],
};
const [LOW, HIGH] = MATRIX.levels;

const SUMMARY: RiskSummary = {
  id: RISK,
  number: 'RSK-0001',
  status: 'ACTIVE',
  siteId: SITE,
  siteName: 'Terminal Djeno',
  siteTimeZone: 'Africa/Brazzaville',
  activity: 'DÉMO Levage',
  hazard: 'DÉMO Chute de charge',
  initialLevel: HIGH ?? null,
  residualLevel: LOW ?? null,
  assessedAt: '2026-12-01T09:00:00.000Z',
  createdAt: '2026-11-30T09:00:00.000Z',
  updatedAt: '2026-12-01T09:00:00.000Z',
};

function risk(overrides: Partial<RiskView> = {}): RiskView {
  return {
    ...SUMMARY,
    consequences: 'DÉMO Écrasement',
    companyName: 'DÉMO Société',
    createdBy: PERSON,
    archivedAt: null,
    version: 1,
    assessments: [],
    availableActions: ['archive'],
    canManage: true,
    initialLevel: null,
    residualLevel: null,
    assessedAt: null,
    ...overrides,
  };
}

function assessment(overrides: Partial<RiskAssessmentView> = {}): RiskAssessmentView {
  return {
    id: ASSESSMENT,
    number: 1,
    status: 'DRAFT',
    initialLevel: null,
    residualLevel: null,
    createdAt: '2026-12-01T09:00:00.000Z',
    createdBy: PERSON,
    validatedAt: null,
    validatedBy: null,
    riskId: RISK,
    riskNumber: 'RSK-0001',
    initial: { likelihood: null, severity: null },
    residual: { likelihood: null, severity: null },
    measures: [],
    matrix: {
      matrixId: '0193a000-0000-7000-8000-000000000301',
      versionId: '0193a000-0000-7000-8000-000000000303',
      number: 1,
      origin: 'tenant',
      definition: MATRIX,
    },
    blockers: ['assessment_incomplete'],
    siteTimeZone: 'Africa/Brazzaville',
    version: 1,
    availableActions: [],
    canEdit: true,
    ...overrides,
  };
}

const page = <T,>(items: T[]) =>
  jsonResponse({ items, page: 1, pageSize: 25, total: items.length });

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
    'GET /risks': () => page([SUMMARY]),
    'GET /risks/creation-sites': () =>
      jsonResponse([
        {
          id: SITE,
          name: 'Terminal Djeno',
          companyName: 'DÉMO Société',
          timeZone: 'Africa/Brazzaville',
        },
      ]),
    [`GET /risks/${RISK}`]: () => jsonResponse(risk()),
    [`GET /risks/${RISK}/history`]: () =>
      jsonResponse([
        {
          id: '0193a000-0000-7000-8000-000000000601',
          occurredAt: '2026-11-30T09:00:00.000Z',
          action: 'risk.created',
          actorEmail: PERSON.email,
          assessmentNumber: null,
          fromStatus: null,
          toStatus: 'ACTIVE',
          reason: null,
        },
      ]),
    'GET /capa': () => page([]),
    [`GET /risks/${RISK}/assessments/${ASSESSMENT}`]: () => jsonResponse(assessment()),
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
  PERMISSIONS.RISK_READ,
  PERMISSIONS.RISK_MANAGE,
  PERMISSIONS.RISK_VALIDATE,
  PERMISSIONS.CAPA_READ,
  PERMISSIONS.CAPA_MANAGE,
]);
const READER = scopedIdentity([PERMISSIONS.RISK_READ]);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('risk register', () => {
  it('lists each risk with its levels, labelled, and offers a new one to a manager', async () => {
    const calls = stubApi();
    renderApp('/risks', { status: 'authenticated', identity: MANAGER });

    const row = (await screen.findByRole('link', { name: 'RSK-0001' })).closest(
      'tr',
    ) as HTMLElement;
    expect(within(row).getByText('DÉMO Élevé')).toBeInTheDocument();
    expect(within(row).getByText('DÉMO Faible')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: fr.nav.risks })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: r.create.open })).toBeInTheDocument();
    expect(calls.find((call) => call.call === 'GET /risks')?.search).toContain('status=ACTIVE');
  });

  it('asks for the risks not assessed', async () => {
    const calls = stubApi();
    const { user } = renderApp('/risks', { status: 'authenticated', identity: READER });

    await screen.findByRole('link', { name: 'RSK-0001' });
    expect(screen.queryByRole('link', { name: r.create.open })).toBeNull();
    await user.click(screen.getByLabelText(r.filters.unassessed));
    await waitFor(() =>
      expect(calls.filter((call) => call.call === 'GET /risks').at(-1)?.search).toContain(
        'unassessed=true',
      ),
    );
  });

  it('records a risk on the chosen site and opens it', async () => {
    const calls = stubApi({ 'POST /risks': () => jsonResponse(risk(), 201) });
    const { user, router } = renderApp('/risks/new', {
      status: 'authenticated',
      identity: MANAGER,
    });

    await screen.findByRole('option', { name: 'DÉMO Société — Terminal Djeno' });
    await user.selectOptions(screen.getByLabelText(r.fields.site), SITE);
    await user.type(screen.getByLabelText(r.fields.activity), 'DÉMO Levage');
    await user.type(screen.getByLabelText(r.fields.hazard), 'DÉMO Chute de charge');
    await user.click(screen.getByRole('button', { name: r.create.confirm }));
    expect(await screen.findAllByText(r.fields.required)).toHaveLength(1);
    expect(calls.some((call) => call.call === 'POST /risks')).toBe(false);

    await user.type(screen.getByLabelText(r.fields.consequences), 'DÉMO Écrasement');
    await user.click(screen.getByRole('button', { name: r.create.confirm }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/risks/${RISK}`));
    const post = calls.find((call) => call.call === 'POST /risks');
    expect(post?.idempotencyKey).toBeTruthy();
    expect(post?.body).toMatchObject({
      id: expect.any(String),
      siteId: SITE,
      activity: 'DÉMO Levage',
      hazard: 'DÉMO Chute de charge',
      consequences: 'DÉMO Écrasement',
    });
  });
});

describe('risk page', () => {
  it('archives a risk only with a reason', async () => {
    const calls = stubApi({
      [`POST /risks/${RISK}/transitions`]: () =>
        jsonResponse(
          risk({
            status: 'ARCHIVED',
            archivedAt: '2026-12-02T09:00:00.000Z',
            availableActions: ['restore'],
            version: 2,
          }),
        ),
    });
    const { user } = renderApp(`/risks/${RISK}`, { status: 'authenticated', identity: MANAGER });

    await user.click(await screen.findByRole('button', { name: r.transitions.archive.label }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: r.transitions.archive.confirm }));
    expect(within(dialog).getByText(r.fields.required)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(r.transitions.reason), 'DÉMO Activité arrêtée');
    await user.click(within(dialog).getByRole('button', { name: r.transitions.archive.confirm }));

    expect(
      await screen.findByRole('button', { name: r.transitions.restore.label }),
    ).toBeInTheDocument();
    expect(calls.find((call) => call.call === `POST /risks/${RISK}/transitions`)?.body).toEqual({
      action: 'archive',
      version: 1,
      reason: 'DÉMO Activité arrêtée',
    });
  });

  it('opens a first assessment and links the actions of the risk', async () => {
    const calls = stubApi({
      [`POST /risks/${RISK}/assessments`]: () => jsonResponse(assessment(), 201),
    });
    const { user, router } = renderApp(`/risks/${RISK}`, {
      status: 'authenticated',
      identity: MANAGER,
    });

    expect(await screen.findByText(r.assessments.none)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: r.actionsBlock.create })).toHaveAttribute(
      'href',
      `/capa/new?riskId=${RISK}`,
    );
    const capa = calls.find((call) => call.call === 'GET /capa')?.search ?? '';
    expect(capa).toContain('sourceType=RISK');
    expect(capa).toContain(`sourceId=${RISK}`);

    await user.click(screen.getByRole('button', { name: r.assessments.assess }));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/risks/${RISK}/assessments/${ASSESSMENT}`),
    );
    expect(calls.find((call) => call.call === `POST /risks/${RISK}/assessments`)?.body).toEqual({
      id: expect.any(String),
    });
  });

  it('shows a reader the risk without any change', async () => {
    stubApi({
      [`GET /risks/${RISK}`]: () => jsonResponse(risk({ canManage: false, availableActions: [] })),
    });
    renderApp(`/risks/${RISK}`, { status: 'authenticated', identity: READER });

    expect(await screen.findByText(r.history.created)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: r.transitions.archive.label })).toBeNull();
    expect(screen.queryByRole('button', { name: r.assessments.assess })).toBeNull();
    expect(screen.queryByRole('heading', { name: r.edit.title })).toBeNull();
  });
});

describe('risk assessment', () => {
  it('rates a draft, shows the levels as chosen and asks for a measure where needed', async () => {
    const saved = assessment({
      initial: { likelihood: 2, severity: 2 },
      residual: { likelihood: 1, severity: 1 },
      measures: [{ description: 'DÉMO Balisage de la zone', status: 'EXISTING' }],
      initialLevel: HIGH ?? null,
      residualLevel: LOW ?? null,
      blockers: [],
      availableActions: ['validate'],
      version: 2,
    });
    const calls = stubApi({
      [`PATCH /risks/${RISK}/assessments/${ASSESSMENT}`]: () => jsonResponse(saved),
    });
    const { user } = renderApp(`/risks/${RISK}/assessments/${ASSESSMENT}`, {
      status: 'authenticated',
      identity: MANAGER,
    });

    const initial = (
      await screen.findByRole('heading', { name: r.assessment.initial.title })
    ).closest('section') as HTMLElement;
    const residual = screen
      .getByRole('heading', { name: r.assessment.residual.title })
      .closest('section') as HTMLElement;
    await user.selectOptions(within(initial).getByLabelText(r.assessment.likelihood), '2');
    await user.selectOptions(within(initial).getByLabelText(r.assessment.severity), '2');
    expect(within(initial).getByText('DÉMO Élevé')).toBeInTheDocument();
    expect(within(initial).getByText(r.assessment.requiresMeasures)).toBeInTheDocument();
    await user.selectOptions(within(residual).getByLabelText(r.assessment.likelihood), '1');
    await user.selectOptions(within(residual).getByLabelText(r.assessment.severity), '1');
    expect(within(residual).getByText('DÉMO Faible')).toBeInTheDocument();
    expect(screen.getByText(r.blockers.measures_required)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: r.measures.add }));
    await user.type(
      screen.getByLabelText(r.measures.description.replace('{{rank}}', '1')),
      'DÉMO Balisage de la zone',
    );
    expect(screen.getByText(r.assessment.ready)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: r.assessment.save }));

    expect(await screen.findByRole('button', { name: r.assessment.validate.label })).toBeEnabled();
    const patch = calls.find(
      (call) => call.call === `PATCH /risks/${RISK}/assessments/${ASSESSMENT}`,
    );
    expect(patch?.idempotencyKey).toBeTruthy();
    expect(patch?.body).toEqual({
      version: 1,
      initial: { likelihood: 2, severity: 2 },
      residual: { likelihood: 1, severity: 1 },
      measures: [{ description: 'DÉMO Balisage de la zone', status: 'EXISTING' }],
    });
  });

  it('validates a saved draft only, after confirmation', async () => {
    const ready = assessment({
      initial: { likelihood: 1, severity: 1 },
      residual: { likelihood: 1, severity: 1 },
      initialLevel: LOW ?? null,
      residualLevel: LOW ?? null,
      blockers: [],
      availableActions: ['validate'],
    });
    const calls = stubApi({
      [`GET /risks/${RISK}/assessments/${ASSESSMENT}`]: () => jsonResponse(ready),
      [`POST /risks/${RISK}/assessments/${ASSESSMENT}/transitions`]: () =>
        jsonResponse({
          ...ready,
          status: 'VALIDATED',
          validatedAt: '2026-12-02T09:00:00.000Z',
          validatedBy: PERSON,
          availableActions: [],
          canEdit: false,
          version: 2,
        }),
    });
    const { user } = renderApp(`/risks/${RISK}/assessments/${ASSESSMENT}`, {
      status: 'authenticated',
      identity: MANAGER,
    });

    const validate = await screen.findByRole('button', { name: r.assessment.validate.label });
    await user.click(screen.getByRole('button', { name: r.measures.add }));
    expect(validate).toBeDisabled();
    expect(screen.getByText(r.assessment.saveFirst)).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: r.measures.removeOne.replace('{{rank}}', '1') }),
    );
    expect(validate).toBeEnabled();

    await user.click(validate);
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: r.assessment.validate.confirm }));

    expect(await screen.findByText(r.assessmentStatuses.VALIDATED)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: r.assessment.save })).toBeNull();
    expect(
      calls.find(
        (call) => call.call === `POST /risks/${RISK}/assessments/${ASSESSMENT}/transitions`,
      )?.body,
    ).toEqual({ action: 'validate', version: 1 });
  });

  it('shows a validated assessment read-only, on the matrix version it used', async () => {
    stubApi({
      [`GET /risks/${RISK}/assessments/${ASSESSMENT}`]: () =>
        jsonResponse(
          assessment({
            status: 'VALIDATED',
            initial: { likelihood: 2, severity: 1 },
            residual: { likelihood: 1, severity: 1 },
            measures: [{ description: 'DÉMO Élingues contrôlées', status: 'PLANNED' }],
            initialLevel: HIGH ?? null,
            residualLevel: LOW ?? null,
            blockers: [],
            validatedAt: '2026-12-02T09:00:00.000Z',
            validatedBy: PERSON,
            canEdit: false,
          }),
        ),
    });
    renderApp(`/risks/${RISK}/assessments/${ASSESSMENT}`, {
      status: 'authenticated',
      identity: READER,
    });

    expect(await screen.findByText('2 — DÉMO Fréquent')).toBeInTheDocument();
    expect(screen.getByText('DÉMO Élingues contrôlées')).toBeInTheDocument();
    expect(screen.getByText(`(${r.measures.statuses.PLANNED})`)).toBeInTheDocument();
    expect(
      screen.getByText(r.assessment.matrix.tenant.replace('{{number}}', '1')),
    ).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: r.assessment.likelihood })).toBeNull();
    expect(screen.queryByRole('button', { name: r.measures.add })).toBeNull();
  });

  it('warns that no matrix applies', async () => {
    stubApi({
      [`GET /risks/${RISK}/assessments/${ASSESSMENT}`]: () =>
        jsonResponse(assessment({ matrix: null, blockers: ['no_matrix'] })),
    });
    renderApp(`/risks/${RISK}/assessments/${ASSESSMENT}`, {
      status: 'authenticated',
      identity: MANAGER,
    });

    expect(await screen.findByText(r.assessment.noMatrix)).toBeInTheDocument();
    expect(screen.getByText(r.blockers.no_matrix)).toBeInTheDocument();
  });
});
