import {
  type EquipmentCheckDueItem,
  type EquipmentCheckPlanView,
  type EquipmentChecksView,
  type EquipmentCheckTypeView,
  type EquipmentCheckView,
  type EquipmentView,
  PERMISSIONS,
} from '@qhse/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { FakeXhr } from '../../test/fake-xhr';
import { identityWith, jsonResponse, renderApp, scopedIdentity } from '../../test/render-app';

const tr = translations.fr.equipment;
const EQUIPMENT = '0193a000-0000-7000-8000-000000000c01';
const TYPE = '0193a000-0000-7000-8000-000000000c11';
const PLAN = '0193a000-0000-7000-8000-000000000c21';
const CHECK = '0193a000-0000-7000-8000-000000000c31';
const SITE = '0193a000-0000-7000-8000-0000000000e1';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ME = { id: '0193a000-0000-7000-8000-000000000011', email: 'demo.qhse@example.test' };
const fill = (template: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce(
    (text, [key, value]) => text.replace(`{{${key}}}`, String(value)),
    template,
  );

/** A field's label: the text, then possibly a required mark. */
const labelled = (text: string) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);

const DJENO = {
  id: SITE,
  name: 'DÉMO Terminal Djeno',
  companyName: 'DÉMO Société',
  timeZone: 'Africa/Brazzaville',
};

function checkType(overrides: Partial<EquipmentCheckTypeView> = {}): EquipmentCheckTypeView {
  return {
    id: TYPE,
    code: 'VISUAL',
    labels: { fr: 'DÉMO Inspection visuelle', en: 'DEMO Visual inspection' },
    kind: 'INSPECTION',
    intervalMonths: 6,
    version: 1,
    createdAt: '2026-12-01T09:00:00.000Z',
    archivedAt: null,
    ...overrides,
  };
}
const TYPE_REF = {
  id: TYPE,
  code: 'VISUAL',
  labels: checkType().labels,
  kind: 'INSPECTION' as const,
};

const EQUIPMENT_VIEW: EquipmentView = {
  id: EQUIPMENT,
  number: 'EQP-0001',
  name: 'DÉMO Pompe incendie principale',
  site: DJENO,
  category: {
    id: '0193a000-0000-7000-8000-000000000b11',
    code: 'FIRE_PUMP',
    labels: { fr: 'DÉMO Pompe incendie', en: 'DEMO Fire pump' },
    measuringInstrument: false,
  },
  criticality: 'CRITICAL',
  status: 'IN_SERVICE',
  location: null,
  manufacturer: null,
  model: null,
  serialNumber: null,
  statusReason: null,
  statusChangedAt: null,
  createdAt: '2026-12-01T09:00:00.000Z',
  createdBy: ME,
  version: 1,
  label: 'AdKPuCZdRdq0pQlapflzPA',
  canManage: true,
  availableActions: [],
};

function plan(overrides: Partial<EquipmentCheckPlanView> = {}): EquipmentCheckPlanView {
  return {
    id: PLAN,
    checkType: TYPE_REF,
    intervalMonths: 6,
    mandatory: true,
    firstDueOn: '2026-12-01',
    nextDueOn: '2026-12-01',
    dueState: 'OVERDUE',
    lastResult: null,
    endedAt: null,
    endReason: null,
    version: 1,
    ...overrides,
  };
}

function check(overrides: Partial<EquipmentCheckView> = {}): EquipmentCheckView {
  return {
    id: CHECK,
    reference: 'EQP-0001-1',
    planId: PLAN,
    checkType: TYPE_REF,
    performedOn: '2026-12-09',
    performedBy: 'DÉMO Organisme de contrôle',
    result: 'NONCONFORMING',
    observations: 'DÉMO Fuite au presse-étoupe',
    corrects: null,
    correctionReason: null,
    correctedBy: null,
    report: { name: 'rapport.pdf', mediaType: 'application/pdf', sizeBytes: 2048 },
    actionable: true,
    recordedAt: '2026-12-09T10:00:00.000Z',
    recordedBy: ME,
    ...overrides,
  };
}

function checksView(overrides: Partial<EquipmentChecksView> = {}): EquipmentChecksView {
  return {
    today: '2026-12-10',
    availability: { available: false, reasons: ['check_overdue'] },
    plans: [plan()],
    checks: [],
    canPlan: true,
    canRecord: true,
    checkTypes: [
      checkType(),
      checkType({
        id: '0193a000-0000-7000-8000-000000000c12',
        code: 'OVERHAUL',
        labels: { fr: 'DÉMO Révision', en: 'DEMO Overhaul' },
        intervalMonths: 12,
      }),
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

function stubApi(overrides: Record<string, Handler> = {}) {
  const calls: Call[] = [];
  const handlers: Record<string, Handler> = {
    'GET /equipment-check-types': () => jsonResponse({ items: [checkType()], canManage: true }),
    [`GET /equipment/${EQUIPMENT}`]: () => jsonResponse(EQUIPMENT_VIEW),
    [`GET /equipment/${EQUIPMENT}/checks`]: () => jsonResponse(checksView()),
    [`GET /equipment/${EQUIPMENT}/history`]: () => jsonResponse([]),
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

const TYPE_MANAGER = identityWith([PERMISSIONS.EQUIPMENT_CHECK_TYPE_MANAGE]);
const MANAGER = identityWith([
  PERMISSIONS.EQUIPMENT_READ,
  PERMISSIONS.EQUIPMENT_MANAGE,
  PERMISSIONS.EQUIPMENT_CHECK,
  PERMISSIONS.CAPA_READ,
  PERMISSIONS.CAPA_MANAGE,
]);
const READER = scopedIdentity([PERMISSIONS.EQUIPMENT_READ]);

beforeEach(() => {
  FakeXhr.attempts = [];
  vi.stubGlobal('XMLHttpRequest', FakeXhr);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const checksCard = async () =>
  (await screen.findByRole('heading', { name: tr.checks.title })).closest('section') ??
  document.body;

describe('Check types', () => {
  it('lists the types and adds one with its kind and usual interval', async () => {
    const calls = stubApi({
      'POST /equipment-check-types': (call) =>
        jsonResponse(checkType({ ...(call.body as object), version: 1 }), 201),
    });
    const { user } = renderApp('/equipment-check-types', {
      status: 'authenticated',
      identity: TYPE_MANAGER,
    });
    expect(await screen.findByText('DÉMO Inspection visuelle')).toBeInTheDocument();
    expect(screen.getByText(fill(tr.checks.everyMonths_other, { count: 6 }))).toBeInTheDocument();

    await user.type(screen.getByLabelText(labelled(tr.checkTypes.fields.code)), 'load_test');
    await user.selectOptions(
      screen.getByLabelText(labelled(tr.checkTypes.fields.kind)),
      tr.checkKinds.TEST,
    );
    await user.type(screen.getByLabelText(labelled(tr.checkTypes.fields.labelFr)), 'DÉMO Épreuve');
    await user.type(
      screen.getByLabelText(labelled(tr.checkTypes.fields.labelEn)),
      'DEMO Load test',
    );
    const interval = screen.getByLabelText(labelled(tr.checkTypes.fields.interval));
    await user.clear(interval);
    await user.type(interval, '200');
    await user.click(screen.getByRole('button', { name: tr.checkTypes.create }));
    expect(screen.getByText(tr.checkTypes.invalid)).toBeInTheDocument();
    await user.clear(interval);
    await user.type(interval, '24');
    await user.click(screen.getByRole('button', { name: tr.checkTypes.create }));

    await waitFor(() =>
      expect(calls.some((call) => call.call === 'POST /equipment-check-types')).toBe(true),
    );
    const post = calls.find((call) => call.call === 'POST /equipment-check-types');
    expect(post?.body).toEqual({
      id: expect.stringMatching(UUID),
      code: 'LOAD_TEST',
      labels: { fr: 'DÉMO Épreuve', en: 'DEMO Load test' },
      kind: 'TEST',
      intervalMonths: 24,
    });
    expect(post?.idempotencyKey).toBeTruthy();
  });
});

describe('Checks of a piece of equipment', () => {
  it('shows why the equipment is not usable and plans a check with the type’s interval', async () => {
    const calls = stubApi({
      [`POST /equipment/${EQUIPMENT}/check-plans`]: () =>
        jsonResponse(
          checksView({ plans: [plan(), plan({ id: '0193a000-0000-7000-8000-000000000c22' })] }),
          201,
        ),
    });
    const { user } = renderApp(`/equipment/${EQUIPMENT}`, {
      status: 'authenticated',
      identity: MANAGER,
    });
    expect(
      await screen.findByText(
        fill(tr.availability.unavailable, { reasons: tr.availability.reasons.check_overdue }),
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(tr.dueStates.OVERDUE)).toBeInTheDocument();
    expect(screen.getByText(tr.checks.neverChecked)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: tr.checks.addPlan }));
    const dialog = await screen.findByRole('dialog');
    // The type already planned is not offered again.
    const select = within(dialog).getByLabelText(labelled(tr.checks.planDialog.type));
    expect(within(select).queryByText('DÉMO Inspection visuelle')).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: tr.checks.planDialog.add }));
    expect(within(dialog).getByText(tr.checks.planDialog.typeMissing)).toBeInTheDocument();
    await user.selectOptions(select, 'DÉMO Révision');
    expect(
      within(dialog).getByText(fill(tr.checks.planDialog.intervalDefault_other, { count: 12 })),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByLabelText(new RegExp(tr.checks.planDialog.mandatory)));
    await user.click(within(dialog).getByRole('button', { name: tr.checks.planDialog.add }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const post = calls.find((call) => call.call === `POST /equipment/${EQUIPMENT}/check-plans`);
    expect(post?.body).toEqual({
      id: expect.stringMatching(UUID),
      checkTypeId: '0193a000-0000-7000-8000-000000000c12',
      mandatory: false,
      firstDueOn: '2026-12-10',
    });
  });

  it('records a non-conforming check with its observations and report, under a client id', async () => {
    stubApi();
    const { user } = renderApp(`/equipment/${EQUIPMENT}`, {
      status: 'authenticated',
      identity: MANAGER,
    });
    await user.click(
      await screen.findByRole('button', {
        name: fill(tr.checks.record, { type: 'DÉMO Inspection visuelle' }),
      }),
    );
    const dialog = await screen.findByRole('dialog');
    await user.type(
      within(dialog).getByLabelText(labelled(tr.checks.recordDialog.performedBy)),
      'DÉMO Organisme de contrôle',
    );
    await user.selectOptions(
      within(dialog).getByLabelText(labelled(tr.checks.recordDialog.result)),
      tr.checkResults.NONCONFORMING,
    );
    await user.click(within(dialog).getByRole('button', { name: tr.checks.recordDialog.confirm }));
    expect(
      within(dialog).getByText(tr.checks.recordDialog.observationsMissing),
    ).toBeInTheDocument();
    expect(FakeXhr.attempts).toHaveLength(0);
    await user.type(
      within(dialog).getByLabelText(labelled(tr.checks.recordDialog.observations)),
      'DÉMO Fuite au presse-étoupe',
    );
    const report = new File(['%PDF-1.4'], 'rapport.pdf', { type: 'application/pdf' });
    await user.upload(within(dialog).getByLabelText(tr.checks.recordDialog.addReport), report);
    await user.click(within(dialog).getByRole('button', { name: tr.checks.recordDialog.confirm }));

    const attempt = FakeXhr.attempts[0] as FakeXhr;
    expect(attempt.url).toContain(`/equipment/${EQUIPMENT}/checks`);
    expect(attempt.form?.get('id')).toMatch(UUID);
    expect(attempt.form?.get('planId')).toBe(PLAN);
    expect(attempt.form?.get('performedOn')).toBe('2026-12-10');
    expect(attempt.form?.get('result')).toBe('NONCONFORMING');
    expect(attempt.form?.get('observations')).toBe('DÉMO Fuite au presse-étoupe');
    expect((attempt.form?.get('file') as File).name).toBe('rapport.pdf');
    attempt.respond(
      201,
      checksView({
        availability: { available: false, reasons: ['nonconforming'] },
        plans: [
          plan({ lastResult: 'NONCONFORMING', dueState: 'UP_TO_DATE', nextDueOn: '2027-06-10' }),
        ],
        checks: [check()],
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('EQP-0001-1')).toBeInTheDocument();
    expect(
      screen.getByText(
        fill(tr.availability.unavailable, { reasons: tr.availability.reasons.nonconforming }),
      ),
    ).toBeInTheDocument();
  });

  it('corrects a check with a reason and links a corrective action', async () => {
    stubApi({
      [`GET /equipment/${EQUIPMENT}/checks`]: () => jsonResponse(checksView({ checks: [check()] })),
    });
    const { user } = renderApp(`/equipment/${EQUIPMENT}`, {
      status: 'authenticated',
      identity: MANAGER,
    });
    const action = await screen.findByRole('link', {
      name: fill(tr.checks.createAction, { reference: 'EQP-0001-1' }),
    });
    expect(action).toHaveAttribute(
      'href',
      `/capa/new?equipmentId=${EQUIPMENT}&equipmentCheckId=${CHECK}`,
    );
    await user.click(
      screen.getByRole('button', { name: fill(tr.checks.correct, { reference: 'EQP-0001-1' }) }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: fill(tr.checks.recordDialog.correctTitle, { reference: 'EQP-0001-1' }),
    });
    // The correction starts from the check it replaces.
    expect(within(dialog).getByLabelText(labelled(tr.checks.recordDialog.performedBy))).toHaveValue(
      'DÉMO Organisme de contrôle',
    );
    await user.click(within(dialog).getByRole('button', { name: tr.checks.recordDialog.confirm }));
    expect(within(dialog).getByText(tr.actions.reasonMissing)).toBeInTheDocument();
    await user.type(
      within(dialog).getByLabelText(labelled(tr.checks.recordDialog.correctionReason)),
      'DÉMO Erreur de saisie',
    );
    await user.click(within(dialog).getByRole('button', { name: tr.checks.recordDialog.confirm }));
    const attempt = FakeXhr.attempts[0] as FakeXhr;
    expect(attempt.form?.get('correctsCheckId')).toBe(CHECK);
    expect(attempt.form?.get('correctionReason')).toBe('DÉMO Erreur de saisie');
    expect(attempt.form?.get('file')).toBeNull();
    attempt.respond(409, {
      code: 'CONFLICT',
      message: 'developer message',
      details: { reason: 'not_correctable' },
    });
    expect(await within(dialog).findByText(tr.errors.not_correctable)).toBeInTheDocument();
  });

  it('shows a reader the plans and checks, without any action', async () => {
    stubApi({
      [`GET /equipment/${EQUIPMENT}`]: () => jsonResponse({ ...EQUIPMENT_VIEW, canManage: false }),
      [`GET /equipment/${EQUIPMENT}/checks`]: () =>
        jsonResponse(
          checksView({ canPlan: false, canRecord: false, checkTypes: [], checks: [check()] }),
        ),
    });
    renderApp(`/equipment/${EQUIPMENT}`, { status: 'authenticated', identity: READER });
    expect(await screen.findByText('EQP-0001-1')).toBeInTheDocument();
    const card = await checksCard();
    expect(within(card).queryByRole('button', { name: tr.checks.addPlan })).toBeNull();
    expect(
      screen.queryByRole('button', { name: fill(tr.checks.correct, { reference: 'EQP-0001-1' }) }),
    ).toBeNull();
    expect(
      screen.queryByRole('link', {
        name: fill(tr.checks.createAction, { reference: 'EQP-0001-1' }),
      }),
    ).toBeNull();
    expect(screen.getByRole('button', { name: /rapport\.pdf/ })).toBeInTheDocument();
  });
});

describe('Checks due', () => {
  it('lists the checks overdue, reading the filter from the address', async () => {
    const item: EquipmentCheckDueItem = {
      planId: PLAN,
      equipment: {
        id: EQUIPMENT,
        number: 'EQP-0001',
        name: 'DÉMO Pompe incendie principale',
        site: DJENO,
      },
      checkType: TYPE_REF,
      mandatory: true,
      nextDueOn: '2026-12-01',
      dueState: 'OVERDUE',
    };
    const calls = stubApi({
      'GET /equipment-checks/due': () =>
        jsonResponse({ items: [item], page: 1, pageSize: 25, total: 1 }),
    });
    const { user } = renderApp('/equipment-checks?state=overdue', {
      status: 'authenticated',
      identity: READER,
    });
    expect(
      await screen.findByRole('link', { name: 'EQP-0001 — DÉMO Pompe incendie principale' }),
    ).toHaveAttribute('href', `/equipment/${EQUIPMENT}`);
    expect(within(screen.getByRole('table')).getByText(tr.dueStates.OVERDUE)).toBeInTheDocument();
    expect(calls[calls.length - 1]?.query).toContain('state=overdue');
    await user.click(screen.getByLabelText(tr.due.mandatoryOnly));
    await waitFor(() => expect(calls[calls.length - 1]?.query).toContain('mandatoryOnly=true'));
  });
});
