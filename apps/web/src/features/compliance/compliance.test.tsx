import {
  type ComplianceAssessmentView,
  type ComplianceFrameworkSummary,
  type ComplianceFrameworkView,
  type ComplianceRegister,
  type ComplianceVersionView,
  PERMISSIONS,
  todayIn,
} from '@qhse/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import {
  identityWith,
  jsonResponse,
  renderApp,
  scopedIdentity,
  TEST_IDENTITY,
} from '../../test/render-app';

const fr = translations.fr;
const co = fr.compliance;
const FW = '0193a000-0000-7000-8000-000000000a01';
const V1 = '0193a000-0000-7000-8000-000000000a11';
const V2 = '0193a000-0000-7000-8000-000000000a12';
const R1 = '0193a000-0000-7000-8000-000000000a21';
const R2 = '0193a000-0000-7000-8000-000000000a22';
const SITE = '0193a000-0000-7000-8000-0000000000e1';
const ASSESSMENT = '0193a000-0000-7000-8000-000000000a31';
const ZONE = 'Africa/Brazzaville';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ME = { id: TEST_IDENTITY.user.id, email: TEST_IDENTITY.user.email };

const DJENO = {
  id: SITE,
  name: 'DÉMO Terminal Djeno',
  companyName: 'DÉMO Société',
  timeZone: ZONE,
};

const SUMMARY: ComplianceFrameworkSummary = {
  id: FW,
  code: 'DEMO-HSE',
  kind: 'INTERNAL',
  title: 'DÉMO Exigences HSE internes',
  status: 'ACTIVE',
  published: {
    id: V1,
    number: 1,
    label: '2026',
    publishedAt: '2026-12-01T09:00:00.000Z',
    requirements: 2,
  },
  draft: null,
  updatedAt: '2026-12-01T09:00:00.000Z',
};

function framework(overrides: Partial<ComplianceFrameworkView> = {}): ComplianceFrameworkView {
  return {
    ...SUMMARY,
    createdAt: '2026-11-30T09:00:00.000Z',
    createdBy: 'demo.qhse@example.test',
    archivedAt: null,
    version: 3,
    versions: [
      {
        id: V1,
        number: 1,
        label: '2026',
        status: 'PUBLISHED',
        createdAt: '2026-11-30T09:00:00.000Z',
        createdBy: 'demo.qhse@example.test',
        publishedAt: '2026-12-01T09:00:00.000Z',
        retiredAt: null,
      },
    ],
    availableActions: ['archive'],
    ...overrides,
  };
}

function draft(overrides: Partial<ComplianceVersionView> = {}): ComplianceVersionView {
  return {
    id: V2,
    number: 2,
    label: '',
    status: 'DRAFT',
    createdAt: '2026-12-05T09:00:00.000Z',
    createdBy: 'demo.qhse@example.test',
    publishedAt: null,
    retiredAt: null,
    frameworkId: FW,
    frameworkCode: 'DEMO-HSE',
    frameworkTitle: 'DÉMO Exigences HSE internes',
    definition: { requirements: [{ id: R1, clause: '4.1', text: 'DÉMO Politique HSE signée' }] },
    gaps: [{ kind: 'label' }],
    version: 1,
    availableActions: [],
    canEdit: true,
    ...overrides,
  };
}

function assessment(overrides: Partial<ComplianceAssessmentView> = {}): ComplianceAssessmentView {
  return {
    id: ASSESSMENT,
    requirementId: R1,
    clause: '4.1',
    status: 'PARTIAL',
    assessedOn: '2026-12-02',
    evidence: 'DÉMO Politique signée, non affichée en salle de contrôle',
    versionId: V1,
    versionNumber: 1,
    auditFinding: { id: '0193a000-0000-7000-8000-000000000931', reference: 'AUD-0002-1' },
    capaAction: null,
    createdBy: ME,
    createdAt: '2026-12-02T10:00:00.000Z',
    ...overrides,
  };
}

function register(overrides: Partial<ComplianceRegister> = {}): ComplianceRegister {
  return {
    site: DJENO,
    canAssess: true,
    available: [
      { id: '0193a000-0000-7000-8000-000000000a02', code: 'DEMO-ENV', title: 'DÉMO Env' },
    ],
    frameworks: [
      {
        framework: {
          id: FW,
          code: 'DEMO-HSE',
          kind: 'INTERNAL',
          title: 'DÉMO Exigences HSE internes',
          archived: false,
        },
        version: { id: V1, number: 1, label: '2026' },
        appliedAt: '2026-12-01T10:00:00.000Z',
        appliedBy: 'demo.qhse@example.test',
        requirements: [
          {
            id: R1,
            clause: '4.1',
            text: 'DÉMO Politique HSE signée',
            current: assessment(),
            earlierVersion: false,
          },
          {
            id: R2,
            clause: '4.2',
            text: 'DÉMO Revue annuelle',
            current: null,
            earlierVersion: false,
          },
        ],
        summary: { COMPLIANT: 0, PARTIAL: 1, NON_COMPLIANT: 0, NOT_APPLICABLE: 0, NOT_ASSESSED: 1 },
      },
    ],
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
    'GET /compliance-frameworks': () => page([SUMMARY]),
    [`GET /compliance-frameworks/${FW}`]: () => jsonResponse(framework()),
    [`GET /compliance-frameworks/${FW}/history`]: () => jsonResponse([]),
    [`GET /compliance-frameworks/${FW}/versions/${V2}`]: () => jsonResponse(draft()),
    'GET /compliance/sites': () => jsonResponse([DJENO]),
    [`GET /compliance/sites/${SITE}`]: () => jsonResponse(register()),
    'GET /capa': () => page([]),
    'GET /audits': () => page([]),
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

const CURATOR = identityWith([PERMISSIONS.COMPLIANCE_FRAMEWORK_MANAGE]);
const ASSESSOR = scopedIdentity([PERMISSIONS.COMPLIANCE_READ, PERMISSIONS.COMPLIANCE_ASSESS]);
const READER = scopedIdentity([PERMISSIONS.COMPLIANCE_READ]);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('compliance frameworks', () => {
  it('lists the frameworks with their version in force, and warns about protected content', async () => {
    stubApi();
    renderApp('/compliance-frameworks', { status: 'authenticated', identity: CURATOR });
    const row = (await screen.findByRole('link', { name: 'DEMO-HSE' })).closest(
      'tr',
    ) as HTMLElement;
    expect(row).toHaveTextContent('DÉMO Exigences HSE internes');
    expect(row).toHaveTextContent(co.kinds.INTERNAL);
    expect(row).toHaveTextContent('v1 « 2026 » (2 exigences), publiée le');
    expect(screen.getByText(co.frameworks.contentNotice)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: fr.nav.complianceFrameworks })).toBeInTheDocument();
  });

  it('creates a framework with a normalised code and opens its draft', async () => {
    const created = framework({
      published: null,
      draft: { id: V2, number: 1, label: '' },
      versions: [],
    });
    const calls = stubApi({ 'POST /compliance-frameworks': () => jsonResponse(created, 201) });
    const { user, router } = renderApp('/compliance-frameworks', {
      status: 'authenticated',
      identity: CURATOR,
    });
    await user.click(await screen.findByRole('button', { name: co.create.open }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: co.create.confirm }));
    expect(within(dialog).getAllByText(co.fields.required)).toHaveLength(2);
    await user.type(within(dialog).getByLabelText(co.fields.code), '4 1');
    await user.click(within(dialog).getByRole('button', { name: co.create.confirm }));
    expect(within(dialog).getByText(co.fields.codeInvalid)).toBeInTheDocument();
    await user.clear(within(dialog).getByLabelText(co.fields.code));
    await user.type(within(dialog).getByLabelText(co.fields.code), 'demo-hse');
    await user.selectOptions(within(dialog).getByLabelText(co.fields.kind), 'REGULATORY');
    await user.type(within(dialog).getByLabelText(co.fields.title), 'DÉMO Exigences HSE');
    await user.click(within(dialog).getByRole('button', { name: co.create.confirm }));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/compliance-frameworks/${FW}/versions/${V2}`),
    );
    const post = calls.find((call) => call.call === 'POST /compliance-frameworks');
    expect(post?.body).toMatchObject({
      code: 'DEMO-HSE',
      kind: 'REGULATORY',
      title: 'DÉMO Exigences HSE',
    });
    expect((post?.body as { id: string }).id).toMatch(UUID);
    expect(post?.idempotencyKey).toBeTruthy();
  });

  it('edits a draft: adds, reorders and removes requirements, then saves with its version', async () => {
    const saved = draft({ label: '2027', version: 2, gaps: [], availableActions: ['publish'] });
    const calls = stubApi({
      [`PATCH /compliance-frameworks/${FW}/versions/${V2}`]: () => jsonResponse(saved),
    });
    const { user } = renderApp(`/compliance-frameworks/${FW}/versions/${V2}`, {
      status: 'authenticated',
      identity: CURATOR,
    });
    expect(await screen.findByText(co.gaps.label)).toBeInTheDocument();
    await user.type(screen.getByLabelText(co.fields.label), '2027');
    await user.click(screen.getByRole('button', { name: co.editor.add }));
    await user.type(screen.getByLabelText('Clause de l’exigence 2'), '4.2');
    await user.type(screen.getByLabelText('Texte de l’exigence 2'), 'DÉMO Revue annuelle');
    await user.click(screen.getByRole('button', { name: 'Monter l’exigence 2' }));
    await user.click(screen.getByRole('button', { name: co.editor.add }));
    await user.click(screen.getByRole('button', { name: 'Retirer l’exigence 3' }));
    await user.click(screen.getByRole('button', { name: co.editor.save }));
    await waitFor(() => expect(calls.some((call) => call.call.startsWith('PATCH'))).toBe(true));
    const patch = calls.find((call) => call.call.startsWith('PATCH'));
    const body = patch?.body as {
      version: number;
      label: string;
      definition: { requirements: { id: string; clause: string; text: string }[] };
    };
    expect(body.version).toBe(1);
    expect(body.label).toBe('2027');
    expect(body.definition.requirements.map((r) => r.clause)).toEqual(['4.2', '4.1']);
    expect(body.definition.requirements[1]?.id).toBe(R1);
    expect(body.definition.requirements[0]?.id).toMatch(UUID);
    expect(await screen.findByRole('button', { name: co.publish.label })).toBeInTheDocument();
  });

  it('publishes a complete draft; an incomplete one is explained', async () => {
    const ready = draft({ label: '2027', gaps: [], availableActions: ['publish'] });
    const calls = stubApi({
      [`GET /compliance-frameworks/${FW}/versions/${V2}`]: () => jsonResponse(ready),
      [`POST /compliance-frameworks/${FW}/versions/${V2}/transitions`]: () =>
        apiError(409, 'CONFLICT', 'framework_incomplete'),
    });
    const { user } = renderApp(`/compliance-frameworks/${FW}/versions/${V2}`, {
      status: 'authenticated',
      identity: CURATOR,
    });
    await user.click(await screen.findByRole('button', { name: co.publish.label }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: co.publish.confirm }));
    expect(await within(dialog).findByText(co.errors.framework_incomplete)).toBeInTheDocument();
    const post = calls.find((call) => call.call.endsWith('/transitions'));
    expect(post?.body).toEqual({ action: 'publish', version: 1 });
  });

  it('archives a framework with a reason', async () => {
    const calls = stubApi({
      [`POST /compliance-frameworks/${FW}/transitions`]: () =>
        jsonResponse(
          framework({
            status: 'ARCHIVED',
            archivedAt: '2026-12-09T10:00:00.000Z',
            availableActions: ['restore'],
          }),
        ),
    });
    const { user } = renderApp(`/compliance-frameworks/${FW}`, {
      status: 'authenticated',
      identity: CURATOR,
    });
    await user.click(await screen.findByRole('button', { name: co.actions.archive.label }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: co.actions.archive.confirm }));
    expect(within(dialog).getByText(co.fields.required)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(co.fields.reason), 'DÉMO Remplacé');
    await user.click(within(dialog).getByRole('button', { name: co.actions.archive.confirm }));
    expect(
      await screen.findByRole('button', { name: co.actions.restore.label }),
    ).toBeInTheDocument();
    expect(calls.find((call) => call.call.endsWith('/transitions'))?.body).toEqual({
      action: 'archive',
      version: 3,
      reason: 'DÉMO Remplacé',
    });
  });
});

describe('compliance register', () => {
  it('always shows that it is a self-assessment, with each state in words', async () => {
    stubApi({
      [`GET /compliance/sites/${SITE}`]: () =>
        jsonResponse(register({ canAssess: false, available: [] })),
    });
    renderApp('/compliance', { status: 'authenticated', identity: READER });
    expect(await screen.findByText(co.register.disclaimer)).toBeInTheDocument();
    const r1 = await screen.findByRole('listitem', { name: 'Exigence 4.1' });
    expect(within(r1).getByText(co.assessmentStatuses.PARTIAL)).toBeInTheDocument();
    expect(r1).toHaveTextContent('Évaluée le 02/12/2026 par');
    expect(r1).toHaveTextContent('AUD-0002-1');
    const r2 = screen.getByRole('listitem', { name: 'Exigence 4.2' });
    expect(within(r2).getByText(co.assessmentStatuses.NOT_ASSESSED)).toBeInTheDocument();
    expect(screen.getByText('Non évaluée : 1')).toBeInTheDocument();
    // A reader neither assesses, applies nor withdraws.
    expect(screen.queryByRole('button', { name: co.register.assess.open })).toBeNull();
    expect(screen.queryByRole('button', { name: co.register.apply.open })).toBeNull();
    expect(screen.queryByRole('button', { name: co.register.withdraw.open })).toBeNull();
    expect(screen.queryByRole('link', { name: fr.nav.complianceFrameworks })).toBeNull();
    expect(screen.getByRole('link', { name: fr.nav.compliance })).toBeInTheDocument();
  });

  it('says when the current assessment was made on an earlier version', async () => {
    const base = register();
    const entry = base.frameworks[0];
    if (!entry) throw new Error('entry');
    stubApi({
      [`GET /compliance/sites/${SITE}`]: () =>
        jsonResponse({
          ...base,
          frameworks: [
            {
              ...entry,
              version: { id: V2, number: 2, label: '2027' },
              requirements: entry.requirements.map((r, i) =>
                i === 0 ? { ...r, clause: '4.1-bis', earlierVersion: true } : r,
              ),
            },
          ],
        }),
    });
    renderApp('/compliance', { status: 'authenticated', identity: READER });
    expect(
      await screen.findByText(
        'Cette évaluation porte sur la version 1 (clause 4.1). Elle reste telle qu’enregistrée ; réévaluez l’exigence sur la version en vigueur.',
      ),
    ).toBeInTheDocument();
  });

  it('records an assessment on a day of the site, with its justification', async () => {
    const calls = stubApi({
      [`POST /compliance/sites/${SITE}/assessments`]: () =>
        jsonResponse(assessment({ id: ASSESSMENT, requirementId: R2, status: 'COMPLIANT' }), 201),
    });
    const { user } = renderApp('/compliance', { status: 'authenticated', identity: ASSESSOR });
    await user.click(await screen.findByRole('button', { name: 'Évaluer l’exigence 4.2' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: co.register.assess.confirm }));
    expect(within(dialog).getByText(co.fields.required)).toBeInTheDocument();
    await user.selectOptions(
      within(dialog).getByLabelText(co.register.assess.status),
      'NOT_APPLICABLE',
    );
    await user.type(
      within(dialog).getByLabelText(co.register.assess.evidence),
      'DÉMO Aucun stockage sur le site',
    );
    await user.click(within(dialog).getByRole('button', { name: co.register.assess.confirm }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const post = calls.find((call) => call.call === `POST /compliance/sites/${SITE}/assessments`);
    expect(post?.body).toMatchObject({
      frameworkId: FW,
      requirementId: R2,
      status: 'NOT_APPLICABLE',
      assessedOn: todayIn(ZONE, new Date()),
      evidence: 'DÉMO Aucun stockage sur le site',
      auditFindingId: null,
      capaActionId: null,
    });
    expect((post?.body as { id: string }).id).toMatch(UUID);
    // The register is read again.
    expect(calls.filter((call) => call.call === `GET /compliance/sites/${SITE}`).length).toBe(2);
  });

  it('shows the assessments of a requirement, newest first, with their version', async () => {
    stubApi({
      [`GET /compliance/sites/${SITE}/assessments`]: () =>
        jsonResponse([
          assessment(),
          assessment({
            id: 'x',
            status: 'NON_COMPLIANT',
            assessedOn: '2026-11-20',
            auditFinding: null,
          }),
        ]),
    });
    const { user } = renderApp('/compliance', { status: 'authenticated', identity: READER });
    await user.click(await screen.findByRole('button', { name: 'Historique de l’exigence 4.1' }));
    const dialog = await screen.findByRole('dialog');
    expect(
      await within(dialog).findByText(co.assessmentStatuses.NON_COMPLIANT),
    ).toBeInTheDocument();
    expect(within(dialog).getAllByText('version 1, clause 4.1')).toHaveLength(2);
  });

  it('applies a framework to the site and withdraws one with a reason', async () => {
    const calls = stubApi({
      [`POST /compliance/sites/${SITE}/frameworks`]: () =>
        jsonResponse(register({ available: [] })),
      [`POST /compliance/sites/${SITE}/frameworks/${FW}/withdraw`]: () =>
        jsonResponse(register({ frameworks: [] })),
    });
    const { user } = renderApp('/compliance', { status: 'authenticated', identity: ASSESSOR });
    await user.click(await screen.findByRole('button', { name: co.register.apply.open }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: co.register.apply.confirm }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls.find((call) => call.call.endsWith('/frameworks'))?.body).toEqual({
      frameworkId: '0193a000-0000-7000-8000-000000000a02',
    });
    expect(screen.queryByRole('button', { name: co.register.apply.open })).toBeNull();

    await user.click(screen.getByRole('button', { name: co.register.withdraw.open }));
    const withdraw = await screen.findByRole('dialog');
    await user.type(within(withdraw).getByLabelText(co.fields.reason), 'DÉMO Activité arrêtée');
    await user.click(within(withdraw).getByRole('button', { name: co.register.withdraw.confirm }));
    expect(await screen.findByText(co.register.empty)).toBeInTheDocument();
    expect(calls.find((call) => call.call.endsWith('/withdraw'))?.body).toEqual({
      reason: 'DÉMO Activité arrêtée',
    });
  });
});
