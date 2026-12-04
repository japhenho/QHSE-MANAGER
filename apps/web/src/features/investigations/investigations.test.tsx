import {
  type IncidentView,
  type InvestigationSummary,
  type InvestigationView,
  PERMISSIONS,
} from '@qhse/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { identityWith, jsonResponse, renderApp } from '../../test/render-app';

const fr = translations.fr;
const inv = fr.investigations;
const ID = '0193a000-0000-7000-8000-000000000501';
const INCIDENT_ID = '0193a000-0000-7000-8000-000000000201';
const LEAD = { id: '0193a000-0000-7000-8000-000000000011', email: 'demo.lead@example.test' };
const MEMBER = { id: '0193a000-0000-7000-8000-000000000012', email: 'demo.member@example.test' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** A team member holding no role at all. */
const NO_ROLE = identityWith([]);

function investigation(overrides: Partial<InvestigationView> = {}): InvestigationView {
  return {
    id: ID,
    number: 'ENQ-0001',
    status: 'IN_PROGRESS',
    incident: {
      id: INCIDENT_ID,
      number: 'INC-0001',
      status: 'INVESTIGATING',
      title: 'DÉMO Fuite au dépotage',
      description: 'DÉMO Hydrocarbure répandu sur la dalle.',
      occurredAt: '2026-11-30T07:00:00.000Z',
      occurredAtLocal: '2026-11-30T08:00',
      siteId: '0193a000-0000-7000-8000-0000000000e1',
      siteName: 'DÉMO Terminal',
      siteTimeZone: 'Africa/Brazzaville',
      companyName: 'DÉMO Société',
    },
    lead: LEAD,
    members: [MEMBER],
    timeline: [],
    immediateCauses: [],
    rootCauses: [],
    conclusions: null,
    version: 1,
    createdAt: '2026-12-01T09:00:00.000Z',
    updatedAt: '2026-12-01T09:00:00.000Z',
    submittedAt: null,
    approvedAt: null,
    approvedBy: null,
    availableActions: [],
    canEdit: true,
    canManageTeam: false,
    missingFields: ['timeline', 'immediateCauses', 'rootCauses', 'conclusions'],
    ...overrides,
  };
}

const SUMMARY: InvestigationSummary = {
  id: ID,
  number: 'ENQ-0001',
  status: 'IN_PROGRESS',
  incidentId: INCIDENT_ID,
  incidentNumber: 'INC-0001',
  incidentTitle: 'DÉMO Fuite au dépotage',
  siteName: 'DÉMO Terminal',
  siteTimeZone: 'Africa/Brazzaville',
  lead: LEAD,
  createdAt: '2026-12-01T09:00:00.000Z',
  updatedAt: '2026-12-01T09:00:00.000Z',
};

const INCIDENT: IncidentView = {
  id: INCIDENT_ID,
  number: 'INC-0001',
  status: 'INVESTIGATING',
  siteId: '0193a000-0000-7000-8000-0000000000e1',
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
  version: 5,
  createdAt: '2026-12-01T09:00:00.000Z',
  updatedAt: '2026-12-01T09:15:00.000Z',
  submittedAt: '2026-12-01T09:15:00.000Z',
  availableActions: [],
  missingFields: [],
  qualification: null,
  canQualify: false,
  investigation: null,
  canOpenInvestigation: true,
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

function stubApi(handlers: Record<string, Handler>) {
  const calls: Call[] = [];
  const all: Record<string, Handler> = {
    [`GET /investigations/${ID}/history`]: () => jsonResponse([]),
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

describe('investigation list', () => {
  it('is offered to a team member without any role, and sends the filters', async () => {
    const calls = stubApi({
      'GET /investigations': () =>
        jsonResponse({ items: [SUMMARY], page: 1, pageSize: 25, total: 1 }),
    });
    const { user } = renderApp('/investigations', { status: 'authenticated', identity: NO_ROLE });

    expect(await screen.findByRole('link', { name: 'ENQ-0001' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: fr.nav.investigations })).toBeInTheDocument();
    expect(screen.getByText('INC-0001 — DÉMO Fuite au dépotage')).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: inv.filters.mine }));
    await waitFor(() => expect(calls.some((call) => call.search.includes('mine=true'))).toBe(true));
  });
});

describe('investigation page', () => {
  it('lets the team write the analysis, then saves it with the version', async () => {
    let stored = investigation();
    const calls = stubApi({
      [`GET /investigations/${ID}`]: () => jsonResponse(stored),
      [`PATCH /investigations/${ID}`]: ({ body }) => {
        const sent = body as {
          timeline: { atLocal: string; text: string }[];
          immediateCauses: string[];
          rootCauses: string[];
          conclusions: string | null;
        };
        stored = investigation({
          version: 2,
          timeline: sent.timeline.map((fact) => ({ ...fact, at: '2026-11-30T07:15:00.000Z' })),
          immediateCauses: sent.immediateCauses,
          rootCauses: sent.rootCauses,
          conclusions: sent.conclusions,
          missingFields: [],
        });
        return jsonResponse(stored);
      },
    });
    const { user } = renderApp(`/investigations/${ID}`, {
      status: 'authenticated',
      identity: NO_ROLE,
    });

    // The incident is summarised, without a link the caller could not follow.
    expect(await screen.findByText('DÉMO Hydrocarbure répandu sur la dalle.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'INC-0001' })).not.toBeInTheDocument();
    expect(screen.getByText(/Pour soumettre l’enquête, complétez/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: inv.content.addFact }));
    await user.type(screen.getByLabelText('Fait 1'), 'Début du dépotage');
    // A fact without its time is not sent.
    await user.click(screen.getByRole('button', { name: inv.content.save }));
    expect(await screen.findAllByText(inv.content.factMissing)).toHaveLength(1);
    expect(calls.some((call) => call.call.startsWith('PATCH'))).toBe(false);

    await user.type(screen.getByLabelText('Date et heure du fait 1'), '2026-11-30T08:15');
    await user.click(
      screen.getByRole('button', { name: `Ajouter : ${inv.content.immediateCauses}` }),
    );
    await user.type(
      screen.getByLabelText(`${inv.content.immediateCauses} — ligne 1`),
      ' Vanne restée ouverte ',
    );
    await user.click(screen.getByRole('button', { name: `Ajouter : ${inv.content.rootCauses}` }));
    // A blank line is dropped.
    await user.type(screen.getByLabelText(inv.content.conclusions), 'Former les opérateurs.');
    await user.click(screen.getByRole('button', { name: inv.content.save }));

    await waitFor(() => expect(calls.some((call) => call.call.startsWith('PATCH'))).toBe(true));
    const patch = calls.find((call) => call.call.startsWith('PATCH'));
    expect(patch?.body).toEqual({
      version: 1,
      timeline: [{ atLocal: '2026-11-30T08:15', text: 'Début du dépotage' }],
      immediateCauses: ['Vanne restée ouverte'],
      rootCauses: [],
      conclusions: 'Former les opérateurs.',
    });
    expect(patch?.idempotencyKey).toMatch(UUID);
    expect(await screen.findByLabelText(inv.content.conclusions)).toHaveValue(
      'Former les opérateurs.',
    );
  });

  it('lets the lead submit, and shows a refusal in words', async () => {
    const calls = stubApi({
      [`GET /investigations/${ID}`]: () =>
        jsonResponse(investigation({ availableActions: ['submit'], missingFields: [] })),
      [`POST /investigations/${ID}/transitions`]: () => apiError(409, 'CONFLICT', 'incomplete'),
    });
    const { user } = renderApp(`/investigations/${ID}`, {
      status: 'authenticated',
      identity: NO_ROLE,
    });

    await user.click(await screen.findByRole('button', { name: inv.actions.submit.label }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: inv.actions.submit.confirm }));

    expect(await within(dialog).findByText(inv.errors.incomplete)).toBeInTheDocument();
    const post = calls.find((call) => call.call.startsWith('POST'));
    expect(post?.body).toEqual({ action: 'submit', version: 1 });
  });

  it('asks the approver for a reason before returning it', async () => {
    let stored = investigation({
      status: 'SUBMITTED',
      canEdit: false,
      availableActions: ['approve', 'return'],
      missingFields: [],
    });
    const calls = stubApi({
      [`GET /investigations/${ID}`]: () => jsonResponse(stored),
      [`POST /investigations/${ID}/transitions`]: ({ body }) => {
        const action = (body as { action: string }).action;
        if (action === 'approve') return apiError(403, 'FORBIDDEN', 'separation_of_duties');
        stored = investigation({ version: 2, canEdit: false });
        return jsonResponse(stored);
      },
    });
    const { user } = renderApp(`/investigations/${ID}`, {
      status: 'authenticated',
      identity: identityWith([PERMISSIONS.INCIDENT_READ, PERMISSIONS.INVESTIGATION_APPROVE]),
    });

    await user.click(await screen.findByRole('button', { name: inv.actions.approve.label }));
    let dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: inv.actions.approve.confirm }));
    expect(await within(dialog).findByText(inv.errors.separation_of_duties)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: inv.cancel }));

    await user.click(screen.getByRole('button', { name: inv.actions.return.label }));
    dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: inv.actions.return.confirm }));
    expect(await within(dialog).findByText(inv.actions.reasonMissing)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(inv.actions.reason), 'Causes à approfondir');
    await user.click(within(dialog).getByRole('button', { name: inv.actions.return.confirm }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const returned = calls.filter((call) => call.call.startsWith('POST')).at(-1);
    expect(returned?.body).toEqual({
      action: 'return',
      version: 1,
      reason: 'Causes à approfondir',
    });
    // The incident is offered as a link to whoever reads incidents.
    expect(screen.getByRole('link', { name: 'INC-0001' })).toBeInTheDocument();
  });

  it('shows an approved investigation read-only', async () => {
    stubApi({
      [`GET /investigations/${ID}`]: () =>
        jsonResponse(
          investigation({
            status: 'APPROVED',
            canEdit: false,
            approvedAt: '2026-12-02T10:00:00.000Z',
            approvedBy: {
              id: '0193a000-0000-7000-8000-000000000013',
              email: 'demo.approver@example.test',
            },
            timeline: [
              { at: '2026-11-30T07:15:00.000Z', atLocal: '2026-11-30T08:15', text: 'DÉMO Début' },
            ],
            immediateCauses: ['DÉMO Vanne ouverte'],
            rootCauses: ['DÉMO Procédure absente'],
            conclusions: 'DÉMO Conclusions',
            missingFields: [],
          }),
        ),
    });
    renderApp(`/investigations/${ID}`, {
      status: 'authenticated',
      identity: identityWith([PERMISSIONS.INCIDENT_READ]),
    });

    expect(await screen.findByText('DÉMO Procédure absente')).toBeInTheDocument();
    expect(screen.getByText(/Approuvée par demo\.approver@example\.test/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: inv.content.save })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: inv.team.edit })).not.toBeInTheDocument();
  });
});

describe('investigation of an incident', () => {
  it('opens it with its team, from the incident, and goes to it', async () => {
    const calls = stubApi({
      [`GET /incidents/${INCIDENT_ID}`]: () => jsonResponse(INCIDENT),
      [`GET /incidents/${INCIDENT_ID}/history`]: () => jsonResponse([]),
      [`GET /incidents/${INCIDENT_ID}/attachments`]: () =>
        jsonResponse({ items: [], canAdd: false, limit: 20 }),
      'GET /investigations/team-candidates': () => jsonResponse([LEAD, MEMBER]),
      // The fake server keeps a single, known id whatever the client proposes.
      'POST /investigations': () => jsonResponse(investigation(), 201),
      [`GET /investigations/${ID}`]: () => jsonResponse(investigation()),
    });
    const { user, router } = renderApp(`/incidents/${INCIDENT_ID}`);

    expect(await screen.findByText(inv.incidentBlock.none)).toBeInTheDocument();
    expect(screen.getByText(inv.incidentBlock.waiting)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: inv.incidentBlock.open }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: inv.incidentBlock.confirm }));
    expect(await within(dialog).findByText(inv.team.leadMissing)).toBeInTheDocument();

    await user.selectOptions(within(dialog).getByLabelText(inv.team.lead), LEAD.id);
    // The lead is not offered as a member.
    expect(within(dialog).queryByRole('checkbox', { name: LEAD.email })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('checkbox', { name: MEMBER.email }));
    await user.click(within(dialog).getByRole('button', { name: inv.incidentBlock.confirm }));

    await waitFor(() => expect(router.state.location.pathname).toBe(`/investigations/${ID}`));
    const post = calls.find((call) => call.call === 'POST /investigations');
    expect(post?.body).toEqual({
      id: expect.stringMatching(UUID),
      incidentId: INCIDENT_ID,
      leadId: LEAD.id,
      memberIds: [MEMBER.id],
    });
    expect(calls.find((call) => call.call === 'GET /investigations/team-candidates')?.search).toBe(
      `?incidentId=${INCIDENT_ID}`,
    );
  });

  it('links to the investigation once opened', async () => {
    stubApi({
      [`GET /incidents/${INCIDENT_ID}`]: () =>
        jsonResponse({
          ...INCIDENT,
          canOpenInvestigation: false,
          investigation: { id: ID, number: 'ENQ-0001', status: 'SUBMITTED' },
        }),
      [`GET /incidents/${INCIDENT_ID}/history`]: () => jsonResponse([]),
      [`GET /incidents/${INCIDENT_ID}/attachments`]: () =>
        jsonResponse({ items: [], canAdd: false, limit: 20 }),
    });
    renderApp(`/incidents/${INCIDENT_ID}`);

    const link = await screen.findByRole('link', { name: 'Enquête ENQ-0001' });
    expect(link).toHaveAttribute('href', `/investigations/${ID}`);
    expect(screen.getByText(inv.statuses.SUBMITTED)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: inv.incidentBlock.open })).not.toBeInTheDocument();
  });
});
