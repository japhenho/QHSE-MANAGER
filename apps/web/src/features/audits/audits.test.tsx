import {
  type AuditFindingView,
  type AuditSummary,
  type AuditView,
  type ChecklistDefinition,
  PERMISSIONS,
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
const aud = fr.audits;
const ID = '0193a000-0000-7000-8000-000000000901';
const SITE = '0193a000-0000-7000-8000-0000000000e1';
const TEMPLATE = '0193a000-0000-7000-8000-000000000501';
const VERSION = '0193a000-0000-7000-8000-000000000503';
const SECTION = '0193a000-0000-7000-8000-000000000511';
const POINT_1 = '0193a000-0000-7000-8000-000000000521';
const POINT_2 = '0193a000-0000-7000-8000-000000000522';
const FINDING = '0193a000-0000-7000-8000-000000000931';
const STRENGTH = '0193a000-0000-7000-8000-000000000932';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ME = { id: TEST_IDENTITY.user.id, email: TEST_IDENTITY.user.email };
const OTHER = { id: '0193a000-0000-7000-8000-000000000012', email: 'demo.other@example.test' };
const LOCAL = { id: '0193a000-0000-7000-8000-000000000013', email: 'demo.local@example.test' };

const DJENO = {
  id: SITE,
  name: 'DÉMO Terminal Djeno',
  companyName: 'DÉMO Société',
  timeZone: 'Africa/Brazzaville',
};
const TEMPLATE_REF = {
  id: TEMPLATE,
  number: 'CHK-0001',
  title: { fr: 'DÉMO Grille ISO 45001', en: 'DEMO ISO 45001 grid' },
};
const DEFINITION: ChecklistDefinition = {
  sections: [
    {
      id: SECTION,
      labels: { fr: 'DÉMO Leadership', en: 'DEMO Leadership' },
      points: [
        {
          id: POINT_1,
          labels: { fr: 'DÉMO Politique affichée', en: 'DEMO Policy displayed' },
          response: { type: 'CONFORMITY' },
          required: true,
          photoRequired: false,
        },
        {
          id: POINT_2,
          labels: { fr: 'DÉMO Revue de direction', en: 'DEMO Management review' },
          response: { type: 'CONFORMITY' },
          required: true,
          photoRequired: false,
        },
      ],
    },
  ],
};
const NO_FINDINGS = { MAJOR_NONCONFORMITY: 0, MINOR_NONCONFORMITY: 0, OBSERVATION: 0, STRENGTH: 0 };

function finding(overrides: Partial<AuditFindingView> = {}): AuditFindingView {
  return {
    id: FINDING,
    reference: 'AUD-0001-1',
    classification: 'MINOR_NONCONFORMITY',
    pointId: POINT_1,
    section: 1,
    point: 1,
    description: 'DÉMO Politique non affichée en salle de contrôle',
    requirement: 'ISO 45001 §5.2',
    version: 1,
    createdBy: ME,
    createdAt: '2026-12-10T08:00:00.000Z',
    withdrawnAt: null,
    actionable: false,
    ...overrides,
  };
}

function audit(overrides: Partial<AuditView> = {}): AuditView {
  return {
    id: ID,
    number: 'AUD-0001',
    status: 'IN_PROGRESS',
    title: 'DÉMO Audit SST du terminal',
    site: DJENO,
    template: TEMPLATE_REF,
    lead: ME,
    plannedDate: '2026-12-10',
    findings: NO_FINDINGS,
    updatedAt: '2026-12-10T08:00:00.000Z',
    version: 2,
    scope: 'DÉMO Exploitation du terminal',
    members: [OTHER],
    conclusion: null,
    createdAt: '2026-12-01T09:00:00.000Z',
    createdBy: 'demo.qhse@example.test',
    startedAt: '2026-12-10T07:30:00.000Z',
    completedAt: null,
    closedAt: null,
    cancelledAt: null,
    checklist: { versionId: VERSION, versionNumber: 1, definition: DEFINITION },
    findingList: [],
    blockers: [{ kind: 'conclusion' }],
    availableActions: ['cancel'],
    canRecord: true,
    canConclude: true,
    canEdit: false,
    ...overrides,
  };
}

const SUMMARY: AuditSummary = {
  id: ID,
  number: 'AUD-0001',
  status: 'PLANNED',
  title: 'DÉMO Audit SST du terminal',
  site: DJENO,
  template: TEMPLATE_REF,
  lead: ME,
  plannedDate: '2026-12-10',
  findings: { ...NO_FINDINGS, MAJOR_NONCONFORMITY: 1, OBSERVATION: 2 },
  updatedAt: '2026-12-01T09:00:00.000Z',
};

interface Call {
  call: string;
  query: string;
  body?: unknown;
  idempotencyKey?: string | null;
}
type Handler = (call: Call) => Response;

const page = <T,>(items: T[]) =>
  jsonResponse({ items, page: 1, pageSize: 25, total: items.length });
const apiError = (status: number, code: string, reason: string, details: object = {}) =>
  jsonResponse({ code, message: 'developer message', details: { reason, ...details } }, status);

function stubApi(overrides: Record<string, Handler> = {}) {
  const calls: Call[] = [];
  const handlers: Record<string, Handler> = {
    'GET /audits': () => page([SUMMARY]),
    [`GET /audits/${ID}`]: () => jsonResponse(audit()),
    [`GET /audits/${ID}/history`]: () => jsonResponse([]),
    'GET /capa': () => page([]),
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

const MANAGER = identityWith([
  PERMISSIONS.AUDIT_READ,
  PERMISSIONS.AUDIT_MANAGE,
  PERMISSIONS.AUDIT_PERFORM,
  PERMISSIONS.CAPA_READ,
  PERMISSIONS.CAPA_MANAGE,
]);
const AUDITOR = scopedIdentity([PERMISSIONS.AUDIT_READ, PERMISSIONS.AUDIT_PERFORM]);
const PATH = `/audits/${ID}`;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('audit programme', () => {
  it('lists the audits of the current year by month, and filters', async () => {
    const calls = stubApi();
    const { user } = renderApp('/audits', { status: 'authenticated', identity: AUDITOR });

    const row = (await screen.findByRole('link', { name: 'AUD-0001' })).closest(
      'tr',
    ) as HTMLElement;
    expect(row).toHaveTextContent('décembre');
    expect(row).toHaveTextContent('DÉMO Audit SST du terminal');
    expect(row).toHaveTextContent('DÉMO Terminal Djeno');
    expect(row).toHaveTextContent('10/12/2026');
    expect(row).toHaveTextContent('NC majeure : 1 · Observation : 2');
    expect(within(row).getByText(aud.statuses.PLANNED)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: fr.nav.audits })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: aud.plan.open })).toBeNull();
    const year = String(new Date().getFullYear());
    expect(calls[calls.length - 1]?.query).toContain(`year=${year}`);

    await user.click(screen.getByLabelText(aud.filters.mine));
    await user.selectOptions(screen.getByLabelText(aud.filters.year), '');
    await waitFor(() => {
      const last = calls[calls.length - 1]?.query ?? '';
      expect(last).toContain('mine=true');
      expect(last).not.toContain('year=');
    });
  });

  it('plans an audit with an independent team and opens it', async () => {
    const planned = audit({
      status: 'PLANNED',
      startedAt: null,
      checklist: null,
      blockers: [],
      availableActions: ['start', 'cancel'],
      canRecord: false,
      canConclude: false,
      canEdit: true,
      version: 1,
    });
    const calls = stubApi({
      'GET /audits/planning-sites': () => jsonResponse([DJENO]),
      'GET /audits/planning-options': () =>
        jsonResponse({
          templates: [{ ...TEMPLATE_REF, versionNumber: 1, points: 2 }],
          auditors: [
            { ...ME, independent: true },
            { ...OTHER, independent: true },
            { ...LOCAL, independent: false },
          ],
          auditOwnSiteAllowed: false,
        }),
      'POST /audits': () => jsonResponse(planned, 201),
      [`GET /audits/${ID}`]: () => jsonResponse(planned),
    });
    const { user, router } = renderApp('/audits', { status: 'authenticated', identity: MANAGER });

    await user.click(await screen.findByRole('button', { name: aud.plan.open }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: aud.plan.confirm });
    await user.click(confirm);
    expect(within(dialog).getAllByText(aud.fields.required).length).toBeGreaterThan(0);

    await user.type(within(dialog).getByLabelText(aud.fields.title), 'DÉMO Audit SST du terminal');
    await user.selectOptions(await within(dialog).findByLabelText(aud.fields.site), SITE);
    await user.type(within(dialog).getByLabelText(aud.fields.scope), 'DÉMO Exploitation');
    const template = within(dialog).getByLabelText(aud.fields.template);
    await waitFor(() =>
      expect(
        within(template).getByRole('option', {
          name: 'CHK-0001 — DÉMO Grille ISO 45001 (v1, 2 points)',
        }),
      ).toBeInTheDocument(),
    );
    await user.selectOptions(template, TEMPLATE);
    await user.type(within(dialog).getByLabelText(aud.fields.plannedDate), '2026-12-20');
    expect(within(dialog).getByText(aud.team.independenceRule)).toBeInTheDocument();
    const lead = within(dialog).getByLabelText(aud.fields.lead);
    // Someone attached to the audited site is shown, not chosen.
    expect(
      within(lead).getByRole('option', { name: `${LOCAL.email} (rattaché au site audité)` }),
    ).toBeDisabled();
    expect(
      within(dialog).getByLabelText(`${LOCAL.email} (rattaché au site audité)`),
    ).toBeDisabled();
    await user.selectOptions(lead, ME.id);
    await user.click(within(dialog).getByLabelText(OTHER.email));
    await user.click(confirm);

    await waitFor(() => expect(router.state.location.pathname).toBe(PATH));
    const post = calls.find((call) => call.call === 'POST /audits');
    expect(post?.idempotencyKey).toBeTruthy();
    expect(post?.body).toEqual({
      id: expect.stringMatching(UUID) as unknown,
      siteId: SITE,
      templateId: TEMPLATE,
      title: 'DÉMO Audit SST du terminal',
      scope: 'DÉMO Exploitation',
      plannedDate: '2026-12-20',
      leadAuditorId: ME.id,
      memberIds: [OTHER.id],
    });
    expect(await screen.findByText(aud.grid.notFrozen)).toBeInTheDocument();
  });

  it('shows why the server refused a team', async () => {
    stubApi({
      'GET /audits/planning-sites': () => jsonResponse([DJENO]),
      'GET /audits/planning-options': () =>
        jsonResponse({
          templates: [{ ...TEMPLATE_REF, versionNumber: 1, points: 2 }],
          auditors: [{ ...ME, independent: true }],
          auditOwnSiteAllowed: true,
        }),
      'POST /audits': () =>
        apiError(409, 'CONFLICT', 'auditor_not_independent', { userIds: [ME.id] }),
    });
    const { user } = renderApp('/audits', { status: 'authenticated', identity: MANAGER });
    await user.click(await screen.findByRole('button', { name: aud.plan.open }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(aud.fields.title), 'DÉMO Audit');
    await user.selectOptions(await within(dialog).findByLabelText(aud.fields.site), SITE);
    await user.type(within(dialog).getByLabelText(aud.fields.scope), 'DÉMO Périmètre');
    const template = within(dialog).getByLabelText(aud.fields.template);
    await waitFor(() => expect(template).toBeEnabled());
    await user.selectOptions(template, TEMPLATE);
    await user.type(within(dialog).getByLabelText(aud.fields.plannedDate), '2026-12-20');
    expect(within(dialog).queryByText(aud.team.independenceRule)).toBeNull();
    await user.selectOptions(within(dialog).getByLabelText(aud.fields.lead), ME.id);
    await user.click(within(dialog).getByRole('button', { name: aud.plan.confirm }));
    expect(await within(dialog).findByText(aud.errors.auditor_not_independent)).toBeInTheDocument();
  });
});

describe('audit page', () => {
  it('records a finding on a point of the frozen grid', async () => {
    const recorded = audit({ findingList: [finding()], version: 3 });
    const calls = stubApi({ [`POST /audits/${ID}/findings`]: () => jsonResponse(recorded, 201) });
    const { user } = renderApp(PATH, { status: 'authenticated', identity: AUDITOR });

    expect(
      await screen.findByRole('heading', { name: 'Section 1 — DÉMO Leadership' }),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: aud.findings.addOnPoint.replace('{{position}}', '1.1') }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText(aud.findings.point)).toHaveValue(POINT_1);
    const save = within(dialog).getByRole('button', { name: aud.findings.save });
    await user.click(save);
    expect(within(dialog).getByText(aud.fields.required)).toBeInTheDocument();
    await user.type(
      within(dialog).getByLabelText(aud.findings.description),
      'DÉMO Politique non affichée en salle de contrôle',
    );
    await user.type(within(dialog).getByLabelText(aud.findings.requirement), 'ISO 45001 §5.2');
    await user.click(save);

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText('AUD-0001-1')).toBeInTheDocument();
    expect(screen.getByText(aud.classes.MINOR_NONCONFORMITY)).toBeInTheDocument();
    expect(screen.getByText('Exigence : ISO 45001 §5.2')).toBeInTheDocument();
    const post = calls.find((call) => call.call === `POST /audits/${ID}/findings`);
    expect(post?.idempotencyKey).toBeTruthy();
    expect(post?.body).toEqual({
      id: expect.stringMatching(UUID) as unknown,
      classification: 'MINOR_NONCONFORMITY',
      pointId: POINT_1,
      description: 'DÉMO Politique non affichée en salle de contrôle',
      requirement: 'ISO 45001 §5.2',
    });
  });

  it('edits and withdraws a finding with the version read', async () => {
    const withFinding = audit({ findingList: [finding()], version: 3 });
    const edited = audit({
      findingList: [finding({ classification: 'MAJOR_NONCONFORMITY', version: 2 })],
      version: 4,
    });
    const withdrawn = audit({
      findingList: [
        finding({
          classification: 'MAJOR_NONCONFORMITY',
          version: 3,
          withdrawnAt: '2026-12-10T09:00:00.000Z',
        }),
      ],
      version: 5,
    });
    const calls = stubApi({
      [`GET /audits/${ID}`]: () => jsonResponse(withFinding),
      [`PATCH /audits/${ID}/findings/${FINDING}`]: () => jsonResponse(edited),
      [`POST /audits/${ID}/findings/${FINDING}/withdraw`]: () => jsonResponse(withdrawn),
    });
    const { user } = renderApp(PATH, { status: 'authenticated', identity: AUDITOR });

    await user.click(await screen.findByRole('button', { name: 'Modifier le constat AUD-0001-1' }));
    let dialog = await screen.findByRole('dialog');
    await user.selectOptions(
      within(dialog).getByLabelText(aud.findings.classification),
      'MAJOR_NONCONFORMITY',
    );
    await user.click(within(dialog).getByRole('button', { name: aud.findings.save }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls.find((call) => call.call.startsWith('PATCH'))?.body).toEqual({
      version: 1,
      classification: 'MAJOR_NONCONFORMITY',
    });

    await user.click(screen.getByRole('button', { name: 'Retirer le constat AUD-0001-1' }));
    dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: aud.findings.withdrawConfirm }));
    expect(await screen.findByText(aud.findings.withdrawn)).toBeInTheDocument();
    expect(calls.find((call) => call.call.endsWith('/withdraw'))?.body).toEqual({ version: 2 });
    expect(screen.queryByRole('button', { name: 'Retirer le constat AUD-0001-1' })).toBeNull();
  });

  it('asks for the conclusion, then completes', async () => {
    const concluded = audit({
      conclusion: 'DÉMO Système maîtrisé, une NC mineure',
      blockers: [],
      availableActions: ['complete', 'cancel'],
      version: 3,
    });
    const completed = audit({
      ...concluded,
      status: 'COMPLETED',
      completedAt: '2026-12-10T10:00:00.000Z',
      availableActions: ['close'],
      canRecord: false,
      canConclude: false,
      version: 4,
    });
    const calls = stubApi({
      [`PUT /audits/${ID}/conclusion`]: () => jsonResponse(concluded),
      [`POST /audits/${ID}/transitions`]: () => jsonResponse(completed),
    });
    const { user } = renderApp(PATH, { status: 'authenticated', identity: AUDITOR });

    expect(await screen.findByText(aud.actions.blocked)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: aud.actions.complete.label })).toBeNull();
    await user.type(
      screen.getByLabelText(aud.conclusion.label),
      'DÉMO Système maîtrisé, une NC mineure',
    );
    await user.click(screen.getByRole('button', { name: aud.conclusion.save }));
    await user.click(await screen.findByRole('button', { name: aud.actions.complete.label }));
    expect(calls.find((call) => call.call.endsWith('/conclusion'))?.body).toEqual({
      version: 2,
      conclusion: 'DÉMO Système maîtrisé, une NC mineure',
    });
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: aud.actions.complete.confirm }));
    await waitFor(() =>
      expect(screen.getAllByText(aud.statuses.COMPLETED).length).toBeGreaterThan(0),
    );
    expect(calls.find((call) => call.call.endsWith('/transitions'))?.body).toEqual({
      action: 'complete',
      version: 3,
    });
    expect(screen.getByText('DÉMO Système maîtrisé, une NC mineure')).toBeInTheDocument();
    expect(screen.queryByLabelText(aud.conclusion.label)).toBeNull();
  });

  it('offers actions for the nonconformities of a closed audit only', async () => {
    const closed = audit({
      status: 'CLOSED',
      closedAt: '2026-12-11T10:00:00.000Z',
      conclusion: 'DÉMO Conclusion',
      blockers: [],
      findingList: [
        finding({ actionable: true }),
        finding({
          id: STRENGTH,
          reference: 'AUD-0001-2',
          classification: 'STRENGTH',
          pointId: null,
          section: null,
          point: null,
          description: 'DÉMO Briefings quotidiens',
          requirement: null,
        }),
      ],
      availableActions: [],
      canRecord: false,
      canConclude: false,
    });
    const calls = stubApi({ [`GET /audits/${ID}`]: () => jsonResponse(closed) });
    renderApp(PATH, { status: 'authenticated', identity: MANAGER });

    const actions = await screen.findByRole('region', { name: 'Actions du constat AUD-0001-1' });
    expect(within(actions).getByRole('link', { name: aud.findings.createAction })).toHaveAttribute(
      'href',
      `/capa/new?auditId=${ID}&auditFindingId=${FINDING}`,
    );
    expect(screen.queryByRole('region', { name: 'Actions du constat AUD-0001-2' })).toBeNull();
    expect(screen.getByText('DÉMO Briefings quotidiens')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Modifier le constat/ })).toBeNull();
    expect(screen.queryByRole('button', { name: aud.findings.addGeneral })).toBeNull();
    const source = calls.find((call) => call.call === 'GET /capa')?.query ?? '';
    expect(source).toContain('sourceType=AUDIT_FINDING');
    expect(source).toContain(`sourceId=${FINDING}`);
  });

  it('cancels with a reason only', async () => {
    const calls = stubApi({
      [`POST /audits/${ID}/transitions`]: () =>
        jsonResponse(
          audit({
            status: 'CANCELLED',
            cancelledAt: '2026-12-10T09:00:00.000Z',
            availableActions: [],
            canRecord: false,
            canConclude: false,
            version: 3,
          }),
        ),
    });
    const { user } = renderApp(PATH, { status: 'authenticated', identity: MANAGER });

    await user.click(await screen.findByRole('button', { name: aud.actions.cancel.label }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: aud.actions.cancel.confirm });
    await user.click(confirm);
    expect(within(dialog).getByText(aud.actions.reasonMissing)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(aud.actions.reason), 'DÉMO Arrêt de l’unité');
    await user.click(confirm);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls.find((call) => call.call.endsWith('/transitions'))?.body).toEqual({
      action: 'cancel',
      version: 2,
      reason: 'DÉMO Arrêt de l’unité',
    });
  });

  it('lets a reader of another team see the audit read-only', async () => {
    stubApi({
      [`GET /audits/${ID}`]: () =>
        jsonResponse(audit({ canRecord: false, canConclude: false, findingList: [finding()] })),
    });
    renderApp(PATH, { status: 'authenticated', identity: AUDITOR });
    expect(await screen.findByText(aud.findings.readOnly)).toBeInTheDocument();
    expect(screen.getByText(aud.conclusion.none)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Ajouter un constat/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Modifier le constat/ })).toBeNull();
  });
});

describe('action from an audit finding', () => {
  it('is placed on the audited site and names the finding as its source', async () => {
    stubApi({
      [`GET /audits/${ID}`]: () =>
        jsonResponse(
          audit({
            status: 'COMPLETED',
            findingList: [finding({ actionable: true })],
            canRecord: false,
            canConclude: false,
          }),
        ),
      'GET /capa/owner-candidates': () => jsonResponse([OTHER]),
    });
    renderApp(`/capa/new?auditId=${ID}&auditFindingId=${FINDING}`, {
      status: 'authenticated',
      identity: MANAGER,
    });
    expect(
      await screen.findByText(fr.capa.create.fromAuditFinding.replace('{{number}}', 'AUD-0001-1')),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: aud.backToAudit })).toHaveAttribute('href', PATH);
    expect(screen.queryByLabelText(fr.capa.fields.site)).not.toBeInTheDocument();
  });

  it('says so when the finding takes no action', async () => {
    stubApi({
      [`GET /audits/${ID}`]: () =>
        jsonResponse(audit({ status: 'COMPLETED', findingList: [finding({ actionable: false })] })),
    });
    renderApp(`/capa/new?auditId=${ID}&auditFindingId=${FINDING}`, {
      status: 'authenticated',
      identity: MANAGER,
    });
    expect(await screen.findByText(fr.capa.create.sourceMissing)).toBeInTheDocument();
  });
});
