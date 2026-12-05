import {
  type CapaSummary,
  type CapaView,
  type IncidentView,
  PERMISSIONS,
  type RiskView,
} from '@qhse/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { browser } from '../../lib/browser';
import { identityWith, jsonResponse, renderApp, scopedIdentity } from '../../test/render-app';

const fr = translations.fr;
const capa = fr.capa;
const ID = '0193a000-0000-7000-8000-000000000601';
const SITE_ID = '0193a000-0000-7000-8000-0000000000e1';
const INCIDENT_ID = '0193a000-0000-7000-8000-000000000201';
const RISK_ID = '0193a000-0000-7000-8000-000000000501';
const OWNER = { id: '0193a000-0000-7000-8000-000000000011', email: 'demo.owner@example.test' };
const OTHER = { id: '0193a000-0000-7000-8000-000000000012', email: 'demo.other@example.test' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Reads actions on a site: may own them, not manage them. */
const OWNER_IDENTITY = scopedIdentity([PERMISSIONS.CAPA_READ]);

function action(overrides: Partial<CapaView> = {}): CapaView {
  return {
    id: ID,
    number: 'ACT-0001',
    status: 'OPEN',
    type: 'CORRECTIVE',
    priority: 'HIGH',
    title: 'DÉMO Remplacer le joint du bras B2',
    siteId: SITE_ID,
    siteName: 'DÉMO Terminal',
    siteTimeZone: 'Africa/Brazzaville',
    owner: OWNER,
    dueDate: '2026-12-10',
    overdue: false,
    source: null,
    createdAt: '2026-12-01T09:00:00.000Z',
    updatedAt: '2026-12-01T09:00:00.000Z',
    description: 'DÉMO Joint fissuré constaté au contrôle.',
    companyName: 'DÉMO Société',
    createdBy: OTHER,
    startedAt: null,
    completedAt: null,
    verification: null,
    closedAt: null,
    requirements: { evidence: false, verification: false },
    evidenceCount: 0,
    version: 1,
    availableActions: [],
    canManage: true,
    ...overrides,
  };
}

const summary = (overrides: Partial<CapaSummary> = {}): CapaSummary => {
  const {
    description,
    companyName,
    createdBy,
    startedAt,
    completedAt,
    verification,
    closedAt,
    requirements,
    evidenceCount,
    version,
    availableActions,
    canManage,
    ...rest
  } = action();
  void [
    description,
    companyName,
    createdBy,
    startedAt,
    completedAt,
    verification,
    closedAt,
    requirements,
    evidenceCount,
    version,
    availableActions,
    canManage,
  ];
  return { ...rest, ...overrides };
};

const INCIDENT: IncidentView = {
  id: INCIDENT_ID,
  number: 'INC-0001',
  status: 'UNDER_REVIEW',
  siteId: SITE_ID,
  siteName: 'DÉMO Terminal',
  companyId: '0193a000-0000-7000-8000-0000000000c1',
  companyName: 'DÉMO Société',
  siteTimeZone: 'Africa/Brazzaville',
  occurredAt: '2026-11-30T07:00:00.000Z',
  occurredAtLocal: '2026-11-30T08:00',
  eventType: null,
  severity: null,
  title: 'DÉMO Fuite au dépotage',
  description: 'DÉMO Hydrocarbure répandu sur la dalle.',
  locationDetail: null,
  reportedBy: { id: '0193a000-0000-7000-8000-000000000001', email: 'demo.user@example.test' },
  version: 3,
  createdAt: '2026-12-01T09:00:00.000Z',
  updatedAt: '2026-12-01T09:15:00.000Z',
  submittedAt: '2026-12-01T09:15:00.000Z',
  availableActions: [],
  missingFields: [],
  qualification: null,
  canQualify: false,
  investigation: null,
  canOpenInvestigation: false,
};

interface Call {
  call: string;
  search: string;
  body?: unknown;
  idempotencyKey?: string | null;
}
type Handler = (call: Call) => Response;

const apiError = (status: number, code: string, reason: string) =>
  jsonResponse({ code, message: 'developer message', details: { reason } }, status);
const page = (items: CapaSummary[]) =>
  jsonResponse({ items, page: 1, pageSize: 25, total: items.length });

function stubApi(handlers: Record<string, Handler>) {
  const calls: Call[] = [];
  const all: Record<string, Handler> = {
    [`GET /capa/${ID}/history`]: () => jsonResponse([]),
    [`GET /capa/${ID}/evidence`]: () => jsonResponse({ items: [], canAdd: false, limit: 20 }),
    [`GET /capa/owner-candidates`]: () => jsonResponse([OWNER, OTHER]),
    ...handlers,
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
      const handler = all[entry.call];
      if (!handler) throw new Error(`Unexpected API call: ${entry.call}`);
      return handler(entry);
    }),
  );
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('action list', () => {
  it('shows the late ones as the server says, and sends the filters', async () => {
    const calls = stubApi({
      'GET /capa': () => page([summary({ overdue: true })]),
    });
    const { user } = renderApp('/capa', { status: 'authenticated', identity: OWNER_IDENTITY });

    const row = (await screen.findByRole('link', { name: 'ACT-0001' })).closest('tr');
    if (!row) throw new Error('no row');
    expect(within(row).getByText(capa.overdue)).toBeInTheDocument();
    expect(within(row).getByText('10/12/2026')).toBeInTheDocument();
    expect(within(row).getByText(capa.priorities.HIGH)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: fr.nav.capa })).toBeInTheDocument();
    // Reading is not managing: no creation offered.
    expect(screen.queryByRole('link', { name: capa.newAction })).not.toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: capa.filters.overdue }));
    await user.click(screen.getByRole('checkbox', { name: capa.filters.mine }));
    await waitFor(() =>
      expect(
        calls.some(
          (call) => call.search.includes('overdue=true') && call.search.includes('mine=true'),
        ),
      ).toBe(true),
    );
  });

  it('is not offered without capa:read', () => {
    stubApi({});
    renderApp('/', { status: 'authenticated', identity: identityWith([]) });
    expect(screen.queryByRole('link', { name: fr.nav.capa })).not.toBeInTheDocument();
  });
});

describe('creating an action', () => {
  it('on a chosen site: owners of that site, required fields, a client id and a key', async () => {
    const calls = stubApi({
      'GET /capa/creation-sites': () =>
        jsonResponse([
          {
            id: SITE_ID,
            name: 'DÉMO Terminal',
            companyName: 'DÉMO Société',
            timeZone: 'Africa/Brazzaville',
          },
        ]),
      'POST /capa': () => jsonResponse(action(), 201),
      [`GET /capa/${ID}`]: () => jsonResponse(action()),
    });
    const { user } = renderApp('/capa/new');

    const site = await screen.findByLabelText(capa.fields.site);
    await waitFor(() => expect(site).toBeEnabled());
    await user.click(screen.getByRole('button', { name: capa.create.submit }));
    expect(screen.getAllByText(capa.fields.required).length).toBeGreaterThan(0);
    expect(calls.some((call) => call.call === 'POST /capa')).toBe(false);

    await user.selectOptions(site, SITE_ID);
    await user.selectOptions(screen.getByLabelText(capa.fields.type), 'PREVENTIVE');
    await user.selectOptions(screen.getByLabelText(capa.fields.priority), 'CRITICAL');
    await user.type(screen.getByLabelText(capa.fields.title), '  DÉMO Contrôler les joints  ');
    const owner = screen.getByLabelText(capa.fields.owner);
    await waitFor(() => expect(owner).toBeEnabled());
    await user.selectOptions(owner, OWNER.id);
    await user.type(screen.getByLabelText(capa.fields.dueDate), '2026-12-20');
    expect(screen.getByText(/Africa\/Brazzaville/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: capa.create.submit }));

    expect(await screen.findByRole('heading', { name: /^ACT-0001/ })).toBeInTheDocument();
    const post = calls.find((call) => call.call === 'POST /capa');
    expect(post?.body).toEqual({
      id: expect.stringMatching(UUID),
      type: 'PREVENTIVE',
      priority: 'CRITICAL',
      title: 'DÉMO Contrôler les joints',
      siteId: SITE_ID,
      ownerId: OWNER.id,
      dueDate: '2026-12-20',
    });
    expect(post?.idempotencyKey).toEqual(expect.any(String));
    expect(calls.find((call) => call.call === 'GET /capa/owner-candidates')?.search).toBe(
      `?siteId=${SITE_ID}`,
    );
  });

  it('from an incident: on its site, named as the source, with the server’s refusal shown', async () => {
    let refuse = true;
    const calls = stubApi({
      [`GET /incidents/${INCIDENT_ID}`]: () => jsonResponse(INCIDENT),
      'POST /capa': () =>
        refuse
          ? apiError(400, 'BAD_REQUEST', 'owner_unavailable')
          : jsonResponse(
              action({ source: { type: 'INCIDENT', id: INCIDENT_ID, reference: 'INC-0001' } }),
              201,
            ),
      [`GET /capa/${ID}`]: () => jsonResponse(action()),
    });
    const { user } = renderApp(`/capa/new?incidentId=${INCIDENT_ID}`);

    expect(
      await screen.findByText(capa.create.fromIncident.replace('{{number}}', 'INC-0001')),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText(capa.fields.site)).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText(capa.fields.type), 'CORRECTIVE');
    await user.selectOptions(screen.getByLabelText(capa.fields.priority), 'MEDIUM');
    await user.type(screen.getByLabelText(capa.fields.title), 'DÉMO Remplacer le joint');
    const owner = screen.getByLabelText(capa.fields.owner);
    await waitFor(() => expect(owner).toBeEnabled());
    await user.selectOptions(owner, OTHER.id);
    await user.type(screen.getByLabelText(capa.fields.dueDate), '2026-12-15');
    await user.click(screen.getByRole('button', { name: capa.create.submit }));

    expect(await screen.findByText(capa.errors.owner_unavailable)).toBeInTheDocument();
    const posts = calls.filter((call) => call.call === 'POST /capa');
    expect(posts[0]?.body).toMatchObject({ source: { type: 'INCIDENT', id: INCIDENT_ID } });
    expect(posts[0]?.body).not.toHaveProperty('siteId');

    // Retried with the same identifier: one action, whatever the number of attempts.
    refuse = false;
    await user.click(screen.getByRole('button', { name: capa.create.submit }));
    await screen.findByRole('heading', { name: /^ACT-0001/ });
    const [first, second] = calls.filter((call) => call.call === 'POST /capa');
    expect((second?.body as { id: string }).id).toBe((first?.body as { id: string }).id);
  });
});

describe('action from a risk', () => {
  const RISK: RiskView = {
    id: RISK_ID,
    number: 'RSK-0001',
    status: 'ACTIVE',
    siteId: SITE_ID,
    siteName: 'DÉMO Terminal',
    siteTimeZone: 'Africa/Brazzaville',
    activity: 'DÉMO Levage',
    hazard: 'DÉMO Chute de charge',
    initialLevel: null,
    residualLevel: null,
    assessedAt: null,
    createdAt: '2026-11-30T09:00:00.000Z',
    updatedAt: '2026-11-30T09:00:00.000Z',
    consequences: 'DÉMO Écrasement',
    companyName: 'DÉMO Société',
    createdBy: OTHER,
    archivedAt: null,
    version: 1,
    assessments: [],
    availableActions: [],
    canManage: true,
  };

  it('is placed on the risk’s site and names the risk as its source', async () => {
    const calls = stubApi({
      [`GET /risks/${RISK_ID}`]: () => jsonResponse(RISK),
      'POST /capa': () =>
        jsonResponse(action({ source: { type: 'RISK', id: RISK_ID, reference: 'RSK-0001' } }), 201),
    });
    const { user, router } = renderApp(`/capa/new?riskId=${RISK_ID}`);

    expect(
      await screen.findByText(capa.create.fromRisk.replace('{{number}}', 'RSK-0001')),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: fr.risks.backToRisk })).toHaveAttribute(
      'href',
      `/risks/${RISK_ID}`,
    );
    expect(screen.queryByLabelText(capa.fields.site)).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText(capa.fields.type), 'PREVENTIVE');
    await user.selectOptions(screen.getByLabelText(capa.fields.priority), 'MEDIUM');
    await user.type(screen.getByLabelText(capa.fields.title), 'DÉMO Contrôler les élingues');
    const owner = screen.getByLabelText(capa.fields.owner);
    await waitFor(() => expect(owner).toBeEnabled());
    await user.selectOptions(owner, OWNER.id);
    await user.type(screen.getByLabelText(capa.fields.dueDate), '2026-12-15');
    await user.click(screen.getByRole('button', { name: capa.create.submit }));

    await waitFor(() => expect(router.state.location.pathname).toBe(`/capa/${ID}`));
    const post = calls.find((call) => call.call === 'POST /capa');
    expect(post?.body).toMatchObject({ source: { type: 'RISK', id: RISK_ID } });
    expect(post?.body).not.toHaveProperty('siteId');
  });

  it('links its risk for a reader of the register, and only names it otherwise', async () => {
    stubApi({
      [`GET /capa/${ID}`]: () =>
        jsonResponse(action({ source: { type: 'RISK', id: RISK_ID, reference: 'RSK-0001' } })),
    });
    const label = capa.fields.riskSource.replace('{{number}}', 'RSK-0001');
    const first = renderApp(`/capa/${ID}`, {
      status: 'authenticated',
      identity: scopedIdentity([PERMISSIONS.CAPA_READ, PERMISSIONS.RISK_READ]),
    });
    expect(await screen.findByRole('link', { name: label })).toHaveAttribute(
      'href',
      `/risks/${RISK_ID}`,
    );
    first.unmount();

    renderApp(`/capa/${ID}`, { status: 'authenticated', identity: OWNER_IDENTITY });
    expect(await screen.findByText(label)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: label })).toBeNull();
  });
});

describe('action page', () => {
  it('lets its owner start it, and nothing more', async () => {
    let stored = action({ canManage: false, availableActions: ['start'] });
    const calls = stubApi({
      [`GET /capa/${ID}`]: () => jsonResponse(stored),
      [`POST /capa/${ID}/transitions`]: () => {
        stored = action({
          canManage: false,
          status: 'IN_PROGRESS',
          startedAt: '2026-12-02T08:00:00.000Z',
          version: 2,
        });
        return jsonResponse(stored);
      },
    });
    const { user } = renderApp(`/capa/${ID}`, {
      status: 'authenticated',
      identity: OWNER_IDENTITY,
    });

    await user.click(await screen.findByRole('button', { name: capa.actions.start.label }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: capa.actions.start.confirm }));
    expect(await screen.findByText(capa.statuses.IN_PROGRESS)).toBeInTheDocument();
    expect(calls.find((call) => call.call.startsWith('POST'))?.body).toEqual({
      action: 'start',
      version: 1,
    });
    expect(screen.queryByRole('button', { name: capa.assignment.save })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: capa.edit.save })).not.toBeInTheDocument();
    // The source, standalone here, is said.
    expect(screen.getByText(capa.fields.standalone)).toBeInTheDocument();
  });

  it('sends only what changed in the description, with the version', async () => {
    const calls = stubApi({
      [`GET /capa/${ID}`]: () => jsonResponse(action()),
      [`PATCH /capa/${ID}`]: () => jsonResponse(action({ priority: 'CRITICAL', version: 2 })),
    });
    const { user } = renderApp(`/capa/${ID}`);

    const save = await screen.findByRole('button', { name: capa.edit.save });
    expect(save).toBeDisabled();
    await user.selectOptions(screen.getByLabelText(capa.fields.priority), 'CRITICAL');
    await user.click(save);
    await waitFor(() =>
      expect(calls.find((call) => call.call === `PATCH /capa/${ID}`)?.body).toEqual({
        version: 1,
        priority: 'CRITICAL',
      }),
    );
  });

  it('changes the owner or the due date only with a reason', async () => {
    const calls = stubApi({
      [`GET /capa/${ID}`]: () => jsonResponse(action()),
      [`PUT /capa/${ID}/assignment`]: () =>
        jsonResponse(action({ owner: OTHER, dueDate: '2026-12-24', version: 2 })),
    });
    const { user } = renderApp(`/capa/${ID}`);

    const save = await screen.findByRole('button', { name: capa.assignment.save });
    await user.click(save);
    expect(await screen.findByText(capa.assignment.unchanged)).toBeInTheDocument();

    const owners = screen.getAllByLabelText(capa.fields.owner);
    const owner = owners[owners.length - 1];
    if (!owner) throw new Error('no owner field');
    await waitFor(() => expect(owner).toBeEnabled());
    await user.selectOptions(owner, OTHER.id);
    const due = screen.getAllByLabelText(capa.fields.dueDate).at(-1);
    if (!due) throw new Error('no due date field');
    await user.clear(due);
    await user.type(due, '2026-12-24');
    await user.click(save);
    expect(await screen.findByText(capa.assignment.reasonMissing)).toBeInTheDocument();
    expect(calls.some((call) => call.call.startsWith('PUT'))).toBe(false);

    await user.type(screen.getByLabelText(capa.assignment.reason), 'DÉMO Départ en congé');
    await user.click(save);
    await waitFor(() =>
      expect(calls.find((call) => call.call.startsWith('PUT'))?.body).toEqual({
        version: 1,
        ownerId: OTHER.id,
        dueDate: '2026-12-24',
        reason: 'DÉMO Départ en congé',
      }),
    );
  });
});

describe('printed record (P2-16)', () => {
  const pdf = fr.pdf;
  const pdfFile = () =>
    new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="action-ACT-0001.pdf"',
      },
    });

  it('downloads the action as PDF in the interface language, then reads its history again', async () => {
    let historyReads = 0;
    const calls = stubApi({
      [`GET /capa/${ID}`]: () => jsonResponse(action()),
      [`GET /capa/${ID}/pdf`]: pdfFile,
      [`GET /capa/${ID}/history`]: () => {
        historyReads += 1;
        return jsonResponse([]);
      },
    });
    const saved = vi.spyOn(browser, 'save').mockImplementation(() => undefined);
    const { user } = renderApp(`/capa/${ID}`, {
      status: 'authenticated',
      identity: OWNER_IDENTITY,
    });

    await user.click(await screen.findByRole('button', { name: pdf.label }));

    await screen.findByText(pdf.done.replace('{{name}}', 'action-ACT-0001.pdf'));
    expect(calls.find((call) => call.call === `GET /capa/${ID}/pdf`)?.search).toBe('?locale=fr');
    expect(saved).toHaveBeenCalledTimes(1);
    const [blob, name] = saved.mock.calls[0] ?? [];
    expect(name).toBe('action-ACT-0001.pdf');
    expect(new Uint8Array(await (blob as Blob).arrayBuffer())).toEqual(
      new Uint8Array([0x25, 0x50, 0x44, 0x46]),
    );
    // The generation is in the history now: the card reads it again.
    await waitFor(() => expect(historyReads).toBe(2));
  });

  it('says why the PDF was refused, in the interface language', async () => {
    stubApi({
      [`GET /capa/${ID}`]: () => jsonResponse(action()),
      [`GET /capa/${ID}/pdf`]: () =>
        jsonResponse({ code: 'NOT_FOUND', message: 'developer message' }, 404),
    });
    const saved = vi.spyOn(browser, 'save').mockImplementation(() => undefined);
    const { user } = renderApp(`/capa/${ID}`, {
      status: 'authenticated',
      identity: OWNER_IDENTITY,
    });

    await user.click(await screen.findByRole('button', { name: pdf.label }));

    expect(await screen.findByText(fr.errors.codes.NOT_FOUND)).toBeInTheDocument();
    expect(screen.queryByText('developer message')).not.toBeInTheDocument();
    expect(saved).not.toHaveBeenCalled();
  });
});

describe('workflow (P2-07)', () => {
  it('asks the owner for a report before marking the action as done', async () => {
    let stored = action({
      status: 'IN_PROGRESS',
      startedAt: '2026-12-02T08:00:00.000Z',
      canManage: false,
      availableActions: ['complete'],
    });
    const calls = stubApi({
      [`GET /capa/${ID}`]: () => jsonResponse(stored),
      // Evidence may be added only while the action is being worked on.
      [`GET /capa/${ID}/evidence`]: () =>
        jsonResponse({ items: [], canAdd: stored.status === 'IN_PROGRESS', limit: 20 }),
      [`POST /capa/${ID}/transitions`]: () => {
        stored = action({
          ...stored,
          status: 'COMPLETED',
          completedAt: '2026-12-03T08:00:00.000Z',
          availableActions: [],
          version: 2,
        });
        return jsonResponse(stored);
      },
    });
    const { user } = renderApp(`/capa/${ID}`, {
      status: 'authenticated',
      identity: OWNER_IDENTITY,
    });

    expect(await screen.findByRole('region', { name: capa.evidence.addTitle })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: capa.actions.complete.label }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: capa.actions.complete.confirm }));
    expect(await within(dialog).findByText(capa.actions.reasonMissing)).toBeInTheDocument();
    expect(calls.some((call) => call.call.startsWith('POST'))).toBe(false);

    await user.type(
      within(dialog).getByLabelText(capa.actions.complete.reason),
      'DÉMO Joint remplacé, essai concluant',
    );
    await user.click(within(dialog).getByRole('button', { name: capa.actions.complete.confirm }));
    expect(await screen.findByText(capa.statuses.COMPLETED)).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.queryByRole('region', { name: capa.evidence.addTitle }),
      ).not.toBeInTheDocument(),
    );
    expect(calls.find((call) => call.call.startsWith('POST'))?.body).toEqual({
      action: 'complete',
      version: 1,
      reason: 'DÉMO Joint remplacé, essai concluant',
    });
  });

  it('says what a critical action needs, and lets its owner add evidence', async () => {
    stubApi({
      [`GET /capa/${ID}`]: () =>
        jsonResponse(
          action({
            status: 'IN_PROGRESS',
            priority: 'CRITICAL',
            startedAt: '2026-12-02T08:00:00.000Z',
            requirements: { evidence: true, verification: true },
            canManage: false,
            // The server holds "complete" back until evidence is added.
            availableActions: [],
          }),
        ),
      [`GET /capa/${ID}/evidence`]: () => jsonResponse({ items: [], canAdd: true, limit: 20 }),
    });
    renderApp(`/capa/${ID}`, { status: 'authenticated', identity: OWNER_IDENTITY });

    expect(
      await screen.findByText(capa.requirements.evidence.replace('{{count}}', '0')),
    ).toBeInTheDocument();
    expect(screen.getByText(capa.requirements.verification)).toBeInTheDocument();
    expect(await screen.findByText(capa.evidence.empty)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: capa.evidence.addTitle })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: capa.actions.complete.label }),
    ).not.toBeInTheDocument();
  });

  it('records a verification with its findings, and shows who verified', async () => {
    const VERIFIER = {
      id: '0193a000-0000-7000-8000-000000000013',
      email: 'demo.verif@example.test',
    };
    let stored = action({
      status: 'COMPLETED',
      startedAt: '2026-12-02T08:00:00.000Z',
      completedAt: '2026-12-03T08:00:00.000Z',
      canManage: false,
      availableActions: ['verify_effective', 'verify_ineffective', 'close'],
    });
    const calls = stubApi({
      [`GET /capa/${ID}`]: () => jsonResponse(stored),
      [`POST /capa/${ID}/transitions`]: () => {
        stored = action({
          ...stored,
          status: 'VERIFIED',
          verification: { by: VERIFIER, at: '2026-12-04T08:00:00.000Z' },
          availableActions: ['close'],
          version: 2,
        });
        return jsonResponse(stored);
      },
    });
    const { user } = renderApp(`/capa/${ID}`);

    await user.click(
      await screen.findByRole('button', { name: capa.actions.verify_effective.label }),
    );
    const dialog = await screen.findByRole('dialog');
    await user.type(
      within(dialog).getByLabelText(capa.actions.verify_effective.reason),
      'DÉMO Aucune fuite après 7 jours',
    );
    await user.click(
      within(dialog).getByRole('button', { name: capa.actions.verify_effective.confirm }),
    );
    expect(await screen.findByText(capa.statuses.VERIFIED)).toBeInTheDocument();
    expect(screen.getByText(new RegExp(VERIFIER.email))).toBeInTheDocument();
    expect(calls.find((call) => call.call.startsWith('POST'))?.body).toEqual({
      action: 'verify_effective',
      version: 1,
      reason: 'DÉMO Aucune fuite après 7 jours',
    });
  });

  it('shows the refusal of the server in the words of its reason', async () => {
    stubApi({
      [`GET /capa/${ID}`]: () =>
        jsonResponse(
          action({
            status: 'COMPLETED',
            startedAt: '2026-12-02T08:00:00.000Z',
            completedAt: '2026-12-03T08:00:00.000Z',
            availableActions: ['close'],
          }),
        ),
      [`POST /capa/${ID}/transitions`]: () => apiError(409, 'CONFLICT', 'verification_required'),
    });
    const { user } = renderApp(`/capa/${ID}`);

    await user.click(await screen.findByRole('button', { name: capa.actions.close.label }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: capa.actions.close.confirm }));
    expect(await within(dialog).findByText(capa.errors.verification_required)).toBeInTheDocument();
  });
});

describe('incident page', () => {
  it('lists the actions from the incident and offers to create one from it', async () => {
    const calls = stubApi({
      [`GET /incidents/${INCIDENT_ID}`]: () => jsonResponse(INCIDENT),
      [`GET /incidents/${INCIDENT_ID}/attachments`]: () => jsonResponse([]),
      [`GET /incidents/${INCIDENT_ID}/history`]: () => jsonResponse([]),
      'GET /capa': () =>
        page([summary({ source: { type: 'INCIDENT', id: INCIDENT_ID, reference: 'INC-0001' } })]),
    });
    renderApp(`/incidents/${INCIDENT_ID}`);

    const block = (await screen.findByRole('heading', { name: capa.incidentBlock.title })).closest(
      'section',
    );
    if (!block) throw new Error('no block');
    expect(await within(block).findByRole('link', { name: 'ACT-0001' })).toHaveAttribute(
      'href',
      `/capa/${ID}`,
    );
    expect(within(block).getByRole('link', { name: capa.incidentBlock.create })).toHaveAttribute(
      'href',
      `/capa/new?incidentId=${INCIDENT_ID}`,
    );
    const search = calls.find((call) => call.call === 'GET /capa')?.search ?? '';
    expect(search).toContain('sourceType=INCIDENT');
    expect(search).toContain(`sourceId=${INCIDENT_ID}`);
  });
});
