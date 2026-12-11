import {
  type EquipmentCalibrationDueItem,
  type EquipmentCalibrationsView,
  type EquipmentCalibrationView,
  type EquipmentChecksView,
  type EquipmentView,
  PERMISSIONS,
} from '@qhse/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { FakeXhr } from '../../test/fake-xhr';
import { identityWith, jsonResponse, renderApp, scopedIdentity } from '../../test/render-app';

const tr = translations.fr.equipment;
const EQUIPMENT = '0193a000-0000-7000-8000-000000000d01';
const CALIBRATION = '0193a000-0000-7000-8000-000000000d31';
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

const INSTRUMENT: EquipmentView = {
  id: EQUIPMENT,
  number: 'EQP-0003',
  name: 'DÉMO Détecteur multigaz portable',
  site: DJENO,
  category: {
    id: '0193a000-0000-7000-8000-000000000b13',
    code: 'GAS_DETECTOR',
    labels: { fr: 'DÉMO Détecteur de gaz', en: 'DEMO Gas detector' },
    measuringInstrument: true,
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

function calibration(overrides: Partial<EquipmentCalibrationView> = {}): EquipmentCalibrationView {
  return {
    id: CALIBRATION,
    reference: 'EQP-0003-CAL1',
    performedOn: '2026-12-10',
    performedBy: 'DÉMO Laboratoire',
    quantity: 'Concentration H2S',
    unit: 'ppm',
    rangeMin: '0',
    rangeMax: '100',
    tolerance: '2',
    asFoundDeviation: '3.5',
    asLeftDeviation: '0.5',
    result: 'ADJUSTED',
    intervalMonths: 6,
    dueOn: '2027-06-10',
    observations: null,
    corrects: null,
    correctionReason: null,
    correctedBy: null,
    reviewFrom: null,
    report: null,
    recordedAt: '2026-12-10T10:00:00.000Z',
    recordedBy: ME,
    ...overrides,
  };
}

function calibrationsView(
  overrides: Partial<EquipmentCalibrationsView> = {},
): EquipmentCalibrationsView {
  return {
    today: '2026-12-10',
    instrument: true,
    state: 'NEVER_CALIBRATED',
    dueOn: null,
    dueState: 'NEVER_CALIBRATED',
    calibrations: [],
    canRecord: true,
    ...overrides,
  };
}

const CHECKS: EquipmentChecksView = {
  today: '2026-12-10',
  availability: { available: false, reasons: ['calibration_missing'] },
  plans: [],
  checks: [],
  canPlan: false,
  canRecord: false,
  checkTypes: [],
};

interface Call {
  call: string;
  query: string;
}
type Handler = (call: Call) => Response;

function stubApi(overrides: Record<string, Handler> = {}) {
  const calls: Call[] = [];
  const handlers: Record<string, Handler> = {
    [`GET /equipment/${EQUIPMENT}`]: () => jsonResponse(INSTRUMENT),
    [`GET /equipment/${EQUIPMENT}/checks`]: () => jsonResponse(CHECKS),
    [`GET /equipment/${EQUIPMENT}/calibrations`]: () => jsonResponse(calibrationsView()),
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
      };
      calls.push(entry);
      const handler = handlers[entry.call];
      if (!handler) throw new Error(`Unexpected API call: ${entry.call}`);
      return handler(entry);
    }),
  );
  return calls;
}

const CALIBRATOR = identityWith([PERMISSIONS.EQUIPMENT_READ, PERMISSIONS.EQUIPMENT_CALIBRATE]);
const READER = scopedIdentity([PERMISSIONS.EQUIPMENT_READ]);

beforeEach(() => {
  FakeXhr.attempts = [];
  vi.stubGlobal('XMLHttpRequest', FakeXhr);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Calibrations', () => {
  it('records a calibration, showing the result the server will compute, under a client id', async () => {
    stubApi();
    const { user } = renderApp(`/equipment/${EQUIPMENT}`, {
      status: 'authenticated',
      identity: CALIBRATOR,
    });
    expect(await screen.findByText(tr.calibrations.neverCalibrated)).toBeInTheDocument();
    expect(
      screen.getByText(
        fill(tr.availability.unavailable, {
          reasons: tr.availability.reasons.calibration_missing,
        }),
      ),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: tr.calibrations.record }));
    const dialog = await screen.findByRole('dialog');
    const type = async (label: string, value: string) =>
      user.type(within(dialog).getByLabelText(labelled(label)), value);
    const d = tr.calibrations.dialog;
    await type(d.performedBy, 'DÉMO Laboratoire');
    await type(d.quantity, 'Concentration H2S');
    await type(d.unit, 'ppm');
    await type(d.tolerance, '2');
    await type(d.asFound, '3,5');
    await user.click(within(dialog).getByRole('button', { name: d.confirm }));
    expect(within(dialog).getByText(d.numberInvalid)).toBeInTheDocument();
    expect(FakeXhr.attempts).toHaveLength(0);

    const asFound = within(dialog).getByLabelText(labelled(d.asFound));
    await user.clear(asFound);
    await user.type(asFound, '3.5');
    await type(d.asLeft, '0.5');
    await user.clear(within(dialog).getByLabelText(labelled(d.interval)));
    await type(d.interval, '6');
    // Found out of tolerance, adjusted back within it.
    expect(within(dialog).getByText(tr.calibrationResults.ADJUSTED)).toBeInTheDocument();
    expect(
      within(dialog).getByText(fill(d.previewDue, { day: '10/06/2027' }), { exact: false }),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: d.confirm }));

    const attempt = FakeXhr.attempts[0] as FakeXhr;
    expect(attempt.url).toContain(`/equipment/${EQUIPMENT}/calibrations`);
    expect(attempt.form?.get('id')).toMatch(UUID);
    expect(attempt.form?.get('performedOn')).toBe('2026-12-10');
    expect(attempt.form?.get('tolerance')).toBe('2');
    expect(attempt.form?.get('asFoundDeviation')).toBe('3.5');
    expect(attempt.form?.get('asLeftDeviation')).toBe('0.5');
    expect(attempt.form?.get('intervalMonths')).toBe('6');
    // The result is never sent: the server computes it.
    expect(attempt.form?.has('result')).toBe(false);
    attempt.respond(
      201,
      calibrationsView({
        state: 'CALIBRATED',
        dueOn: '2027-06-10',
        dueState: 'UP_TO_DATE',
        calibrations: [calibration()],
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('EQP-0003-CAL1')).toBeInTheDocument();
    expect(
      screen.getByText(fill(tr.calibrations.reviewSinceStart, { day: '10/12/2026' })),
    ).toBeInTheDocument();
  });

  it('shows a reader the calibrations without any action, and nothing for other equipment', async () => {
    stubApi({
      [`GET /equipment/${EQUIPMENT}/calibrations`]: () =>
        jsonResponse(
          calibrationsView({
            state: 'OUT_OF_TOLERANCE',
            dueOn: '2027-06-10',
            dueState: 'OUT_OF_TOLERANCE',
            canRecord: false,
            calibrations: [
              calibration({
                result: 'OUT_OF_TOLERANCE',
                asLeftDeviation: null,
                reviewFrom: '2026-06-10',
              }),
            ],
          }),
        ),
    });
    renderApp(`/equipment/${EQUIPMENT}`, { status: 'authenticated', identity: READER });
    expect(await screen.findByText('EQP-0003-CAL1')).toBeInTheDocument();
    expect(screen.getAllByText(tr.calibrationStates.OUT_OF_TOLERANCE).length).toBeGreaterThan(0);
    expect(
      screen.getByText(
        fill(tr.calibrations.reviewBetween, { from: '10/06/2026', to: '10/12/2026' }),
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: tr.calibrations.record })).toBeNull();
    expect(
      screen.queryByRole('button', {
        name: fill(tr.calibrations.correct, { reference: 'EQP-0003-CAL1' }),
      }),
    ).toBeNull();
  });

  it('asks nothing about calibrations for equipment that is not an instrument', async () => {
    const calls = stubApi({
      [`GET /equipment/${EQUIPMENT}`]: () =>
        jsonResponse({
          ...INSTRUMENT,
          category: { ...INSTRUMENT.category, measuringInstrument: false },
        }),
    });
    renderApp(`/equipment/${EQUIPMENT}`, { status: 'authenticated', identity: READER });
    expect(await screen.findByRole('heading', { name: tr.checks.title })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: tr.calibrations.title })).toBeNull();
    expect(calls.map((call) => call.call)).not.toContain(
      `GET /equipment/${EQUIPMENT}/calibrations`,
    );
  });

  it('lists the instruments to calibrate, reading the filter from the address', async () => {
    const item: EquipmentCalibrationDueItem = {
      equipment: { id: EQUIPMENT, number: 'EQP-0003', name: INSTRUMENT.name, site: DJENO },
      dueOn: null,
      result: null,
      dueState: 'NEVER_CALIBRATED',
    };
    const calls = stubApi({
      'GET /equipment-calibrations/due': () =>
        jsonResponse({ items: [item], page: 1, pageSize: 25, total: 1 }),
    });
    const { user } = renderApp('/equipment-calibrations?state=overdue', {
      status: 'authenticated',
      identity: READER,
    });
    expect(
      await screen.findByRole('link', { name: 'EQP-0003 — DÉMO Détecteur multigaz portable' }),
    ).toHaveAttribute('href', `/equipment/${EQUIPMENT}`);
    const table = screen.getByRole('table');
    expect(within(table).getByText(tr.calibrationDueStates.NEVER_CALIBRATED)).toBeInTheDocument();
    expect(within(table).getByText(tr.calibrationsDue.none)).toBeInTheDocument();
    expect(calls[calls.length - 1]?.query).toContain('state=overdue');
    await user.selectOptions(
      screen.getByLabelText(tr.due.filterState),
      fill(tr.calibrationsDue.states.soon, { days: 30 }),
    );
    await waitFor(() => expect(calls[calls.length - 1]?.query).toContain('state=soon'));
  });
});
