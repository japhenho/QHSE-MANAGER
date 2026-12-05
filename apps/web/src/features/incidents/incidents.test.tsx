import {
  type IncidentView,
  PERMISSIONS,
  type ReportingSite,
  type ResolvedClassificationValue,
} from '@qhse/shared';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { identityWith, jsonResponse, renderApp, scopedIdentity } from '../../test/render-app';
import { AUTOSAVE_DELAY_MS } from './IncidentForm';

const fr = translations.fr;
const inc = fr.incidents;
const INCIDENT_ID = '0193a000-0000-7000-8000-000000000201';
const SITE_A: ReportingSite = {
  id: '0193a000-0000-7000-8000-0000000000e1',
  name: 'DÉMO Terminal',
  companyName: 'DÉMO Société',
  timeZone: 'Africa/Brazzaville',
};
const SITE_B: ReportingSite = {
  id: '0193a000-0000-7000-8000-0000000000e2',
  name: 'DÉMO Base',
  companyName: 'DÉMO Société',
  timeZone: 'Africa/Douala',
};
const NEAR_MISS: ResolvedClassificationValue = {
  id: '0193a000-0000-7000-8000-000000000101',
  kind: 'EVENT_TYPE',
  code: 'NEAR_MISS',
  labels: { fr: 'DÉMO Presque-accident', en: 'DEMO Near miss' },
  rank: 2,
  origin: 'tenant',
};
const MAJOR: ResolvedClassificationValue = {
  id: '0193a000-0000-7000-8000-000000000103',
  kind: 'SEVERITY',
  code: 'MAJOR',
  labels: { fr: 'DÉMO Majeure', en: 'DEMO Major' },
  rank: 4,
  origin: 'tenant',
};

function incident(overrides: Partial<IncidentView> = {}): IncidentView {
  return {
    id: INCIDENT_ID,
    number: 'INC-0001',
    status: 'DRAFT',
    siteId: SITE_A.id,
    siteName: SITE_A.name,
    siteTimeZone: SITE_A.timeZone,
    companyId: '0193a000-0000-7000-8000-0000000000c1',
    companyName: SITE_A.companyName,
    occurredAt: null,
    occurredAtLocal: null,
    eventType: null,
    severity: null,
    title: null,
    description: null,
    locationDetail: null,
    reportedBy: { id: '0193a000-0000-7000-8000-000000000001', email: 'demo.user@example.test' },
    version: 1,
    createdAt: '2026-12-01T09:00:00.000Z',
    updatedAt: '2026-12-01T09:00:00.000Z',
    submittedAt: null,
    availableActions: ['submit'],
    missingFields: ['occurredAtLocal', 'eventTypeId', 'severityId', 'title', 'description'],
    qualification: null,
    canQualify: false,
    investigation: null,
    canOpenInvestigation: false,
    ...overrides,
  };
}

const SUBMITTED = incident({
  status: 'SUBMITTED',
  occurredAt: '2026-12-01T07:30:00.000Z',
  occurredAtLocal: '2026-12-01T08:30',
  eventType: { id: NEAR_MISS.id, code: NEAR_MISS.code, labels: NEAR_MISS.labels },
  severity: { id: MAJOR.id, code: MAJOR.code, labels: MAJOR.labels },
  title: 'DÉMO Chute d’objet',
  description: 'DÉMO Une clé est tombée du deuxième niveau.',
  locationDetail: 'DÉMO Quai 2',
  version: 3,
  submittedAt: '2026-12-01T09:15:00.000Z',
  availableActions: [],
  missingFields: [],
});

const HISTORY = [
  {
    id: '0193a000-0000-7000-8000-000000000301',
    occurredAt: '2026-12-01T08:00:00.000Z',
    action: 'incident.created',
    actorEmail: 'demo.user@example.test',
    fromStatus: null,
    toStatus: null,
    reason: null,
  },
  {
    id: '0193a000-0000-7000-8000-000000000302',
    occurredAt: '2026-12-01T09:15:00.000Z',
    action: 'incident.submitted',
    actorEmail: 'demo.user@example.test',
    fromStatus: 'DRAFT',
    toStatus: 'SUBMITTED',
    reason: null,
  },
  {
    id: '0193a000-0000-7000-8000-000000000303',
    occurredAt: '2026-12-02T10:00:00.000Z',
    action: 'incident.rejected',
    actorEmail: 'demo.reviewer@example.test',
    fromStatus: 'SUBMITTED',
    toStatus: 'REJECTED',
    reason: 'DÉMO Doublon',
  },
];

const page = <T,>(items: T[]) =>
  jsonResponse({ items, page: 1, pageSize: 25, total: items.length });
const apiError = (status: number, code: string, reason?: string) =>
  jsonResponse(
    { code, message: 'developer message', ...(reason ? { details: { reason } } : {}) },
    status,
  );

interface Call {
  call: string;
  search: string;
  body?: unknown;
  idempotencyKey?: string | null;
}

type Handler = (call: Call) => Response;

/** A fake server keeping one draft, enough to follow the declaration from end to end. */
function stubApi(overrides: Record<string, Handler> = {}, sites: ReportingSite[] = [SITE_A]) {
  const calls: Call[] = [];
  let stored: IncidentView | undefined;
  const merge = (body: Record<string, unknown>): IncidentView => {
    const base = stored ?? incident();
    const next: IncidentView = { ...base, version: stored ? base.version + 1 : 1 };
    if ('occurredAtLocal' in body) next.occurredAtLocal = body['occurredAtLocal'] as string | null;
    if ('title' in body) next.title = body['title'] as string | null;
    if ('description' in body) next.description = body['description'] as string | null;
    if ('locationDetail' in body) next.locationDetail = body['locationDetail'] as string | null;
    if ('eventTypeId' in body)
      next.eventType = body['eventTypeId']
        ? { id: NEAR_MISS.id, code: NEAR_MISS.code, labels: NEAR_MISS.labels }
        : null;
    if ('severityId' in body)
      next.severity = body['severityId']
        ? { id: MAJOR.id, code: MAJOR.code, labels: MAJOR.labels }
        : null;
    next.missingFields = [
      ...(next.occurredAtLocal ? [] : (['occurredAtLocal'] as const)),
      ...(next.eventType ? [] : (['eventTypeId'] as const)),
      ...(next.severity ? [] : (['severityId'] as const)),
      ...(next.title ? [] : (['title'] as const)),
      ...(next.description ? [] : (['description'] as const)),
    ];
    stored = next;
    return next;
  };
  const handlers: Record<string, Handler> = {
    'GET /incidents': () =>
      page([
        SUBMITTED,
        incident({ id: '0193a000-0000-7000-8000-000000000202', number: 'INC-0002' }),
      ]),
    'GET /incidents/reporting-sites': () => jsonResponse(sites),
    [`GET /incidents/${INCIDENT_ID}/history`]: () => jsonResponse(HISTORY),
    [`GET /incidents/${INCIDENT_ID}/attachments`]: () =>
      jsonResponse({ items: [], canAdd: false, limit: 20 }),
    [`GET /incidents/${INCIDENT_ID}/applicable-classification`]: () =>
      jsonResponse([NEAR_MISS, MAJOR]),
    [`GET /incidents/reporting-sites/${SITE_A.id}/classification`]: () =>
      jsonResponse([NEAR_MISS, MAJOR]),
    [`GET /incidents/reporting-sites/${SITE_B.id}/classification`]: () => jsonResponse([MAJOR]),
    [`GET /incidents/${INCIDENT_ID}`]: () => jsonResponse(stored ?? SUBMITTED),
    // The fake server keeps a single, known id whatever the client proposes.
    'POST /incidents': ({ body }) => jsonResponse(merge(body as Record<string, unknown>), 201),
    [`PATCH /incidents/${INCIDENT_ID}`]: ({ body }) =>
      jsonResponse(merge(body as Record<string, unknown>)),
    [`POST /incidents/${INCIDENT_ID}/transitions`]: () => {
      stored = { ...SUBMITTED, version: (stored?.version ?? 1) + 1 };
      return jsonResponse(stored);
    },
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

const REPORTER = identityWith([PERMISSIONS.INCIDENT_READ, PERMISSIONS.INCIDENT_REPORT]);
const AUTOSAVE = { timeout: AUTOSAVE_DELAY_MS + 2000 };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('incident list', () => {
  it('lists the incidents, sends the filters and offers to report one', async () => {
    const calls = stubApi();
    const { user } = renderApp('/incidents', { status: 'authenticated', identity: REPORTER });

    const row = (await screen.findByRole('link', { name: 'INC-0001' })).closest(
      'tr',
    ) as HTMLElement;
    expect(row).toHaveTextContent('DÉMO Chute d’objet');
    expect(row).toHaveTextContent('DÉMO Presque-accident');
    expect(row).toHaveTextContent(inc.statuses.SUBMITTED);
    // Shown in the time zone of the site, offset included.
    expect(row).toHaveTextContent('08:30');
    const draftRow = screen.getByRole('link', { name: 'INC-0002' }).closest('tr') as HTMLElement;
    expect(draftRow).toHaveTextContent(inc.untitled);
    expect(draftRow).toHaveTextContent(inc.statuses.DRAFT);
    expect(screen.getByRole('link', { name: fr.nav.incidents })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: inc.report })).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(inc.filters.status), inc.statuses.DRAFT);
    await user.click(screen.getByLabelText(inc.filters.mine));
    await waitFor(() =>
      expect(
        calls.some(
          (entry) =>
            entry.call === 'GET /incidents' &&
            entry.search.includes('status=DRAFT') &&
            entry.search.includes('mine=true'),
        ),
      ).toBe(true),
    );
  });

  it('is offered to a reader of one site, without the report button', async () => {
    stubApi();
    renderApp('/incidents', {
      status: 'authenticated',
      identity: scopedIdentity([PERMISSIONS.INCIDENT_READ]),
    });
    expect(await screen.findByRole('link', { name: 'INC-0001' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: inc.report })).not.toBeInTheDocument();
  });

  it('is refused without the permission, and so is the declaration', async () => {
    stubApi();
    renderApp('/incidents', {
      status: 'authenticated',
      identity: identityWith([PERMISSIONS.DOCUMENT_READ]),
    });
    expect(await screen.findByText(fr.access.forbiddenBody)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: fr.nav.incidents })).not.toBeInTheDocument();
  });

  it('refuses the declaration form to a reader who may not report', async () => {
    stubApi();
    renderApp('/incidents/new', {
      status: 'authenticated',
      identity: identityWith([PERMISSIONS.INCIDENT_READ]),
    });
    expect(await screen.findByText(fr.access.forbiddenBody)).toBeInTheDocument();
  });
});

describe('incident declaration', () => {
  it('saves the draft by itself, then sends only what changed with the version', async () => {
    const calls = stubApi();
    const { user } = renderApp('/incidents/new', { status: 'authenticated', identity: REPORTER });

    // The only site is chosen for the user.
    const site = await screen.findByLabelText(inc.fields.site);
    await waitFor(() => expect(site).toHaveValue(SITE_A.id));
    await user.type(screen.getByLabelText(inc.fields.title), '  DÉMO Fuite  ');

    await waitFor(
      () => expect(calls.some((entry) => entry.call === 'POST /incidents')).toBe(true),
      AUTOSAVE,
    );
    const creations = calls.filter((entry) => entry.call === 'POST /incidents');
    expect(creations).toHaveLength(1);
    expect(creations[0]?.body).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      siteId: SITE_A.id,
      title: 'DÉMO Fuite',
    });
    expect(creations[0]?.idempotencyKey).toBeTruthy();
    expect(await screen.findByText(/INC-0001/)).toBeInTheDocument();

    await user.type(screen.getByLabelText(inc.fields.description), 'DÉMO Goutte à goutte');
    await waitFor(
      () =>
        expect(calls.some((entry) => entry.call === `PATCH /incidents/${INCIDENT_ID}`)).toBe(true),
      AUTOSAVE,
    );
    const update = calls.find((entry) => entry.call === `PATCH /incidents/${INCIDENT_ID}`);
    expect(update?.body).toEqual({ description: 'DÉMO Goutte à goutte', version: 1 });
    expect(update?.idempotencyKey).toBeTruthy();
    expect(update?.idempotencyKey).not.toBe(creations[0]?.idempotencyKey);
  }, 15_000);

  it('creates no draft while only the site is chosen', async () => {
    const calls = stubApi();
    renderApp('/incidents/new', { status: 'authenticated', identity: REPORTER });
    const site = await screen.findByLabelText(inc.fields.site);
    await waitFor(() => expect(site).toHaveValue(SITE_A.id));
    await new Promise((resolve) => setTimeout(resolve, AUTOSAVE_DELAY_MS + 300));
    expect(calls.some((entry) => entry.call === 'POST /incidents')).toBe(false);
  });

  it('shows the missing fields and does not submit an incomplete draft', async () => {
    const calls = stubApi();
    const { user } = renderApp('/incidents/new', { status: 'authenticated', identity: REPORTER });
    await waitFor(async () =>
      expect(await screen.findByLabelText(inc.fields.site)).toHaveValue(SITE_A.id),
    );
    await user.type(screen.getByLabelText(inc.fields.title), 'DÉMO Fuite');
    await user.click(screen.getByRole('button', { name: inc.submit }));

    expect(await screen.findByText(inc.incompleteNotice)).toBeInTheDocument();
    expect(screen.getByText(inc.fieldErrors.occurredAtLocal)).toBeInTheDocument();
    expect(screen.getByText(inc.fieldErrors.eventTypeId)).toBeInTheDocument();
    expect(screen.getByText(inc.fieldErrors.severityId)).toBeInTheDocument();
    expect(screen.getByText(inc.fieldErrors.description)).toBeInTheDocument();
    expect(screen.queryByText(inc.fieldErrors.title)).not.toBeInTheDocument();
    await waitFor(() => expect(calls.some((entry) => entry.call === 'POST /incidents')).toBe(true));
    expect(calls.some((entry) => entry.call.endsWith('/transitions'))).toBe(false);
  });

  it('refuses a date in the future of the site', async () => {
    stubApi();
    renderApp('/incidents/new', { status: 'authenticated', identity: REPORTER });
    const date = await screen.findByLabelText(inc.fields.occurredAt);
    await waitFor(() => expect(date).toBeEnabled());
    expect(screen.getByText(/Africa\/Brazzaville/)).toBeInTheDocument();
    fireEvent.change(date, { target: { value: '2999-01-01T08:00' } });
    expect(await screen.findByText(inc.fieldErrors.occurredAt_future)).toBeInTheDocument();
  });

  it('clears a type not offered on the newly chosen site', async () => {
    stubApi({}, [SITE_A, SITE_B]);
    const { user } = renderApp('/incidents/new', { status: 'authenticated', identity: REPORTER });
    const site = await screen.findByLabelText(inc.fields.site);
    await screen.findByRole('option', { name: /DÉMO Base/ });
    await user.selectOptions(site, SITE_A.id);
    const type = screen.getByLabelText(inc.fields.eventType);
    await user.selectOptions(
      type,
      await screen.findByRole('option', { name: 'DÉMO Presque-accident' }),
    );
    expect(type).toHaveValue(NEAR_MISS.id);
    await user.selectOptions(site, SITE_B.id);
    await waitFor(() => expect(type).toHaveValue(''));
  });

  it('submits a complete draft and shows it read-only', async () => {
    const calls = stubApi();
    const { user, router } = renderApp('/incidents/new', {
      status: 'authenticated',
      identity: REPORTER,
    });
    await waitFor(async () =>
      expect(await screen.findByLabelText(inc.fields.site)).toHaveValue(SITE_A.id),
    );
    fireEvent.change(screen.getByLabelText(inc.fields.occurredAt), {
      target: { value: '2026-12-01T08:30' },
    });
    await user.selectOptions(
      screen.getByLabelText(inc.fields.eventType),
      await screen.findByRole('option', { name: 'DÉMO Presque-accident' }),
    );
    await user.selectOptions(screen.getByLabelText(inc.fields.severity), 'DÉMO Majeure');
    await user.type(screen.getByLabelText(inc.fields.title), 'DÉMO Chute d’objet');
    await user.type(screen.getByLabelText(inc.fields.description), 'DÉMO Une clé est tombée.');
    await user.click(screen.getByRole('button', { name: inc.submit }));

    await waitFor(() => expect(router.state.location.pathname).toBe(`/incidents/${INCIDENT_ID}`));
    const creation = calls.find((entry) => entry.call === 'POST /incidents');
    expect(creation?.body).toMatchObject({
      siteId: SITE_A.id,
      occurredAtLocal: '2026-12-01T08:30',
      eventTypeId: NEAR_MISS.id,
      severityId: MAJOR.id,
    });
    const transition = calls.find((entry) => entry.call.endsWith('/transitions'));
    expect(transition?.body).toEqual({ action: 'submit', version: 1 });
    expect(transition?.idempotencyKey).toBeTruthy();
    expect(await screen.findByText(inc.submittedNotice)).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('explains a refusal of the server by its reason', async () => {
    stubApi({ 'POST /incidents': () => apiError(409, 'CONFLICT', 'site_archived') });
    const { user } = renderApp('/incidents/new', { status: 'authenticated', identity: REPORTER });
    await waitFor(async () =>
      expect(await screen.findByLabelText(inc.fields.site)).toHaveValue(SITE_A.id),
    );
    await user.type(screen.getByLabelText(inc.fields.title), 'DÉMO Fuite');
    expect(
      await screen.findByText(inc.errors.site_archived, undefined, AUTOSAVE),
    ).toBeInTheDocument();
  });
});

describe('incident page', () => {
  it('shows a submitted incident read-only, in the time zone of its site', async () => {
    stubApi();
    renderApp(`/incidents/${INCIDENT_ID}`, { status: 'authenticated', identity: REPORTER });
    expect(await screen.findByText(inc.submittedNotice)).toBeInTheDocument();
    expect(screen.getByText('DÉMO Une clé est tombée du deuxième niveau.')).toBeInTheDocument();
    expect(screen.getByText('DÉMO Majeure')).toBeInTheDocument();
    expect(screen.getByText(inc.reportedBy).closest('div') as HTMLElement).toHaveTextContent(
      'demo.user@example.test',
    );
    expect(screen.getByText(/08:30/)).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: inc.submit })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: fr.pdf.label })).toBeInTheDocument();
  });

  it('opens a draft of its author as the declaration form', async () => {
    stubApi({
      [`GET /incidents/${INCIDENT_ID}`]: () =>
        jsonResponse(incident({ title: 'DÉMO Brouillon', version: 4 })),
    });
    renderApp(`/incidents/${INCIDENT_ID}`, { status: 'authenticated', identity: REPORTER });
    expect(await screen.findByLabelText(inc.fields.title)).toHaveValue('DÉMO Brouillon');
    expect(screen.getByRole('button', { name: inc.submit })).toBeInTheDocument();
    // A draft is no record yet: nothing to print.
    expect(screen.queryByRole('button', { name: fr.pdf.label })).not.toBeInTheDocument();
  });
});

describe('incident review', () => {
  const REVIEWER = identityWith([
    PERMISSIONS.INCIDENT_READ,
    PERMISSIONS.INCIDENT_QUALIFY,
    PERMISSIONS.INCIDENT_CLOSE,
  ]);
  const UNDER_REVIEW = { ...SUBMITTED, status: 'UNDER_REVIEW' as const, version: 4 };
  const transitions = `POST /incidents/${INCIDENT_ID}/transitions`;
  const detail = `GET /incidents/${INCIDENT_ID}`;

  it('takes up a submitted incident after a confirmation, with an idempotency key', async () => {
    const calls = stubApi({
      [detail]: () => jsonResponse({ ...SUBMITTED, availableActions: ['review', 'reject'] }),
      [transitions]: () => jsonResponse({ ...UNDER_REVIEW, availableActions: ['reject'] }),
    });
    const { user } = renderApp(`/incidents/${INCIDENT_ID}`, {
      status: 'authenticated',
      identity: REVIEWER,
    });
    await user.click(await screen.findByRole('button', { name: inc.actions.review.label }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByLabelText(inc.review.reason)).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: inc.actions.review.confirm }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const sent = calls.find((entry) => entry.call === transitions);
    expect(sent?.body).toEqual({ action: 'review', version: 3 });
    expect(sent?.idempotencyKey).toBeTruthy();
    expect(await screen.findAllByText(inc.statuses.UNDER_REVIEW)).not.toHaveLength(0);
    expect(screen.queryByRole('button', { name: inc.actions.review.label })).toBeNull();
  });

  it('asks for a reason before rejecting, and sends it trimmed', async () => {
    const calls = stubApi({
      [detail]: () => jsonResponse({ ...SUBMITTED, availableActions: ['review', 'reject'] }),
      [transitions]: () =>
        jsonResponse({ ...SUBMITTED, status: 'REJECTED', version: 4, availableActions: [] }),
    });
    const { user } = renderApp(`/incidents/${INCIDENT_ID}`, {
      status: 'authenticated',
      identity: REVIEWER,
    });
    await user.click(await screen.findByRole('button', { name: inc.actions.reject.label }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: inc.actions.reject.confirm }));
    expect(await within(dialog).findByText(inc.review.reasonMissing)).toBeInTheDocument();
    expect(calls.some((entry) => entry.call === transitions)).toBe(false);
    await user.type(within(dialog).getByLabelText(inc.review.reason), '  DÉMO Doublon  ');
    await user.click(within(dialog).getByRole('button', { name: inc.actions.reject.confirm }));
    await waitFor(() =>
      expect(calls.find((entry) => entry.call === transitions)?.body).toEqual({
        action: 'reject',
        version: 3,
        reason: 'DÉMO Doublon',
      }),
    );
  });

  it('explains a closure refused by the separation of duties', async () => {
    stubApi({
      [detail]: () =>
        jsonResponse({
          ...SUBMITTED,
          status: 'PENDING_CLOSURE',
          availableActions: ['send_back', 'close'],
        }),
      [transitions]: () => apiError(403, 'FORBIDDEN', 'separation_of_duties'),
    });
    const { user } = renderApp(`/incidents/${INCIDENT_ID}`, {
      status: 'authenticated',
      identity: REVIEWER,
    });
    await user.click(await screen.findByRole('button', { name: inc.actions.close.label }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: inc.actions.close.confirm }));
    expect(await within(dialog).findByText(inc.errors.separation_of_duties)).toBeInTheDocument();
  });

  it('qualifies among the values of the site, with the version', async () => {
    const qualification = `PUT /incidents/${INCIDENT_ID}/qualification`;
    const calls = stubApi({
      [detail]: () => jsonResponse({ ...UNDER_REVIEW, canQualify: true }),
      [qualification]: () =>
        jsonResponse({
          ...UNDER_REVIEW,
          version: 5,
          canQualify: true,
          qualification: {
            eventType: { id: NEAR_MISS.id, code: NEAR_MISS.code, labels: NEAR_MISS.labels },
            actualSeverity: { id: MAJOR.id, code: MAJOR.code, labels: MAJOR.labels },
            potentialSeverity: { id: MAJOR.id, code: MAJOR.code, labels: MAJOR.labels },
            qualifiedBy: { id: 'x', email: 'demo.reviewer@example.test' },
            qualifiedAt: '2026-12-02T10:00:00.000Z',
          },
        }),
    });
    const { user } = renderApp(`/incidents/${INCIDENT_ID}`, {
      status: 'authenticated',
      identity: REVIEWER,
    });
    expect(await screen.findByText(inc.review.notQualified)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: inc.review.qualify }));
    const potential = await screen.findByLabelText(inc.review.fields.potentialSeverity);
    // The declared type and severity are proposed first.
    expect(screen.getByLabelText(inc.review.fields.eventType)).toHaveValue(NEAR_MISS.id);
    await user.click(screen.getByRole('button', { name: inc.review.saveQualification }));
    expect(await screen.findByText(inc.review.fieldMissing)).toBeInTheDocument();
    await user.selectOptions(potential, 'DÉMO Majeure');
    await user.click(screen.getByRole('button', { name: inc.review.saveQualification }));
    await waitFor(() =>
      expect(calls.find((entry) => entry.call === qualification)?.body).toEqual({
        version: 4,
        eventTypeId: NEAR_MISS.id,
        actualSeverityId: MAJOR.id,
        potentialSeverityId: MAJOR.id,
      }),
    );
    expect(
      await screen.findByText(/^Qualifié par demo\.reviewer@example\.test/),
    ).toBeInTheDocument();
  });

  it('shows the history from the audit log, with reasons, and no action to a reader', async () => {
    stubApi();
    renderApp(`/incidents/${INCIDENT_ID}`, {
      status: 'authenticated',
      identity: identityWith([PERMISSIONS.INCIDENT_READ]),
    });
    const history = await screen.findByRole('region', { name: inc.review.historyTitle });
    expect(await within(history).findAllByText(inc.history.rejected)).not.toHaveLength(0);
    const entries = within(history).getAllByRole('listitem');
    expect(entries.map((entry) => entry.querySelector('p')?.textContent)).toEqual([
      inc.history.created,
      inc.history.submitted,
      inc.history.rejected,
    ]);
    expect(entries[2]).toHaveTextContent('DÉMO Doublon');
    expect(entries[2]).toHaveTextContent('demo.reviewer@example.test');
    expect(screen.queryByText(inc.review.actionsTitle)).not.toBeInTheDocument();
    expect(screen.queryByText(inc.review.qualificationTitle)).not.toBeInTheDocument();
  });
});
