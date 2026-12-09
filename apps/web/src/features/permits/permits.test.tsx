import {
  type IsolationPointView,
  type PermitSummary,
  type PermitTypeDefinition,
  type PermitView,
  PERMISSIONS,
} from '@qhse/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { identityWith, jsonResponse, renderApp, scopedIdentity } from '../../test/render-app';

const fr = translations.fr;
const PERMIT = '0193a000-0000-7000-8000-000000000901';
const TYPE = '0193a000-0000-7000-8000-000000000701';
const VERSION = '0193a000-0000-7000-8000-000000000703';
const SITE = '0193a000-0000-7000-8000-0000000000e1';
const STEP_1 = '0193a000-0000-7000-8000-000000000711';
const STEP_2 = '0193a000-0000-7000-8000-000000000712';
const HOT_WORK = '0193a000-0000-7000-8000-000000000721';
const CHECKLIST = '0193a000-0000-7000-8000-000000000731';
const RESPONSIBLE = '0193a000-0000-7000-8000-000000000741';
const WORKER = '0193a000-0000-7000-8000-000000000742';
const ANALYSIS = '0193a000-0000-7000-8000-000000000751';
const INSPECTION = '0193a000-0000-7000-8000-000000000761';

const DJENO = {
  id: SITE,
  name: 'Terminal Djeno',
  companyName: 'DÉMO Société',
  timeZone: 'Africa/Brazzaville',
};

const DEFINITION: PermitTypeDefinition = {
  maxDurationHours: 12,
  extensions: { maxCount: 1, maxHours: 4 },
  approvals: {
    steps: [
      { id: STEP_1, permission: 'permit:approve', count: 1 },
      { id: STEP_2, permission: 'permit:manage', count: 1 },
    ],
    separationOfDuties: true,
  },
  qualificationTypeIds: [HOT_WORK],
  taskAnalysisRequired: true,
  checklistTemplateId: CHECKLIST,
  lockoutRequired: false,
  contractorsClearedRequired: false,
};

const TYPE_REF = {
  id: TYPE,
  code: 'HOT_WORK',
  title: { fr: 'DÉMO Travail à chaud', en: 'DEMO Hot work' },
  versionId: VERSION,
  versionNumber: 1,
};

const PERSON = (id: string, number: string, name: string) => ({ id, number, name });

function permit(overrides: Partial<PermitView> = {}): PermitView {
  return {
    id: PERMIT,
    number: 'PTW-0007',
    site: DJENO,
    type: TYPE_REF,
    location: '',
    status: 'DRAFT',
    startsAt: null,
    endsAt: null,
    updatedAt: '2026-12-08T08:00:00.000Z',
    description: '',
    startsAtLocal: null,
    endsAtLocal: null,
    responsible: null,
    workers: [],
    taskAnalysis: null,
    inspection: null,
    definition: DEFINITION,
    requiredQualifications: [
      { id: HOT_WORK, code: 'HOT_WORK', labels: { fr: 'DÉMO Travail à chaud', en: 'DEMO Hot' } },
    ],
    steps: [
      { id: STEP_1, number: 1, permission: 'permit:approve', count: 1, given: 0 },
      { id: STEP_2, number: 2, permission: 'permit:manage', count: 1, given: 0 },
    ],
    approvals: [],
    blockers: [{ kind: 'location' }, { kind: 'no_worker' }],
    activation: null,
    isolationPoints: [],
    canAddIsolationPoint: false,
    zone: null,
    overlaps: [],
    canDecideSimops: false,
    extensionCount: 0,
    createdAt: '2026-12-08T08:00:00.000Z',
    createdBy: { id: '0193a000-0000-7000-8000-000000000771', email: 'demo.user@example.test' },
    submittedAt: null,
    approvedAt: null,
    activatedAt: null,
    completedAt: null,
    closedAt: null,
    version: 1,
    availableActions: [],
    canEdit: true,
    ...overrides,
  };
}

const APPROVED = permit({
  status: 'APPROVED',
  location: 'DÉMO Ligne 2',
  description: 'DÉMO Soudure',
  startsAt: '2026-12-08T07:00:00.000Z',
  endsAt: '2026-12-08T15:00:00.000Z',
  startsAtLocal: '2026-12-08T08:00',
  endsAtLocal: '2026-12-08T16:00',
  responsible: PERSON(RESPONSIBLE, 'PER-0001', 'DÉMO Chef'),
  workers: [
    {
      ...PERSON(WORKER, 'PER-0002', 'DÉMO Soudeur'),
      check: { personId: WORKER, fit: true, missingTypeIds: [HOT_WORK] },
    },
  ],
  taskAnalysis: { id: ANALYSIS, number: 'JSA-0001', title: 'DÉMO Soudure', status: 'VALIDATED' },
  steps: [
    { id: STEP_1, number: 1, permission: 'permit:approve', count: 1, given: 1 },
    { id: STEP_2, number: 2, permission: 'permit:manage', count: 1, given: 1 },
  ],
  approvals: [
    {
      id: '0193a000-0000-7000-8000-000000000781',
      stepId: STEP_1,
      stepNumber: 1,
      approver: { id: '0193a000-0000-7000-8000-000000000772', email: 'demo.approver@example.test' },
      approvedAt: '2026-12-08T07:30:00.000Z',
    },
  ],
  blockers: [],
  activation: {
    conditions: [
      { condition: 'not_started', met: true },
      { condition: 'workers_eligible', met: false },
      { condition: 'task_analysis_validated', met: true },
      { condition: 'checklist_completed', met: true },
    ],
    inspections: [{ id: INSPECTION, number: 'INS-0003', completedAt: '2026-12-08T07:45:00.000Z' }],
  },
  submittedAt: '2026-12-08T07:10:00.000Z',
  approvedAt: '2026-12-08T07:40:00.000Z',
  version: 4,
  availableActions: ['activate'],
  canEdit: false,
});

const SUMMARY: PermitSummary = {
  id: PERMIT,
  number: 'PTW-0007',
  site: DJENO,
  type: TYPE_REF,
  location: 'DÉMO Ligne 2',
  status: 'ACTIVE',
  startsAt: '2026-12-08T07:00:00.000Z',
  endsAt: '2026-12-08T15:00:00.000Z',
  updatedAt: '2026-12-08T08:00:00.000Z',
};

const OPTIONS = {
  types: [{ id: TYPE, code: 'HOT_WORK', title: TYPE_REF.title, versionNumber: 1 }],
  people: [
    PERSON(RESPONSIBLE, 'PER-0001', 'DÉMO Chef'),
    PERSON(WORKER, 'PER-0002', 'DÉMO Soudeur'),
  ],
  taskAnalyses: [{ id: ANALYSIS, number: 'JSA-0001', title: 'DÉMO Soudure', status: 'SUBMITTED' }],
  zones: [] as { id: string; code: string; name: string }[],
};

const apiError = (status: number, code: string, reason?: string) =>
  jsonResponse(
    { code, message: 'developer message', ...(reason ? { details: { reason } } : {}) },
    status,
  );

interface Call {
  call: string;
  query: string;
  body?: unknown;
  idempotencyKey?: string | null;
}

type Handler = (call: Call) => Response;

function stubApi(overrides: Record<string, Handler> = {}) {
  const calls: Call[] = [];
  const handlers: Record<string, Handler> = {
    'GET /permits': () => jsonResponse({ items: [SUMMARY], page: 1, pageSize: 25, total: 1 }),
    'GET /permits/sites': () => jsonResponse([DJENO]),
    'GET /permits/options': () => jsonResponse(OPTIONS),
    [`GET /permits/${PERMIT}`]: () => jsonResponse(permit()),
    [`GET /permits/${PERMIT}/history`]: () =>
      jsonResponse([
        {
          id: '0193a000-0000-7000-8000-000000000801',
          occurredAt: '2026-12-08T07:30:00.000Z',
          action: 'permit.approval_recorded',
          actorEmail: 'demo.approver@example.test',
          fromStatus: 'SUBMITTED',
          toStatus: 'SUBMITTED',
          reason: null,
          stepNumber: 1,
          equipment: null,
          otherNumber: null,
        },
      ]),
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

const MANAGER = identityWith([PERMISSIONS.PERMIT_READ, PERMISSIONS.PERMIT_MANAGE]);
const LOCKER = identityWith([PERMISSIONS.PERMIT_READ, PERMISSIONS.PERMIT_LOCKOUT]);
const POINT_ID = '0193a000-0000-7000-8000-000000000991';
const APPLIER = { id: '0193a000-0000-7000-8000-000000000773', email: 'demo.locker@example.test' };

/** An approved permit of a type requiring a lockout. */
const LOCKOUT_PERMIT = permit({
  ...APPROVED,
  definition: { ...DEFINITION, lockoutRequired: true },
  activation: {
    conditions: [
      { condition: 'not_started', met: true },
      { condition: 'lockout_verified', met: false },
    ],
    inspections: [],
  },
  availableActions: [],
});

const POINT = (overrides: Partial<IsolationPointView> = {}): IsolationPointView => ({
  id: POINT_ID,
  position: 1,
  equipment: 'DÉMO Disjoncteur Q12',
  energy: 'ELECTRICAL',
  method: 'DÉMO Cadenas sur la poignée',
  lockNumber: 'C-07',
  status: 'PLANNED',
  appliedAt: null,
  appliedBy: null,
  verifiedAt: null,
  verifiedBy: null,
  removedAt: null,
  removedBy: null,
  cancelledAt: null,
  version: 1,
  availableActions: [],
  canEdit: false,
  ...overrides,
});
const READER = scopedIdentity([PERMISSIONS.PERMIT_READ]);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('permit list', () => {
  it('shows each permit with its type, place and status, and searches', async () => {
    const calls = stubApi();
    const { user } = renderApp('/permits', { status: 'authenticated', identity: MANAGER });

    const row = (await screen.findByRole('link', { name: 'PTW-0007' })).closest(
      'tr',
    ) as HTMLElement;
    expect(row).toHaveTextContent('DÉMO Travail à chaud');
    expect(row).toHaveTextContent('DÉMO Ligne 2');
    expect(row).toHaveTextContent(fr.permits.statuses.ACTIVE);
    expect(row).toHaveTextContent('08/12/2026 08:00 UTC+1 → 08/12/2026 16:00 UTC+1');
    expect(screen.getByRole('link', { name: fr.nav.permits })).toBeInTheDocument();

    await user.type(screen.getByLabelText(fr.permits.list.search), 'ligne');
    await user.click(screen.getByRole('button', { name: fr.permits.list.searchSubmit }));
    await waitFor(() =>
      expect(calls.some((call) => call.query.includes('search=ligne'))).toBe(true),
    );
  });

  it('creates a draft on a site under a type of that site, then opens it', async () => {
    const calls = stubApi({ 'POST /permits': () => jsonResponse(permit(), 201) });
    const { user, router } = renderApp('/permits', { status: 'authenticated', identity: MANAGER });

    await user.click(await screen.findByRole('button', { name: fr.permits.create.open }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: fr.permits.create.confirm });
    await user.click(confirm);
    expect(within(dialog).getAllByText(fr.permits.fields.required)).toHaveLength(2);
    expect(calls.some((call) => call.call === 'POST /permits')).toBe(false);

    await user.selectOptions(within(dialog).getByLabelText(fr.permits.fields.site), SITE);
    await waitFor(() =>
      expect(calls.find((call) => call.call === 'GET /permits/options')?.query).toBe(
        `?siteId=${SITE}`,
      ),
    );
    await user.selectOptions(
      await within(dialog).findByLabelText(fr.permits.fields.type),
      await within(dialog).findByRole('option', { name: 'HOT_WORK — DÉMO Travail à chaud' }),
    );
    await user.click(confirm);

    await waitFor(() => expect(router.state.location.pathname).toBe(`/permits/${PERMIT}`));
    const post = calls.find((call) => call.call === 'POST /permits');
    expect(post?.idempotencyKey).toBeTruthy();
    expect(post?.body).toMatchObject({ siteId: SITE, permitTypeId: TYPE });
  });

  it('offers no creation to a reader', async () => {
    const calls = stubApi();
    renderApp('/permits', { status: 'authenticated', identity: READER });

    await screen.findByRole('link', { name: 'PTW-0007' });
    expect(screen.queryByRole('button', { name: fr.permits.create.open })).toBeNull();
    expect(calls.some((call) => call.call === 'GET /permits/sites')).toBe(false);
  });
});

describe('permit page', () => {
  it('writes a draft in site time, lists what it lacks, then submits it once saved', async () => {
    const saved = permit({
      location: 'DÉMO Ligne 2',
      startsAtLocal: '2026-12-09T08:00',
      endsAtLocal: '2026-12-09T16:00',
      workers: [{ ...PERSON(WORKER, 'PER-0002', 'DÉMO Soudeur'), check: null }],
      blockers: [],
      version: 2,
      availableActions: ['submit'],
    });
    const calls = stubApi({
      [`PATCH /permits/${PERMIT}`]: () => jsonResponse(saved),
      [`POST /permits/${PERMIT}/transitions`]: () =>
        jsonResponse({ ...saved, status: 'SUBMITTED', canEdit: false, availableActions: [] }),
    });
    const { user } = renderApp(`/permits/${PERMIT}`, {
      status: 'authenticated',
      identity: MANAGER,
    });

    expect(await screen.findByText(fr.permits.blockers.location)).toBeInTheDocument();
    expect(screen.getByText(fr.permits.blockers.no_worker)).toBeInTheDocument();
    expect(screen.getByText(fr.permits.requirements.taskAnalysis)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: fr.permits.actions.submit.label })).toBeNull();

    await user.type(screen.getByLabelText(fr.permits.fields.location), 'DÉMO Ligne 2');
    const start = screen.getByLabelText(fr.permits.fields.startsAt);
    await user.clear(start);
    await user.type(start, '2026-12-09T08:00');
    const end = screen.getByLabelText(fr.permits.fields.endsAt);
    await user.clear(end);
    await user.type(end, '2026-12-09T16:00');
    await user.click(await screen.findByRole('checkbox', { name: 'DÉMO Soudeur (PER-0002)' }));
    await user.click(screen.getByRole('button', { name: fr.permits.editor.save }));

    await waitFor(() =>
      expect(calls.find((call) => call.call === `PATCH /permits/${PERMIT}`)?.body).toMatchObject({
        version: 1,
        location: 'DÉMO Ligne 2',
        startsAtLocal: '2026-12-09T08:00',
        endsAtLocal: '2026-12-09T16:00',
        workerIds: [WORKER],
        responsiblePersonId: null,
        taskAnalysisId: null,
      }),
    );
    await user.click(await screen.findByRole('button', { name: fr.permits.actions.submit.label }));
    const dialog = await screen.findByRole('dialog');
    await user.click(
      within(dialog).getByRole('button', { name: fr.permits.actions.submit.confirm }),
    );
    expect(await screen.findByText(fr.permits.statuses.SUBMITTED)).toBeInTheDocument();
    expect(calls.find((call) => call.call.endsWith('/transitions'))?.body).toEqual({
      action: 'submit',
      version: 2,
    });
  });

  it('shows approvals and activation conditions; activation names the inspection and explains a refusal', async () => {
    const calls = stubApi({
      [`GET /permits/${PERMIT}`]: () => jsonResponse(APPROVED),
      [`POST /permits/${PERMIT}/transitions`]: () =>
        apiError(409, 'CONFLICT', 'workers_not_eligible'),
    });
    const { user } = renderApp(`/permits/${PERMIT}`, {
      status: 'authenticated',
      identity: MANAGER,
    });

    expect(await screen.findByText(fr.permits.conditions.workers_eligible)).toBeInTheDocument();
    expect(screen.getAllByText(fr.permits.conditions.unmet)).toHaveLength(1);
    expect(screen.getByText(/Étape 1 —/)).toBeInTheDocument();
    expect(screen.getByText(/demo.approver@example.test, le/)).toBeInTheDocument();
    expect(screen.getByText(fr.permits.workers.notEligible)).toBeInTheDocument();
    expect(screen.getByText('Habilitation manquante : DÉMO Travail à chaud')).toBeInTheDocument();
    expect(await screen.findByText('Approbation de l’étape 1')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: fr.permits.actions.activate.label }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', {
      name: fr.permits.actions.activate.confirm,
    });
    await user.click(confirm);
    expect(within(dialog).getByText(fr.permits.fields.required)).toBeInTheDocument();
    await user.selectOptions(
      within(dialog).getByLabelText(fr.permits.actions.inspection),
      INSPECTION,
    );
    await user.click(confirm);

    expect(
      await within(dialog).findByText(fr.permits.errors.workers_not_eligible),
    ).toBeInTheDocument();
    expect(calls.find((call) => call.call.endsWith('/transitions'))?.body).toEqual({
      action: 'activate',
      version: 4,
      inspectionId: INSPECTION,
    });
  });

  it('extends an active permit with a new end and a reason', async () => {
    const active = permit({
      ...APPROVED,
      status: 'ACTIVE',
      activation: null,
      workers: APPROVED.workers.map((worker) => ({ ...worker, check: null })),
      availableActions: ['suspend', 'extend', 'complete'],
    });
    const calls = stubApi({
      [`GET /permits/${PERMIT}`]: () => jsonResponse(active),
      [`POST /permits/${PERMIT}/transitions`]: () =>
        jsonResponse({ ...active, extensionCount: 1, availableActions: ['suspend', 'complete'] }),
    });
    const { user } = renderApp(`/permits/${PERMIT}`, {
      status: 'authenticated',
      identity: MANAGER,
    });

    await user.click(await screen.findByRole('button', { name: fr.permits.actions.extend.label }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: fr.permits.actions.extend.confirm });
    await user.click(confirm);
    expect(within(dialog).getByText(fr.permits.actions.reasonMissing)).toBeInTheDocument();
    const end = within(dialog).getByLabelText(fr.permits.actions.newEnd);
    expect(end).toHaveValue('2026-12-08T16:00');
    await user.clear(end);
    await user.type(end, '2026-12-08T19:00');
    await user.type(within(dialog).getByLabelText(fr.permits.actions.reason), 'DÉMO retard');
    await user.click(confirm);

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls.find((call) => call.call.endsWith('/transitions'))?.body).toEqual({
      action: 'extend',
      version: 4,
      endsAtLocal: '2026-12-08T19:00',
      reason: 'DÉMO retard',
    });
    expect(screen.queryByRole('button', { name: fr.permits.actions.extend.label })).toBeNull();
  });

  it('shows a reader the permit without any action', async () => {
    stubApi({
      [`GET /permits/${PERMIT}`]: () => jsonResponse({ ...APPROVED, availableActions: [] }),
    });
    renderApp(`/permits/${PERMIT}`, { status: 'authenticated', identity: READER });

    expect(await screen.findByText('DÉMO Soudure', { selector: 'dd' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: fr.permits.actions.title })).toBeNull();
    expect(screen.getByRole('button', { name: fr.pdf.label })).toBeInTheDocument();
  });
});

describe('permit lockout', () => {
  it('lists an isolation point with its energy and means, the fields being required', async () => {
    const withPoint = { ...LOCKOUT_PERMIT, isolationPoints: [POINT({ canEdit: true })] };
    const calls = stubApi({
      [`GET /permits/${PERMIT}`]: () =>
        jsonResponse({ ...LOCKOUT_PERMIT, canAddIsolationPoint: true }),
      [`POST /permits/${PERMIT}/isolation-points`]: () => jsonResponse(withPoint, 201),
    });
    const { user } = renderApp(`/permits/${PERMIT}`, {
      status: 'authenticated',
      identity: MANAGER,
    });

    expect(await screen.findByText(fr.permits.lockout.required)).toBeInTheDocument();
    expect(screen.getByText(fr.permits.lockout.empty)).toBeInTheDocument();
    expect(screen.getByText(fr.permits.conditions.lockout_verified)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: fr.permits.lockout.add }));
    const dialog = await screen.findByRole('dialog');
    const save = within(dialog).getByRole('button', { name: fr.permits.lockout.form.save });
    await user.click(save);
    expect(within(dialog).getAllByText(fr.permits.fields.required)).toHaveLength(3);
    expect(calls.some((call) => call.call.startsWith('POST'))).toBe(false);

    await user.type(
      within(dialog).getByLabelText(fr.permits.lockout.fields.equipment),
      'DÉMO Disjoncteur Q12',
    );
    await user.selectOptions(
      within(dialog).getByLabelText(fr.permits.lockout.fields.energy),
      'ELECTRICAL',
    );
    await user.type(
      within(dialog).getByLabelText(fr.permits.lockout.fields.method),
      'DÉMO Cadenas sur la poignée',
    );
    await user.click(save);

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const post = calls.find((call) => call.call.endsWith('/isolation-points'));
    expect(post?.body).toMatchObject({
      equipment: 'DÉMO Disjoncteur Q12',
      energy: 'ELECTRICAL',
      method: 'DÉMO Cadenas sur la poignée',
      lockNumber: null,
    });
    expect((post?.body as { id?: string }).id).toMatch(/^[0-9a-f-]{36}$/);
    expect(post?.idempotencyKey).toBeTruthy();
    expect(screen.getByText('Point 1')).toBeInTheDocument();
    expect(screen.getByText(fr.permits.lockout.statuses.PLANNED)).toBeInTheDocument();
    expect(
      screen.getByText(
        'DÉMO Disjoncteur Q12 · Électrique · DÉMO Cadenas sur la poignée · Cadenas C-07',
      ),
    ).toBeInTheDocument();
  });

  it('verifies an applied point, explaining the refusal of verifying one’s own point', async () => {
    const applied = POINT({
      status: 'APPLIED',
      appliedAt: '2026-12-08T07:50:00.000Z',
      appliedBy: APPLIER,
      version: 2,
      availableActions: ['verify', 'remove'],
    });
    let attempts = 0;
    const calls = stubApi({
      [`GET /permits/${PERMIT}`]: () =>
        jsonResponse({ ...LOCKOUT_PERMIT, isolationPoints: [applied] }),
      [`POST /permits/${PERMIT}/isolation-points/${POINT_ID}/transitions`]: () => {
        attempts += 1;
        if (attempts === 1) return apiError(403, 'FORBIDDEN', 'separation_of_duties');
        return jsonResponse({
          ...LOCKOUT_PERMIT,
          isolationPoints: [
            POINT({
              ...applied,
              status: 'VERIFIED',
              verifiedAt: '2026-12-08T07:55:00.000Z',
              verifiedBy: {
                id: '0193a000-0000-7000-8000-000000000774',
                email: 'demo.verifier@example.test',
              },
              version: 3,
              availableActions: [],
            }),
          ],
        });
      },
    });
    const { user } = renderApp(`/permits/${PERMIT}`, {
      status: 'authenticated',
      identity: LOCKER,
    });

    expect(await screen.findByText(/Posé par demo.locker@example.test le/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: fr.permits.lockout.actions.verify.label }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', {
      name: fr.permits.lockout.actions.verify.confirm,
    });
    await user.click(confirm);
    expect(
      await within(dialog).findByText(fr.permits.errors.separation_of_duties),
    ).toBeInTheDocument();
    await user.click(confirm);

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls.filter((call) => call.call.endsWith('/transitions'))[0]?.body).toEqual({
      action: 'verify',
      version: 2,
    });
    expect(screen.getByText(fr.permits.lockout.statuses.VERIFIED)).toBeInTheDocument();
    expect(screen.getByText(/Vérifié par demo.verifier@example.test le/)).toBeInTheDocument();
  });

  it('cancels a planned point only with a reason', async () => {
    const planned = POINT({ availableActions: ['cancel'], canEdit: true });
    const calls = stubApi({
      [`GET /permits/${PERMIT}`]: () =>
        jsonResponse({ ...LOCKOUT_PERMIT, isolationPoints: [planned] }),
      [`POST /permits/${PERMIT}/isolation-points/${POINT_ID}/transitions`]: () =>
        jsonResponse({
          ...LOCKOUT_PERMIT,
          isolationPoints: [POINT({ status: 'CANCELLED', version: 2 })],
        }),
    });
    const { user } = renderApp(`/permits/${PERMIT}`, {
      status: 'authenticated',
      identity: MANAGER,
    });

    await user.click(
      await screen.findByRole('button', { name: fr.permits.lockout.actions.cancel.label }),
    );
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', {
      name: fr.permits.lockout.actions.cancel.confirm,
    });
    await user.click(confirm);
    expect(within(dialog).getByText(fr.permits.actions.reasonMissing)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(fr.permits.actions.reason), 'DÉMO inutile');
    await user.click(confirm);

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls.find((call) => call.call.endsWith('/transitions'))?.body).toEqual({
      action: 'cancel',
      version: 1,
      reason: 'DÉMO inutile',
    });
    expect(screen.getByText(fr.permits.lockout.statuses.CANCELLED)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: fr.permits.lockout.edit })).toBeNull();
  });
});

const ZONE = { id: '0193a000-0000-7000-8000-000000000a01', code: 'UNIT_A', name: 'DÉMO Unité A' };
const OTHER = '0193a000-0000-7000-8000-000000000902';
const DECIDER = identityWith([PERMISSIONS.PERMIT_READ, PERMISSIONS.PERMIT_SIMOPS]);
const OVERLAP = {
  permit: {
    id: OTHER,
    number: 'PTW-0008',
    status: 'APPROVED' as const,
    location: 'DÉMO Pomperie',
    startsAt: '2026-12-08T09:00:00.000Z',
    endsAt: '2026-12-08T17:00:00.000Z',
  },
  decision: null,
};
/** An approved permit of zone UNIT_A that overlaps PTW-0008. */
const SIMOPS_PERMIT = permit({
  ...APPROVED,
  zone: ZONE,
  overlaps: [OVERLAP],
  activation: {
    conditions: [
      { condition: 'not_started', met: true },
      { condition: 'simops_accepted', met: false },
    ],
    inspections: [],
  },
  availableActions: [],
});

describe('permit coactivity', () => {
  it('places a draft in a zone of its site, which the site requires before submission', async () => {
    const calls = stubApi({
      'GET /permits/options': () => jsonResponse({ ...OPTIONS, zones: [ZONE] }),
      [`GET /permits/${PERMIT}`]: () => jsonResponse(permit({ blockers: [{ kind: 'zone' }] })),
      [`PATCH /permits/${PERMIT}`]: () =>
        jsonResponse(permit({ zone: ZONE, blockers: [], version: 2 })),
    });
    const { user } = renderApp(`/permits/${PERMIT}`, {
      status: 'authenticated',
      identity: MANAGER,
    });

    expect(await screen.findByText(fr.permits.blockers.zone)).toBeInTheDocument();
    const select = await screen.findByLabelText(fr.permits.fields.zone);
    await waitFor(() => expect(within(select).getByText('UNIT_A — DÉMO Unité A')).toBeTruthy());
    await user.selectOptions(select, ZONE.id);
    await user.click(screen.getByRole('button', { name: fr.permits.editor.save }));
    await waitFor(() =>
      expect(calls.find((call) => call.call === `PATCH /permits/${PERMIT}`)?.body).toMatchObject({
        version: 1,
        zoneId: ZONE.id,
      }),
    );
    expect(await screen.findByText(fr.permits.simops.empty)).toBeInTheDocument();
  });

  it('lists an overlap without decision; a decider accepts it only with a reason', async () => {
    const decided = {
      ...OVERLAP,
      decision: {
        decision: 'ACCEPTED' as const,
        reason: 'DÉMO Balisage séparé',
        decidedBy: { id: '0193a000-0000-7000-8000-000000000775', email: 'demo.hse@example.test' },
        decidedAt: '2026-12-08T08:30:00.000Z',
      },
    };
    let decisions = 0;
    const calls = stubApi({
      [`GET /permits/${PERMIT}`]: () => jsonResponse({ ...SIMOPS_PERMIT, canDecideSimops: true }),
      [`GET /permits/${OTHER}`]: () => jsonResponse(permit({ id: OTHER, number: 'PTW-0008' })),
      [`GET /permits/${OTHER}/history`]: () => jsonResponse([]),
      [`POST /permits/${PERMIT}/simops-decisions`]: () => {
        decisions += 1;
        if (decisions === 1) return apiError(409, 'CONFLICT', 'not_overlapping');
        return jsonResponse({
          ...SIMOPS_PERMIT,
          overlaps: [decided],
          canDecideSimops: true,
          activation: {
            conditions: [
              { condition: 'not_started', met: true },
              { condition: 'simops_accepted', met: true },
            ],
            inspections: [],
          },
        });
      },
    });
    const { user } = renderApp(`/permits/${PERMIT}`, {
      status: 'authenticated',
      identity: DECIDER,
    });

    expect(await screen.findByText(fr.permits.simops.undecided)).toBeInTheDocument();
    expect(screen.getByText('Zone UNIT_A — DÉMO Unité A.')).toBeInTheDocument();
    expect(screen.getByText(fr.permits.conditions.simops_accepted)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Accepter la coactivité avec PTW-0008' }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', {
      name: fr.permits.simops.dialog.accept.confirm,
    });
    await user.click(confirm);
    expect(within(dialog).getByText(fr.permits.actions.reasonMissing)).toBeInTheDocument();
    expect(calls.some((call) => call.call.endsWith('/simops-decisions'))).toBe(false);
    await user.type(
      within(dialog).getByLabelText(fr.permits.actions.reason),
      'DÉMO Balisage séparé',
    );
    await user.click(confirm);
    expect(await within(dialog).findByText(fr.permits.errors.not_overlapping)).toBeInTheDocument();
    await user.click(confirm);

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(
      calls.filter((call) => call.call.endsWith('/simops-decisions')).map((c) => c.body),
    ).toEqual([
      { otherPermitId: OTHER, decision: 'ACCEPTED', reason: 'DÉMO Balisage séparé' },
      { otherPermitId: OTHER, decision: 'ACCEPTED', reason: 'DÉMO Balisage séparé' },
    ]);
    expect(screen.getByText(fr.permits.simops.decisions.ACCEPTED)).toBeInTheDocument();
    expect(
      screen.getByText(/Par demo.hse@example.test, le .* : DÉMO Balisage séparé/),
    ).toBeInTheDocument();
  });

  it('shows a reader the overlaps and the decisions in the history, without any decision button', async () => {
    stubApi({
      [`GET /permits/${PERMIT}`]: () => jsonResponse(SIMOPS_PERMIT),
      [`GET /permits/${PERMIT}/history`]: () =>
        jsonResponse([
          {
            id: '0193a000-0000-7000-8000-000000000802',
            occurredAt: '2026-12-08T08:30:00.000Z',
            action: 'permit.simops_refused',
            actorEmail: 'demo.hse@example.test',
            fromStatus: 'APPROVED',
            toStatus: 'APPROVED',
            reason: 'DÉMO Même tuyauterie',
            stepNumber: null,
            equipment: null,
            otherNumber: 'PTW-0008',
          },
        ]),
    });
    renderApp(`/permits/${PERMIT}`, { status: 'authenticated', identity: READER });

    expect(await screen.findByText('Coactivité refusée avec PTW-0008')).toBeInTheDocument();
    expect(screen.getByText('Motif : DÉMO Même tuyauterie')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'PTW-0008' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Accepter la coactivité/ })).toBeNull();
  });
});

describe('work zones', () => {
  const ZONES_MANAGER = scopedIdentity([PERMISSIONS.PERMIT_ZONE_MANAGE]);
  const view = (overrides: object = {}) => ({
    ...ZONE,
    site: { id: SITE, name: DJENO.name },
    version: 1,
    createdAt: '2026-12-08T08:00:00.000Z',
    archivedAt: null,
    ...overrides,
  });

  it('adds a zone to a site with its code in capitals, renames and archives one', async () => {
    let listed = [view()];
    const calls = stubApi({
      'GET /permit-zones': () => jsonResponse(listed),
      'GET /permit-zones/sites': () => jsonResponse([DJENO]),
      'POST /permit-zones': (call) => {
        const created = view({
          id: (call.body as { id: string }).id,
          code: 'UNIT_B',
          name: 'DÉMO Unité B',
        });
        listed = [...listed, created];
        return jsonResponse(created, 201);
      },
      [`PATCH /permit-zones/${ZONE.id}`]: () =>
        jsonResponse(view({ name: 'DÉMO Unité A (nord)', version: 2 })),
      [`POST /permit-zones/${ZONE.id}/archive`]: () =>
        jsonResponse(view({ archivedAt: '2026-12-08T09:00:00.000Z', version: 2 })),
    });
    const { user } = renderApp('/permit-zones', {
      status: 'authenticated',
      identity: ZONES_MANAGER,
    });

    expect(await screen.findByText('DÉMO Unité A')).toBeInTheDocument();
    await user.selectOptions(
      await screen.findByLabelText(fr.permits.zones.fields.site),
      await screen.findByRole('option', { name: `${DJENO.name} (${DJENO.companyName})` }),
    );
    await user.type(screen.getByLabelText(fr.permits.zones.fields.code), 'unit_b');
    await user.type(screen.getByLabelText(fr.permits.zones.fields.name), 'DÉMO Unité B');
    await user.click(screen.getByRole('button', { name: fr.permits.zones.create }));
    await waitFor(() =>
      expect(calls.find((call) => call.call === 'POST /permit-zones')?.body).toMatchObject({
        siteId: SITE,
        code: 'UNIT_B',
        name: 'DÉMO Unité B',
      }),
    );
    expect(calls.find((call) => call.call === 'POST /permit-zones')?.idempotencyKey).toBeTruthy();
    expect(await screen.findByText('Zone UNIT_B ajoutée.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Renommer UNIT_A' }));
    expect(screen.getByLabelText(fr.permits.zones.fields.code)).toBeDisabled();
    const name = screen.getByLabelText(fr.permits.zones.fields.name);
    await user.clear(name);
    await user.type(name, 'DÉMO Unité A (nord)');
    await user.click(screen.getByRole('button', { name: fr.permits.zones.save }));
    await waitFor(() =>
      expect(calls.find((call) => call.call === `PATCH /permit-zones/${ZONE.id}`)?.body).toEqual({
        version: 1,
        name: 'DÉMO Unité A (nord)',
      }),
    );

    await user.click(await screen.findByRole('button', { name: 'Archiver UNIT_A' }));
    expect(await screen.findByText('Zone UNIT_A archivée.')).toBeInTheDocument();
  });

  it('explains a code already used on the site', async () => {
    stubApi({
      'GET /permit-zones': () => jsonResponse([]),
      'GET /permit-zones/sites': () => jsonResponse([DJENO]),
      'POST /permit-zones': () => apiError(409, 'CONFLICT', 'zone_code_taken'),
    });
    const { user } = renderApp('/permit-zones', {
      status: 'authenticated',
      identity: ZONES_MANAGER,
    });

    expect(await screen.findByText(fr.permits.zones.emptyTitle)).toBeInTheDocument();
    await user.selectOptions(
      await screen.findByLabelText(fr.permits.zones.fields.site),
      await screen.findByRole('option', { name: `${DJENO.name} (${DJENO.companyName})` }),
    );
    await user.type(screen.getByLabelText(fr.permits.zones.fields.code), 'UNIT_A');
    await user.type(screen.getByLabelText(fr.permits.zones.fields.name), 'DÉMO Doublon');
    await user.click(screen.getByRole('button', { name: fr.permits.zones.create }));
    expect(await screen.findByText(fr.permits.errors.zone_code_taken)).toBeInTheDocument();
  });
});
