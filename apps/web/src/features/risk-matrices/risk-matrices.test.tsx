import {
  emptyRiskMatrixDefinition,
  PERMISSIONS,
  riskMatrixGaps,
  type RiskMatrixDefinition,
  type RiskMatrixSummary,
  type RiskMatrixVersionView,
  type RiskMatrixView,
} from '@qhse/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { identityWith, jsonResponse, renderApp, scopedIdentity } from '../../test/render-app';

const fr = translations.fr;
const MATRIX = '0193a000-0000-7000-8000-000000000301';
const DRAFT = '0193a000-0000-7000-8000-000000000302';
const PUBLISHED = '0193a000-0000-7000-8000-000000000303';
const SITE = '0193a000-0000-7000-8000-0000000000e1';

const COMPLETE: RiskMatrixDefinition = {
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

function version(overrides: Partial<RiskMatrixVersionView>): RiskMatrixVersionView {
  const definition = overrides.definition ?? COMPLETE;
  return {
    id: DRAFT,
    matrixId: MATRIX,
    number: 2,
    status: 'DRAFT',
    site: null,
    definition,
    gaps: riskMatrixGaps(definition),
    createdAt: '2026-12-01T09:00:00.000Z',
    createdBy: 'demo.user@example.test',
    publishedAt: null,
    retiredAt: null,
    version: 1,
    availableActions: riskMatrixGaps(definition).length === 0 ? ['publish'] : [],
    canEdit: true,
    ...overrides,
  };
}

const MATRIX_VIEW: RiskMatrixView = {
  id: MATRIX,
  site: null,
  published: { id: PUBLISHED, number: 1, publishedAt: '2026-11-20T09:00:00.000Z' },
  draft: { id: DRAFT, number: 2 },
  canManage: true,
  createdAt: '2026-11-19T09:00:00.000Z',
  versions: [
    {
      id: DRAFT,
      number: 2,
      status: 'DRAFT',
      createdAt: '2026-12-01T09:00:00.000Z',
      createdBy: 'demo.user@example.test',
      publishedAt: null,
      retiredAt: null,
    },
    {
      id: PUBLISHED,
      number: 1,
      status: 'PUBLISHED',
      createdAt: '2026-11-19T09:00:00.000Z',
      createdBy: 'demo.user@example.test',
      publishedAt: '2026-11-20T09:00:00.000Z',
      retiredAt: null,
    },
  ],
};

const SUMMARY: RiskMatrixSummary = {
  id: MATRIX,
  site: null,
  published: MATRIX_VIEW.published,
  draft: MATRIX_VIEW.draft,
  canManage: true,
};

const page = <T,>(items: T[]) =>
  jsonResponse({ items, page: 1, pageSize: 50, total: items.length });
const apiError = (status: number, code: string, reason?: string) =>
  jsonResponse(
    { code, message: 'developer message', ...(reason ? { details: { reason } } : {}) },
    status,
  );

interface Call {
  call: string;
  body?: unknown;
  idempotencyKey?: string | null;
}

type Handler = (call: Call) => Response;

function stubApi(overrides: Record<string, Handler> = {}) {
  const calls: Call[] = [];
  const handlers: Record<string, Handler> = {
    'GET /risk-matrices': () => page([SUMMARY]),
    'GET /risk-matrices/places': () =>
      jsonResponse({
        tenant: false,
        sites: [
          {
            id: SITE,
            name: 'Terminal Djeno',
            companyName: 'DÉMO Société',
            timeZone: 'Africa/Brazzaville',
          },
        ],
      }),
    [`GET /risk-matrices/${MATRIX}`]: () => jsonResponse(MATRIX_VIEW),
    [`GET /risk-matrices/${MATRIX}/history`]: () =>
      jsonResponse([
        {
          id: '0193a000-0000-7000-8000-000000000401',
          occurredAt: '2026-11-20T09:00:00.000Z',
          action: 'risk_matrix.version_published',
          actorEmail: 'demo.user@example.test',
          versionNumber: 1,
          fromStatus: 'DRAFT',
          toStatus: 'PUBLISHED',
          reason: null,
        },
      ]),
    [`GET /risk-matrices/${MATRIX}/versions/${DRAFT}`]: () => jsonResponse(version({})),
    ...overrides,
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input));
      const entry: Call = {
        call: `${init.method ?? 'GET'} ${url.pathname.replace('/api/v1', '')}`,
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

const MANAGER = identityWith([PERMISSIONS.RISK_MATRIX_READ, PERMISSIONS.RISK_MATRIX_MANAGE]);
const READER = scopedIdentity([PERMISSIONS.RISK_MATRIX_READ]);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('risk matrix list', () => {
  it('shows each place with the version in force and its draft', async () => {
    stubApi();
    renderApp('/risk-matrices', { status: 'authenticated', identity: MANAGER });

    const row = (await screen.findByRole('link', { name: fr.riskMatrices.place.tenant })).closest(
      'tr',
    ) as HTMLElement;
    expect(row).toHaveTextContent(/v1, publiée le/);
    expect(within(row).getByRole('link', { name: 'v2' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: fr.nav.riskMatrices })).toBeInTheDocument();
  });

  it('creates the matrix of a site as a draft of the chosen size and opens it', async () => {
    const created: RiskMatrixView = {
      ...MATRIX_VIEW,
      site: {
        id: SITE,
        name: 'Terminal Djeno',
        companyName: 'DÉMO Société',
        timeZone: 'Africa/Brazzaville',
      },
      published: null,
      versions: [MATRIX_VIEW.versions[0]!],
    };
    const calls = stubApi({
      'POST /risk-matrices': () => jsonResponse(created, 201),
    });
    const { user, router } = renderApp('/risk-matrices', {
      status: 'authenticated',
      identity: MANAGER,
    });

    await user.click(await screen.findByRole('button', { name: fr.riskMatrices.create.open }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText(fr.riskMatrices.create.place)).toHaveDisplayValue(
      'DÉMO Société — Terminal Djeno',
    );
    await user.selectOptions(
      within(dialog).getByLabelText(fr.riskMatrices.create.likelihoodSteps),
      '3',
    );
    await user.click(within(dialog).getByRole('button', { name: fr.riskMatrices.create.confirm }));

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/risk-matrices/${MATRIX}/versions/${DRAFT}`),
    );
    const post = calls.find((call) => call.call === 'POST /risk-matrices');
    expect(post?.idempotencyKey).toBeTruthy();
    expect(post?.body).toMatchObject({
      siteId: SITE,
      definition: emptyRiskMatrixDefinition(3, 5),
    });
  });

  it('offers no creation to a reader', async () => {
    const calls = stubApi();
    renderApp('/risk-matrices', { status: 'authenticated', identity: READER });

    await screen.findByRole('link', { name: fr.riskMatrices.place.tenant });
    expect(screen.queryByRole('button', { name: fr.riskMatrices.create.open })).toBeNull();
    expect(calls.some((call) => call.call === 'GET /risk-matrices/places')).toBe(false);
  });
});

describe('risk matrix page', () => {
  it('lists the versions and the history, in the device zone for the tenant matrix', async () => {
    stubApi();
    renderApp(`/risk-matrices/${MATRIX}`, { status: 'authenticated', identity: MANAGER });

    expect(await screen.findByText('Version v1 publiée')).toBeInTheDocument();
    expect(screen.getByText(/Heures affichées dans le fuseau/)).toBeInTheDocument();
    expect(screen.getByText('Version en vigueur : v1.')).toBeInTheDocument();
    // A draft already exists: no second one.
    expect(screen.queryByRole('button', { name: fr.riskMatrices.versions.newDraft })).toBeNull();
  });
});

describe('risk matrix draft', () => {
  it('saves the edited grid with the version it was read at', async () => {
    const calls = stubApi({
      [`PATCH /risk-matrices/${MATRIX}/versions/${DRAFT}`]: ({ body }) =>
        jsonResponse(version({ ...(body as object), version: 2 })),
    });
    const { user } = renderApp(`/risk-matrices/${MATRIX}/versions/${DRAFT}`, {
      status: 'authenticated',
      identity: MANAGER,
    });

    const cell = await screen.findByLabelText('Probabilité 1, gravité 2');
    const save = screen.getByRole('button', { name: fr.riskMatrices.editor.save });
    expect(save).toBeDisabled();
    await user.selectOptions(cell, 'LOW');
    expect(screen.getByText(fr.riskMatrices.editor.unsaved)).toBeInTheDocument();
    await user.click(save);

    await screen.findByText(fr.riskMatrices.editor.saved);
    const patch = calls.find((call) => call.call.startsWith('PATCH'));
    expect(patch?.idempotencyKey).toBeTruthy();
    expect(patch?.body).toMatchObject({
      version: 1,
      definition: {
        grid: [
          ['LOW', 'LOW'],
          ['HIGH', 'HIGH'],
        ],
      },
    });
  });

  it('refuses an invalid or duplicate level code before sending', async () => {
    stubApi();
    const { user } = renderApp(`/risk-matrices/${MATRIX}/versions/${DRAFT}`, {
      status: 'authenticated',
      identity: MANAGER,
    });

    const codes = await screen.findAllByLabelText(fr.riskMatrices.editor.code);
    await user.clear(codes[1]!);
    await user.type(codes[1]!, 'low');
    expect(
      await screen.findByText(fr.riskMatrices.editor.codeErrors.duplicate),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: fr.riskMatrices.editor.save })).toBeDisabled();
  });

  it('lists what publication still needs and offers no publication then', async () => {
    const incomplete = emptyRiskMatrixDefinition(2, 2);
    stubApi({
      [`GET /risk-matrices/${MATRIX}/versions/${DRAFT}`]: () =>
        jsonResponse(version({ definition: incomplete })),
    });
    renderApp(`/risk-matrices/${MATRIX}/versions/${DRAFT}`, {
      status: 'authenticated',
      identity: MANAGER,
    });

    expect(await screen.findByText(fr.riskMatrices.gaps.title)).toBeInTheDocument();
    const gaps = riskMatrixGaps(incomplete);
    expect(screen.getByText(`Éléments à compléter : ${String(gaps.length)}.`)).toBeInTheDocument();
    // Twelve are listed, the rest counted: the open cells come after the labels.
    expect(screen.getByText(`… et ${String(gaps.length - 12)} de plus.`)).toBeInTheDocument();
    expect(
      screen.getByText('Libellé en français de l’échelon de probabilité 1'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: fr.riskMatrices.actions.publish.label }),
    ).toBeNull();
  });

  it('publishes a complete draft, then shows it read-only', async () => {
    const calls = stubApi({
      [`POST /risk-matrices/${MATRIX}/versions/${DRAFT}/transitions`]: () =>
        jsonResponse(
          version({
            status: 'PUBLISHED',
            publishedAt: '2026-12-04T09:00:00.000Z',
            version: 2,
            availableActions: ['retire'],
            canEdit: false,
          }),
        ),
    });
    const { user } = renderApp(`/risk-matrices/${MATRIX}/versions/${DRAFT}`, {
      status: 'authenticated',
      identity: MANAGER,
    });

    await user.click(
      await screen.findByRole('button', { name: fr.riskMatrices.actions.publish.label }),
    );
    const dialog = await screen.findByRole('dialog');
    await user.click(
      within(dialog).getByRole('button', { name: fr.riskMatrices.actions.publish.confirm }),
    );

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText(fr.riskMatrices.statuses.PUBLISHED)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: fr.riskMatrices.editor.save })).toBeNull();
    expect(screen.getByText(/Probabilité 1, gravité 2/).parentElement).toHaveTextContent(
      'DÉMO Élevé',
    );
    const post = calls.find((call) => call.call.endsWith('/transitions'));
    expect(post?.body).toEqual({ action: 'publish', version: 1 });
  });

  it('demands a reason to retire, and shows the server refusal', async () => {
    const calls = stubApi({
      [`GET /risk-matrices/${MATRIX}/versions/${DRAFT}`]: () =>
        jsonResponse(
          version({
            status: 'PUBLISHED',
            publishedAt: '2026-12-01T10:00:00.000Z',
            availableActions: ['retire'],
            canEdit: false,
          }),
        ),
      [`POST /risk-matrices/${MATRIX}/versions/${DRAFT}/transitions`]: () =>
        apiError(409, 'CONFLICT', 'stale_version'),
    });
    const { user } = renderApp(`/risk-matrices/${MATRIX}/versions/${DRAFT}`, {
      status: 'authenticated',
      identity: MANAGER,
    });

    await user.click(
      await screen.findByRole('button', { name: fr.riskMatrices.actions.retire.label }),
    );
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', {
      name: fr.riskMatrices.actions.retire.confirm,
    });
    await user.click(confirm);
    expect(within(dialog).getByText(fr.riskMatrices.actions.reasonMissing)).toBeInTheDocument();
    expect(calls.some((call) => call.call.endsWith('/transitions'))).toBe(false);

    await user.type(
      within(dialog).getByLabelText(fr.riskMatrices.actions.retire.reason),
      'DÉMO Remplacée par la matrice du site',
    );
    await user.click(confirm);
    expect(
      await within(dialog).findByText(fr.riskMatrices.errors.stale_version),
    ).toBeInTheDocument();
    expect(calls.find((call) => call.call.endsWith('/transitions'))?.body).toEqual({
      action: 'retire',
      version: 1,
      reason: 'DÉMO Remplacée par la matrice du site',
    });
  });

  it('shows a reader the version without any editor or action', async () => {
    stubApi({
      [`GET /risk-matrices/${MATRIX}/versions/${DRAFT}`]: () =>
        jsonResponse(version({ status: 'PUBLISHED', availableActions: [], canEdit: false })),
    });
    renderApp(`/risk-matrices/${MATRIX}/versions/${DRAFT}`, {
      status: 'authenticated',
      identity: READER,
    });

    expect((await screen.findAllByText('DÉMO Fréquent')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('button', { name: fr.riskMatrices.actions.retire.label })).toBeNull();
    expect(screen.getAllByText(fr.riskMatrices.levels.requiresMeasures).length).toBe(1);
  });
});
