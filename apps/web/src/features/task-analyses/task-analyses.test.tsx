import {
  PERMISSIONS,
  type RiskMatrixDefinition,
  type TaskAnalysisContent,
  type TaskAnalysisSummary,
  type TaskAnalysisView,
} from '@qhse/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { identityWith, jsonResponse, renderApp, scopedIdentity } from '../../test/render-app';

const fr = translations.fr;
const ta = fr.taskAnalyses;
const ANALYSIS = '0193a000-0000-7000-8000-000000000a01';
const SOURCE = '0193a000-0000-7000-8000-000000000a02';
const SITE = '0193a000-0000-7000-8000-0000000000e1';
const STEP = '0193a000-0000-7000-8000-000000000a11';
const HAZARD = '0193a000-0000-7000-8000-000000000a21';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ME = { id: '0193a000-0000-7000-8000-000000000011', email: 'demo.qhse@example.test' };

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

const DJENO = {
  id: SITE,
  name: 'DÉMO Terminal Djeno',
  companyName: 'DÉMO Société',
  timeZone: 'Africa/Brazzaville',
};

const FULL: TaskAnalysisContent = {
  steps: [
    {
      id: STEP,
      description: 'DÉMO Consigner la ligne',
      hazards: [
        {
          id: HAZARD,
          description: 'DÉMO Retour de pression',
          initial: { likelihood: 2, severity: 2 },
          measures: [{ description: 'DÉMO Purge et contrôle' }],
          residual: { likelihood: 1, severity: 2 },
          justification: 'DÉMO Surveillance permanente',
        },
      ],
    },
  ],
};

const SUMMARY: TaskAnalysisSummary = {
  id: ANALYSIS,
  number: 'JSA-0001',
  title: 'DÉMO Remplacement de vanne',
  site: DJENO,
  status: 'DRAFT',
  steps: 0,
  hazards: 0,
  updatedAt: '2026-12-08T09:00:00.000Z',
};

function analysis(overrides: Partial<TaskAnalysisView> = {}): TaskAnalysisView {
  return {
    ...SUMMARY,
    team: 'DÉMO Équipe maintenance',
    content: { steps: [] },
    matrix: {
      matrixId: SOURCE,
      versionId: SOURCE,
      number: 1,
      origin: 'tenant',
      definition: MATRIX,
    },
    blockers: [{ kind: 'no_step' }],
    copiedFrom: null,
    createdAt: '2026-12-08T09:00:00.000Z',
    createdBy: ME,
    submittedAt: null,
    submittedBy: null,
    validatedAt: null,
    validatedBy: null,
    retiredAt: null,
    version: 1,
    availableActions: [],
    canEdit: true,
    ...overrides,
  };
}

interface Call {
  call: string;
  body?: unknown;
  idempotencyKey?: string | null;
}
type Handler = (call: Call) => Response;

function stubApi(overrides: Record<string, Handler> = {}) {
  const calls: Call[] = [];
  const handlers: Record<string, Handler> = {
    'GET /task-analyses': () =>
      jsonResponse({
        items: [{ ...SUMMARY, steps: 1, hazards: 1 }],
        page: 1,
        pageSize: 25,
        total: 1,
      }),
    'GET /task-analyses/options': () =>
      jsonResponse({
        sites: [DJENO],
        copySources: [
          { id: SOURCE, number: 'JSA-0000', title: 'DÉMO Ancienne', siteName: DJENO.name },
        ],
      }),
    [`GET /task-analyses/${ANALYSIS}`]: () => jsonResponse(analysis()),
    [`GET /task-analyses/${ANALYSIS}/history`]: () => jsonResponse([]),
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

const MANAGER = identityWith([
  PERMISSIONS.TASK_ANALYSIS_READ,
  PERMISSIONS.TASK_ANALYSIS_MANAGE,
  PERMISSIONS.TASK_ANALYSIS_VALIDATE,
]);
const READER = scopedIdentity([PERMISSIONS.TASK_ANALYSIS_READ]);
const PATH = `/task-analyses/${ANALYSIS}`;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('task analysis list', () => {
  it('lists the analyses; a reader starts none', async () => {
    stubApi();
    renderApp('/task-analyses', { status: 'authenticated', identity: READER });
    const row = (await screen.findByRole('link', { name: 'JSA-0001' })).closest(
      'tr',
    ) as HTMLElement;
    expect(row).toHaveTextContent('DÉMO Remplacement de vanne');
    expect(row).toHaveTextContent('DÉMO Terminal Djeno');
    expect(row).toHaveTextContent('1 étape(s), 1 danger(s)');
    expect(within(row).getByText(ta.statuses.DRAFT)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: fr.nav.taskAnalyses })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: ta.create.open })).toBeNull();
  });

  it('starts a draft from a validated analysis and opens it', async () => {
    const calls = stubApi({
      'POST /task-analyses': () => jsonResponse(analysis(), 201),
    });
    const { user } = renderApp('/task-analyses', { status: 'authenticated', identity: MANAGER });
    await user.click(await screen.findByRole('button', { name: ta.create.open }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: ta.create.confirm }));
    expect(within(dialog).getAllByText(ta.fields.required).length).toBe(2);

    await waitFor(() => expect(within(dialog).getByLabelText(ta.fields.site)).toBeEnabled());
    await user.selectOptions(within(dialog).getByLabelText(ta.fields.site), SITE);
    await user.type(
      within(dialog).getByLabelText(new RegExp(ta.fields.title)),
      'DÉMO Remplacement de vanne',
    );
    await user.selectOptions(within(dialog).getByLabelText(ta.fields.copyOf), SOURCE);
    await user.click(within(dialog).getByRole('button', { name: ta.create.confirm }));

    expect(
      await screen.findByRole('heading', { name: 'JSA-0001 — DÉMO Remplacement de vanne' }),
    ).toBeInTheDocument();
    const post = calls.find((call) => call.call === 'POST /task-analyses');
    expect(post?.body).toEqual({
      id: expect.stringMatching(UUID),
      siteId: SITE,
      title: 'DÉMO Remplacement de vanne',
      team: '',
      copyOf: SOURCE,
    });
    expect(post?.idempotencyKey).toBeTruthy();
  });
});

describe('task analysis editor', () => {
  it('writes steps, hazards and ratings; levels and blockers follow; then submits', async () => {
    let saved: TaskAnalysisContent | undefined;
    const calls = stubApi({
      [`PATCH /task-analyses/${ANALYSIS}`]: (call) => {
        saved = (call.body as { content: TaskAnalysisContent }).content;
        return jsonResponse(
          analysis({
            content: saved,
            steps: 1,
            hazards: 1,
            blockers: [],
            version: 2,
            availableActions: ['submit'],
          }),
        );
      },
      [`POST /task-analyses/${ANALYSIS}/transitions`]: () =>
        jsonResponse(
          analysis({
            content: saved ?? FULL,
            status: 'SUBMITTED',
            blockers: [],
            version: 3,
            canEdit: false,
            submittedAt: '2026-12-08T10:00:00.000Z',
            submittedBy: ME,
          }),
        ),
    });
    const { user } = renderApp(PATH, { status: 'authenticated', identity: MANAGER });
    expect(await screen.findByText(ta.blockers.no_step)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: ta.editor.submit })).toBeNull();

    await user.click(screen.getByRole('button', { name: ta.editor.addStep }));
    expect(screen.getByText('Étape 1 : décrivez l’étape.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Description de l’étape 1'), 'DÉMO Consigner la ligne');
    await user.click(screen.getByRole('button', { name: ta.editor.addHazard }));
    await user.type(screen.getByLabelText('Description du danger 1.1'), 'DÉMO Retour de pression');
    await user.selectOptions(screen.getByLabelText('Risque initial — Probabilité'), '2');
    const step = screen.getByRole('region', { name: 'Étape 1' });
    expect(within(step).queryByText('DÉMO Élevé')).toBeNull();
    await user.selectOptions(screen.getByLabelText('Risque initial — Gravité'), '2');
    expect(within(step).getByText('DÉMO Élevé')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Mesure 1'), 'DÉMO Purge et contrôle');
    await user.selectOptions(screen.getByLabelText('Risque résiduel — Probabilité'), '1');
    await user.selectOptions(screen.getByLabelText('Risque résiduel — Gravité'), '2');
    // Still HIGH after the measures: a justification is asked for.
    expect(screen.getByText('Danger 1.1 : justifiez le risque résiduel.')).toBeInTheDocument();
    await user.type(
      screen.getByLabelText(new RegExp(ta.editor.justification)),
      'DÉMO Surveillance permanente  ',
    );
    expect(screen.getByText(ta.editor.ready)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: ta.editor.save }));
    await screen.findByRole('button', { name: ta.editor.submit });
    expect(saved).toEqual({
      steps: [
        {
          id: expect.stringMatching(UUID),
          description: 'DÉMO Consigner la ligne',
          hazards: [
            {
              ...FULL.steps[0]?.hazards[0],
              id: expect.stringMatching(UUID),
              justification: 'DÉMO Surveillance permanente',
            },
          ],
        },
      ],
    });

    await user.click(screen.getByRole('button', { name: ta.editor.submit }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: ta.actions.submit.confirm }));
    expect(await screen.findByText(ta.statuses.SUBMITTED)).toBeInTheDocument();
    expect(
      calls.find((call) => call.call === `POST /task-analyses/${ANALYSIS}/transitions`)?.body,
    ).toEqual({ action: 'submit', version: 2 });
  });
});

describe('task analysis review', () => {
  const submitted = analysis({
    status: 'SUBMITTED',
    content: FULL,
    blockers: [],
    canEdit: false,
    version: 4,
    submittedAt: '2026-12-08T10:00:00.000Z',
    submittedBy: ME,
    availableActions: ['return', 'validate'],
  });

  it('returns a submitted analysis with a reason; the levels are shown with their labels', async () => {
    const calls = stubApi({
      [`GET /task-analyses/${ANALYSIS}`]: () => jsonResponse(submitted),
      [`GET /task-analyses/${ANALYSIS}/history`]: () =>
        jsonResponse([
          {
            id: '0193a000-0000-7000-8000-000000000b01',
            occurredAt: '2026-12-08T10:00:00.000Z',
            action: 'task_analysis.submitted',
            actorEmail: ME.email,
            fromStatus: 'DRAFT',
            toStatus: 'SUBMITTED',
            reason: null,
          },
        ]),
      [`POST /task-analyses/${ANALYSIS}/transitions`]: () =>
        jsonResponse(analysis({ ...submitted, status: 'DRAFT', version: 5, availableActions: [] })),
    });
    const { user } = renderApp(PATH, { status: 'authenticated', identity: MANAGER });
    expect(await screen.findByText(/DÉMO Retour de pression/)).toBeInTheDocument();
    const content = screen.getByRole('region', { name: ta.editor.readTitle });
    // Initial 2 × 2 and residual 1 × 2: both HIGH, each with its label.
    expect(within(content).getAllByText('DÉMO Élevé')).toHaveLength(2);
    expect(
      within(content).getByText('Justification : DÉMO Surveillance permanente'),
    ).toBeInTheDocument();
    expect(await screen.findByText(ta.history.submitted)).toBeInTheDocument();
    expect(screen.queryByLabelText('Description de l’étape 1')).toBeNull();

    await user.click(screen.getByRole('button', { name: ta.actions.return.label }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: ta.actions.return.confirm }));
    expect(within(dialog).getByText(ta.actions.reasonMissing)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(ta.actions.reason), 'DÉMO Étape manquante');
    await user.click(within(dialog).getByRole('button', { name: ta.actions.return.confirm }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(
      calls.find((call) => call.call === `POST /task-analyses/${ANALYSIS}/transitions`)?.body,
    ).toEqual({ action: 'return', version: 4, reason: 'DÉMO Étape manquante' });
  });

  it('explains a refused validation by its code, never by the server message', async () => {
    stubApi({
      [`GET /task-analyses/${ANALYSIS}`]: () => jsonResponse(submitted),
      [`POST /task-analyses/${ANALYSIS}/transitions`]: () =>
        jsonResponse(
          {
            code: 'FORBIDDEN',
            message: 'developer message',
            details: { reason: 'separation_of_duties' },
          },
          403,
        ),
    });
    const { user } = renderApp(PATH, { status: 'authenticated', identity: MANAGER });
    await user.click(await screen.findByRole('button', { name: ta.actions.validate.label }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: ta.actions.validate.confirm }));
    expect(await within(dialog).findByText(ta.errors.separation_of_duties)).toBeInTheDocument();
    expect(screen.queryByText('developer message')).toBeNull();
  });
});
