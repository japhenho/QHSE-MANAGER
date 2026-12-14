import {
  type EmissionParameterView,
  type EmissionPointView,
  type EmissionReadingSummary,
  type EmissionReadingView,
  PERMISSIONS,
} from '@qhse/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { FakeXhr } from '../../test/fake-xhr';
import { identityWith, jsonResponse, renderApp, scopedIdentity } from '../../test/render-app';

const fr = translations.fr;
const tr = fr.emissions;
const POINT = '0193a000-0000-7000-8000-000000001001';
const READING = '0193a000-0000-7000-8000-000000001011';
const CORRECTION = '0193a000-0000-7000-8000-000000001012';
const PARAMETER = '0193a000-0000-7000-8000-000000001021';
const LIMIT = '0193a000-0000-7000-8000-000000001031';
const INSTRUMENT = '0193a000-0000-7000-8000-000000001041';
const SITE = '0193a000-0000-7000-8000-0000000000e1';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ME = { id: '0193a000-0000-7000-8000-000000000011', email: 'demo.qhse@example.test' };
const fill = (template: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce(
    (text, [key, value]) => text.replaceAll(`{{${key}}}`, String(value)),
    template,
  );
const labelled = (text: string) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);

const DJENO = {
  id: SITE,
  name: 'DÉMO Terminal Djeno',
  companyName: 'DÉMO Société',
  timeZone: 'Africa/Brazzaville',
};

/** Invented parameter, unit and limit (D-18): no legal limit value. */
const OIL: EmissionParameterView = {
  id: PARAMETER,
  code: 'DEMO_HC',
  labels: { fr: 'DÉMO Hydrocarbures (exemple)', en: 'DEMO Hydrocarbons (example)' },
  unit: 'mg/L',
  version: 1,
  createdAt: '2026-12-01T08:00:00.000Z',
  archivedAt: null,
};
const OIL_SUMMARY = { id: OIL.id, code: OIL.code, labels: OIL.labels, unit: OIL.unit };
const POINT_SUMMARY = {
  id: POINT,
  code: 'REJ_01',
  name: 'DÉMO Rejet séparateur',
  kind: 'LIQUID' as const,
};
const LIMIT_VIEW = {
  id: LIMIT,
  parameter: OIL_SUMMARY,
  effectiveFrom: '2026-11-01',
  minValue: null,
  maxValue: '10',
  origin: 'DÉMO Objectif interne (exemple)',
  createdAt: '2026-11-01T08:00:00.000Z',
  createdBy: ME,
  inForce: true,
};

function summary(overrides: Partial<EmissionReadingSummary> = {}): EmissionReadingSummary {
  return {
    id: READING,
    number: 'MES-0001',
    point: POINT_SUMMARY,
    site: DJENO,
    parameter: OIL_SUMMARY,
    sampledOn: '2026-12-08',
    value: '12.5',
    limit: { id: LIMIT, effectiveFrom: '2026-11-01', minValue: null, maxValue: '10' },
    result: 'EXCEEDED',
    instrumentState: 'NEVER_CALIBRATED',
    instrumentFlagged: true,
    correctedBy: null,
    ...overrides,
  };
}

function reading(overrides: Partial<EmissionReadingView> = {}): EmissionReadingView {
  return {
    ...summary(),
    method: 'DÉMO Méthode interne',
    laboratory: 'DÉMO Laboratoire',
    instrument: { id: INSTRUMENT, number: 'EQP-0004', name: 'DÉMO Analyseur' },
    instrumentStateNow: 'NEVER_CALIBRATED',
    notes: null,
    limitOrigin: LIMIT_VIEW.origin,
    corrects: null,
    correctionReason: null,
    report: null,
    recordedAt: '2026-12-08T10:00:00.000Z',
    recordedBy: ME,
    canCorrect: true,
    actionable: true,
    ...overrides,
  };
}

function point(overrides: Partial<EmissionPointView> = {}): EmissionPointView {
  return {
    ...POINT_SUMMARY,
    site: DJENO,
    archivedAt: null,
    description: null,
    version: 1,
    createdAt: '2026-11-01T08:00:00.000Z',
    today: '2026-12-10',
    limits: [LIMIT_VIEW],
    readings: [summary()],
    canManage: true,
    canRecord: true,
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

function stubApi(overrides: Record<string, Handler> = {}) {
  const calls: Call[] = [];
  const handlers: Record<string, Handler> = {
    'GET /emission-parameters': () => jsonResponse({ items: [OIL], canManage: true }),
    'GET /emission-points': () => page([{ ...POINT_SUMMARY, site: DJENO, archivedAt: null }]),
    [`GET /emission-points/${POINT}`]: () => jsonResponse(point()),
    [`GET /emission-points/${POINT}/history`]: () =>
      jsonResponse([
        {
          id: '0193a000-0000-7000-8000-000000001051',
          occurredAt: '2026-12-08T10:00:00.000Z',
          action: 'emission_point.reading_recorded',
          actorEmail: ME.email,
          reference: 'MES-0001',
          reason: null,
          changes: [],
        },
      ]),
    'GET /emission-readings': () => page([summary()]),
    'GET /emission-readings/options': () =>
      jsonResponse({
        point: { ...POINT_SUMMARY, site: DJENO, archivedAt: null },
        today: '2026-12-10',
        parameters: [OIL],
        limits: [LIMIT_VIEW],
        instruments: [{ id: INSTRUMENT, number: 'EQP-0004', name: 'DÉMO Analyseur' }],
      }),
    [`GET /emission-readings/${READING}`]: () => jsonResponse(reading()),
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
  PERMISSIONS.EMISSION_READ,
  PERMISSIONS.EMISSION_RECORD,
  PERMISSIONS.EMISSION_MANAGE,
  PERMISSIONS.EMISSION_PARAMETER_MANAGE,
  PERMISSIONS.CAPA_READ,
  PERMISSIONS.CAPA_MANAGE,
]);
const READER = scopedIdentity([PERMISSIONS.EMISSION_READ]);

beforeEach(() => {
  FakeXhr.attempts = [];
  vi.stubGlobal('XMLHttpRequest', FakeXhr);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Emission parameters', () => {
  it('creates a parameter with its unit, the code in capitals, under a client id', async () => {
    const calls = stubApi({
      'POST /emission-parameters': () =>
        jsonResponse({ ...OIL, id: '0193a000-0000-7000-8000-000000001022', code: 'DEMO_PH' }, 201),
    });
    const { user } = renderApp('/emission-parameters', {
      status: 'authenticated',
      identity: MANAGER,
    });
    expect(await screen.findByText('DÉMO Hydrocarbures (exemple)')).toBeInTheDocument();
    const p = tr.parameters;
    await user.type(screen.getByLabelText(labelled(p.fields.code)), 'demo_ph');
    await user.click(screen.getByRole('button', { name: p.create }));
    expect(screen.getByText(p.invalid)).toBeInTheDocument();
    expect(calls.some((call) => call.call === 'POST /emission-parameters')).toBe(false);

    await user.type(screen.getByLabelText(labelled(p.fields.unit)), 'unité pH');
    await user.type(screen.getByLabelText(labelled(p.fields.labelFr)), 'DÉMO pH');
    await user.type(screen.getByLabelText(labelled(p.fields.labelEn)), 'DEMO pH');
    await user.click(screen.getByRole('button', { name: p.create }));
    await waitFor(() =>
      expect(calls.some((call) => call.call === 'POST /emission-parameters')).toBe(true),
    );
    const post = calls.find((call) => call.call === 'POST /emission-parameters');
    expect(post?.body).toEqual({
      id: expect.stringMatching(UUID),
      code: 'DEMO_PH',
      labels: { fr: 'DÉMO pH', en: 'DEMO pH' },
      unit: 'unité pH',
    });
    expect(post?.idempotencyKey).toBeTruthy();
    expect(await screen.findByText(fill(p.created, { code: 'DEMO_PH' }))).toBeInTheDocument();
  });
});

describe('Emission readings', () => {
  it('lists readings with the result written out and the instrument flag; filters flagged ones', async () => {
    const calls = stubApi();
    const { user } = renderApp('/emission-readings', { status: 'authenticated', identity: READER });
    const row = (await screen.findByRole('link', { name: 'MES-0001' })).closest(
      'tr',
    ) as HTMLElement;
    expect(row).toHaveTextContent('12,5 mg/L');
    expect(within(row).getByText(tr.results.EXCEEDED)).toBeInTheDocument();
    expect(within(row).getByText(tr.readings.instrumentFlagged)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: fr.nav.emissions })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: fr.nav.emissionParameters })).toBeNull();

    await user.click(screen.getByRole('checkbox', { name: tr.readings.filterFlagged }));
    await waitFor(() =>
      expect(calls.some((call) => call.query.includes('flagged=true'))).toBe(true),
    );
  });

  it('an exceedance not corrected offers a corrective action; the frozen limit and both instrument states are shown', async () => {
    stubApi({
      [`GET /emission-readings/${READING}`]: () =>
        jsonResponse(
          reading({ instrumentState: 'CALIBRATED', instrumentStateNow: 'UNDER_REVIEW' }),
        ),
    });
    renderApp(`/emission-readings/${READING}`, { status: 'authenticated', identity: MANAGER });
    const link = await screen.findByRole('link', { name: tr.reading.createAction });
    expect(link).toHaveAttribute('href', `/capa/new?emissionReadingId=${READING}`);
    expect(screen.getByText(fill(tr.bounds.max, { max: '10', unit: 'mg/L' }))).toBeInTheDocument();
    expect(
      screen.getByText(
        fill(tr.reading.limitFrom, { day: '01/11/2026', origin: LIMIT_VIEW.origin }),
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(fr.equipment.calibrationStates.CALIBRATED)).toBeInTheDocument();
    expect(screen.getByText(fr.equipment.calibrationStates.UNDER_REVIEW)).toBeInTheDocument();
    expect(screen.getByText(tr.reading.flaggedExplanation)).toBeInTheDocument();
  });

  it('a corrected reading says so and takes no action; a correction needs its reason', async () => {
    stubApi({
      [`GET /emission-readings/${READING}`]: () =>
        jsonResponse(
          reading({
            correctedBy: { id: CORRECTION, number: 'MES-0002' },
            canCorrect: false,
            actionable: false,
          }),
        ),
    });
    const first = renderApp(`/emission-readings/${READING}`, {
      status: 'authenticated',
      identity: MANAGER,
    });
    expect(
      await screen.findByText(fill(tr.reading.corrected, { number: 'MES-0002' }), {
        exact: false,
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: tr.reading.createAction })).toBeNull();
    expect(screen.queryByRole('button', { name: tr.reading.correct })).toBeNull();
    first.unmount();

    stubApi();
    const { user } = renderApp(`/emission-readings/${READING}`, {
      status: 'authenticated',
      identity: MANAGER,
    });
    await user.click(await screen.findByRole('button', { name: tr.reading.correct }));
    const dialog = await screen.findByRole('dialog');
    const d = tr.readings.dialog;
    await user.type(
      await within(dialog).findByLabelText(
        labelled(fill(tr.readings.fields.valueIn, { unit: 'mg/L' })),
      ),
      '1.25',
    );
    await user.click(within(dialog).getByRole('button', { name: d.confirm }));
    expect(within(dialog).getByText(d.reasonMissing)).toBeInTheDocument();
    expect(FakeXhr.attempts).toHaveLength(0);

    await user.type(
      within(dialog).getByLabelText(labelled(tr.readings.fields.correctionReason)),
      'DÉMO Dilution mal reportée',
    );
    await user.click(within(dialog).getByRole('button', { name: d.confirm }));
    const attempt = FakeXhr.attempts[0] as FakeXhr;
    expect(attempt.form?.get('correctsReadingId')).toBe(READING);
    expect(attempt.form?.get('correctionReason')).toBe('DÉMO Dilution mal reportée');
    expect(attempt.form?.get('parameterId')).toBe(PARAMETER);
    expect(attempt.form?.get('sampledOn')).toBe('2026-12-08');
  });
});

describe('Emission point', () => {
  it('shows the dated limits with their origin, adds one recorded once, and the history', async () => {
    const calls = stubApi({
      [`POST /emission-points/${POINT}/limits`]: () =>
        jsonResponse(point({ limits: [LIMIT_VIEW], version: 1 }), 201),
    });
    const { user } = renderApp(`/emission-points/${POINT}`, {
      status: 'authenticated',
      identity: MANAGER,
    });
    expect(await screen.findByText(LIMIT_VIEW.origin)).toBeInTheDocument();
    expect(screen.getByText(tr.limits.inForce)).toBeInTheDocument();
    expect(
      await screen.findByText(fill(tr.history.reading_recorded, { reference: 'MES-0001' })),
    ).toBeInTheDocument();

    const f = tr.limits.form;
    await user.click(screen.getByRole('button', { name: f.submit }));
    // Untouched: nothing to send.
    expect(calls.some((call) => call.call.endsWith('/limits'))).toBe(false);
    await waitFor(() => expect(screen.getByLabelText(labelled(f.parameter))).toBeEnabled());
    await user.selectOptions(screen.getByLabelText(labelled(f.parameter)), PARAMETER);
    await user.type(screen.getByLabelText(labelled(f.origin)), 'DÉMO Autorisation (exemple)');
    await user.click(screen.getByRole('button', { name: f.submit }));
    expect(screen.getByText(f.boundsInvalid)).toBeInTheDocument();
    expect(calls.some((call) => call.call.endsWith('/limits'))).toBe(false);

    await user.type(screen.getByLabelText(labelled(f.maxValue)), '8.5');
    await user.click(screen.getByRole('button', { name: f.submit }));
    await waitFor(() => expect(calls.some((call) => call.call.endsWith('/limits'))).toBe(true));
    expect(calls.find((call) => call.call.endsWith('/limits'))?.body).toEqual({
      id: expect.stringMatching(UUID),
      parameterId: PARAMETER,
      effectiveFrom: '2026-12-10',
      minValue: null,
      maxValue: '8.5',
      origin: 'DÉMO Autorisation (exemple)',
    });
    expect(await screen.findByText(f.added)).toBeInTheDocument();
  });

  it('records a reading: the result against the limit of the day is shown first, never sent', async () => {
    stubApi({ [`GET /emission-readings/${READING}`]: () => jsonResponse(reading()) });
    const { user } = renderApp(`/emission-points/${POINT}`, {
      status: 'authenticated',
      identity: MANAGER,
    });
    await user.click(await screen.findByRole('button', { name: tr.readings.record }));
    const dialog = await screen.findByRole('dialog');
    const d = tr.readings.dialog;
    await user.selectOptions(
      await within(dialog).findByLabelText(labelled(tr.readings.fields.parameter)),
      PARAMETER,
    );
    const value = within(dialog).getByLabelText(
      labelled(fill(tr.readings.fields.valueIn, { unit: 'mg/L' })),
    );
    await user.type(value, '12,5');
    await user.click(within(dialog).getByRole('button', { name: d.confirm }));
    expect(within(dialog).getByText(d.valueInvalid)).toBeInTheDocument();
    expect(FakeXhr.attempts).toHaveLength(0);

    await user.clear(value);
    await user.type(value, '12.5');
    expect(within(dialog).getByText(tr.results.EXCEEDED)).toBeInTheDocument();
    await user.selectOptions(
      within(dialog).getByLabelText(labelled(tr.readings.fields.instrument)),
      INSTRUMENT,
    );
    await user.click(within(dialog).getByRole('button', { name: d.confirm }));
    const attempt = FakeXhr.attempts[0] as FakeXhr;
    expect(attempt.url).toContain('/emission-readings');
    expect(attempt.form?.get('id')).toMatch(UUID);
    expect(attempt.form?.get('pointId')).toBe(POINT);
    expect(attempt.form?.get('value')).toBe('12.5');
    expect(attempt.form?.get('sampledOn')).toBe('2026-12-10');
    expect(attempt.form?.get('equipmentId')).toBe(INSTRUMENT);
    expect(attempt.form?.has('result')).toBe(false);
    attempt.respond(201, reading());
    expect(
      await screen.findByRole('heading', { name: fill(tr.reading.title, { number: 'MES-0001' }) }),
    ).toBeInTheDocument();
  });
});
