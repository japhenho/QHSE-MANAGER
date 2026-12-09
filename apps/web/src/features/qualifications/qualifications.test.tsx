import {
  PERMISSIONS,
  type PersonFitness,
  type PersonQualifications,
  type PersonView,
  type QualificationTypeView,
  type QualificationView,
} from '@qhse/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { identityWith, jsonResponse, renderApp, scopedIdentity } from '../../test/render-app';

const fr = translations.fr;
const q = fr.qualifications;
const f = fr.fitness;
const PERSON = '0193a000-0000-7000-8000-000000000701';
const SITE = '0193a000-0000-7000-8000-0000000000e1';
const COMPANY = '0193a000-0000-7000-8000-0000000000c1';
const TYPE = '0193a000-0000-7000-8000-000000000801';
const QUALIFICATION = '0193a000-0000-7000-8000-000000000901';
const USER = { id: '0193a000-0000-7000-8000-000000000011', email: 'demo.user@example.test' };

const PERSON_VIEW: PersonView = {
  id: PERSON,
  number: 'PER-0001',
  lastName: 'DÉMO MOUSSAVOU',
  firstName: 'Jean',
  employeeNumber: null,
  site: { id: SITE, name: 'DÉMO Terminal' },
  employer: { id: COMPANY, name: 'DÉMO Société' },
  contractor: null,
  hasAccount: false,
  account: null,
  version: 1,
  createdAt: '2026-12-01T09:00:00.000Z',
  archivedAt: null,
  canManage: false,
};

const HOT: QualificationTypeView = {
  id: TYPE,
  code: 'HOT_WORK',
  labels: { fr: 'DÉMO Travail à chaud', en: 'DEMO Hot work' },
  defaultValidityMonths: 12,
  version: 1,
  createdAt: '2026-12-01T09:00:00.000Z',
  archivedAt: null,
};

function qualification(overrides: Partial<QualificationView> = {}): QualificationView {
  return {
    id: QUALIFICATION,
    type: { id: TYPE, code: HOT.code, labels: HOT.labels },
    obtainedOn: '2026-03-10',
    expiresOn: '2027-03-10',
    status: 'ACTIVE',
    state: 'VALID',
    withdrawnAt: null,
    withdrawnBy: null,
    withdrawalReason: null,
    trainingSessionId: null,
    proof: null,
    version: 1,
    createdAt: '2026-03-10T09:00:00.000Z',
    createdBy: USER,
    availableActions: ['withdraw'],
    canAttachProof: true,
    ...overrides,
  };
}

const PERSON_SUMMARY = {
  id: PERSON,
  number: 'PER-0001',
  lastName: 'DÉMO MOUSSAVOU',
  firstName: 'Jean',
  site: { id: SITE, name: 'DÉMO Terminal', timeZone: 'Africa/Brazzaville' },
  archived: false,
};

function qualifications(overrides: Partial<PersonQualifications> = {}): PersonQualifications {
  return {
    person: PERSON_SUMMARY,
    today: '2026-12-06',
    fitToday: true,
    items: [qualification()],
    canGrant: true,
    ...overrides,
  };
}

function fitness(overrides: Partial<PersonFitness> = {}): PersonFitness {
  const record = {
    id: '0193a000-0000-7000-8000-000000000a01',
    status: 'FIT_WITH_RESTRICTIONS' as const,
    assessedOn: '2026-11-02',
    validUntil: '2027-11-01',
    recordedAt: '2026-11-02T09:00:00.000Z',
    recordedBy: USER,
  };
  return {
    person: PERSON_SUMMARY,
    today: '2026-12-06',
    current: record,
    fitToday: true,
    history: [record],
    canRecord: true,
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
    [`GET /people/${PERSON}`]: () => jsonResponse(PERSON_VIEW),
    [`GET /people/${PERSON}/qualifications`]: () => jsonResponse(qualifications()),
    [`GET /people/${PERSON}/fitness`]: () => jsonResponse(fitness()),
    'GET /qualification-types': () => jsonResponse({ items: [HOT], canManage: false }),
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

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const GRANTOR = scopedIdentity([
  PERMISSIONS.PEOPLE_READ,
  PERMISSIONS.QUALIFICATION_READ,
  PERMISSIONS.QUALIFICATION_MANAGE,
]);

describe('qualifications of a person', () => {
  it('shows each qualification with its state and only whether the person is fit today', async () => {
    const calls = stubApi({
      [`GET /people/${PERSON}/qualifications`]: () =>
        jsonResponse(
          qualifications({
            canGrant: false,
            items: [qualification({ availableActions: [], canAttachProof: false })],
          }),
        ),
    });
    renderApp(`/people/${PERSON}`, {
      status: 'authenticated',
      identity: scopedIdentity([PERMISSIONS.PEOPLE_READ, PERMISSIONS.QUALIFICATION_READ]),
    });

    const section = (await screen.findByRole('heading', { name: q.title })).closest(
      'section',
    ) as HTMLElement;
    expect(await within(section).findByText('DÉMO Travail à chaud')).toBeInTheDocument();
    expect(within(section).getByText(q.states.VALID)).toBeInTheDocument();
    expect(within(section).getByText(q.fitToday)).toBeInTheDocument();
    // The status itself is not there, nor the fitness section, nor anything to grant.
    expect(screen.queryByText(f.statuses.FIT_WITH_RESTRICTIONS, { exact: false })).toBeNull();
    expect(screen.queryByRole('heading', { name: f.title })).toBeNull();
    expect(within(section).queryByRole('button', { name: q.grant })).toBeNull();
    expect(within(section).queryByRole('button', { name: q.withdraw })).toBeNull();
    expect(calls.some((call) => call.call.endsWith('/fitness'))).toBe(false);
  });

  it('names the training session that delivered a qualification', async () => {
    const SESSION = '0193a000-0000-7000-8000-000000000901';
    stubApi({
      [`GET /people/${PERSON}/qualifications`]: () =>
        jsonResponse(
          qualifications({
            canGrant: false,
            items: [
              qualification({
                availableActions: [],
                canAttachProof: false,
                trainingSessionId: SESSION,
              }),
            ],
          }),
        ),
    });
    renderApp(`/people/${PERSON}`, {
      status: 'authenticated',
      identity: scopedIdentity([
        PERMISSIONS.PEOPLE_READ,
        PERMISSIONS.QUALIFICATION_READ,
        PERMISSIONS.TRAINING_READ,
      ]),
    });
    expect(await screen.findByText(q.fromTraining, { exact: false })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: q.openTraining })).toHaveAttribute(
      'href',
      `/training-sessions/${SESSION}`,
    );
  });

  it('grants a qualification with the day obtained, the end left to the type', async () => {
    const calls = stubApi({
      [`GET /people/${PERSON}/qualifications`]: () => jsonResponse(qualifications({ items: [] })),
      [`POST /people/${PERSON}/qualifications`]: () => jsonResponse(qualification(), 201),
    });
    const { user } = renderApp(`/people/${PERSON}`, { status: 'authenticated', identity: GRANTOR });

    await screen.findByText(q.none);
    await screen.findByRole('option', { name: 'DÉMO Travail à chaud' });
    await user.selectOptions(screen.getByLabelText(q.fields.type), TYPE);
    await user.click(screen.getByRole('button', { name: q.grant }));
    expect(await screen.findByText(q.grantInvalid)).toBeInTheDocument();
    expect(calls.some((call) => call.call === `POST /people/${PERSON}/qualifications`)).toBe(false);

    await user.type(screen.getByLabelText(q.fields.obtainedOn), '2026-03-10');
    await user.click(screen.getByRole('button', { name: q.grant }));
    await waitFor(() =>
      expect(calls.some((call) => call.call === `POST /people/${PERSON}/qualifications`)).toBe(
        true,
      ),
    );
    const post = calls.find((call) => call.call === `POST /people/${PERSON}/qualifications`);
    expect(post?.idempotencyKey).toBeTruthy();
    expect(post?.body).toEqual({ id: expect.any(String), typeId: TYPE, obtainedOn: '2026-03-10' });
  });

  it('withdraws only with a reason', async () => {
    const calls = stubApi({
      [`POST /people/${PERSON}/qualifications/${QUALIFICATION}/transitions`]: () =>
        jsonResponse(
          qualification({
            status: 'WITHDRAWN',
            state: 'WITHDRAWN',
            withdrawalReason: 'DÉMO motif',
            availableActions: [],
            version: 2,
          }),
        ),
    });
    const { user } = renderApp(`/people/${PERSON}`, { status: 'authenticated', identity: GRANTOR });

    await user.click(await screen.findByRole('button', { name: q.withdraw }));
    await user.click(screen.getByRole('button', { name: q.confirmWithdraw }));
    expect(await screen.findByText(q.errors.reason_required)).toBeInTheDocument();
    await user.type(
      screen.getByLabelText(q.fields.reason.replace('{{type}}', 'DÉMO Travail à chaud'), {
        exact: false,
      }),
      'DÉMO motif',
    );
    await user.click(screen.getByRole('button', { name: q.confirmWithdraw }));
    await waitFor(() =>
      expect(
        calls.find((call) => call.call.endsWith(`${QUALIFICATION}/transitions`))?.body,
      ).toEqual({ action: 'withdraw', version: 1, reason: 'DÉMO motif' }),
    );
  });
});

describe('fitness of a person', () => {
  it('shows the status to a holder of fitness:read and records an unfit status without end', async () => {
    const calls = stubApi({
      [`POST /people/${PERSON}/fitness`]: () =>
        jsonResponse(fitness({ fitToday: false, current: null }), 201),
    });
    const { user } = renderApp(`/people/${PERSON}`, {
      status: 'authenticated',
      identity: scopedIdentity([
        PERMISSIONS.PEOPLE_READ,
        PERMISSIONS.FITNESS_READ,
        PERMISSIONS.FITNESS_MANAGE,
      ]),
    });

    const section = (await screen.findByRole('heading', { name: f.title })).closest(
      'section',
    ) as HTMLElement;
    expect(await within(section).findAllByText(/Apte avec restrictions jusqu’au/)).not.toHaveLength(
      0,
    );
    expect(within(section).getByText(f.noMedicalData)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: q.title })).toBeNull();

    await user.selectOptions(within(section).getByLabelText(f.fields.status), 'UNFIT');
    expect(within(section).queryByLabelText(f.fields.validUntil)).toBeNull();
    await user.type(within(section).getByLabelText(f.fields.assessedOn), '2026-12-01');
    await user.click(within(section).getByRole('button', { name: f.record }));
    expect(await screen.findByText(f.recorded)).toBeInTheDocument();
    expect(calls.find((call) => call.call === `POST /people/${PERSON}/fitness`)?.body).toEqual({
      id: expect.any(String),
      status: 'UNFIT',
      assessedOn: '2026-12-01',
    });
  });

  it('hides the section when the person is outside the fitness scope', async () => {
    stubApi({
      [`GET /people/${PERSON}/fitness`]: () =>
        jsonResponse({ code: 'NOT_FOUND', message: 'Person not found', requestId: 'r' }, 404),
    });
    renderApp(`/people/${PERSON}`, {
      status: 'authenticated',
      identity: scopedIdentity([PERMISSIONS.PEOPLE_READ, PERMISSIONS.FITNESS_READ]),
    });
    await screen.findByText(fr.people.readOnly);
    await waitFor(() => expect(screen.queryByRole('heading', { name: f.title })).toBeNull());
    expect(screen.queryByText(fr.errors.codes.NOT_FOUND)).toBeNull();
  });
});

describe('qualification types', () => {
  const MANAGER = identityWith([PERMISSIONS.QUALIFICATION_TYPE_MANAGE]);

  it('creates a type with both labels, the code in upper case', async () => {
    const calls = stubApi({
      'GET /qualification-types': () => jsonResponse({ items: [HOT], canManage: true }),
      'POST /qualification-types': () =>
        jsonResponse({ ...HOT, id: TYPE.replace('801', '802'), code: 'CONFINED_SPACE' }, 201),
    });
    const { user } = renderApp('/qualification-types', {
      status: 'authenticated',
      identity: MANAGER,
    });

    const row = (await screen.findByText('HOT_WORK')).closest('tr') as HTMLElement;
    expect(within(row).getByText('12 mois')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: fr.nav.qualificationTypes })).toBeInTheDocument();
    await user.type(screen.getByLabelText(q.types.fields.code, { exact: false }), 'confined_space');
    await user.click(screen.getByRole('button', { name: q.types.create }));
    expect(await screen.findByText(q.types.invalid)).toBeInTheDocument();
    await user.type(
      screen.getByLabelText(q.types.fields.labelFr, { exact: false }),
      'DÉMO Espace confiné',
    );
    await user.type(
      screen.getByLabelText(q.types.fields.labelEn, { exact: false }),
      'DEMO Confined space',
    );
    await user.type(screen.getByLabelText(q.types.fields.months, { exact: false }), '36');
    await user.click(screen.getByRole('button', { name: q.types.create }));
    expect(await screen.findByText('Type CONFINED_SPACE créé.')).toBeInTheDocument();
    expect(calls.find((call) => call.call === 'POST /qualification-types')?.body).toEqual({
      id: expect.any(String),
      code: 'CONFINED_SPACE',
      labels: { fr: 'DÉMO Espace confiné', en: 'DEMO Confined space' },
      defaultValidityMonths: 36,
    });
  });

  it('edits a type with the version read, its code locked', async () => {
    const calls = stubApi({
      'GET /qualification-types': () => jsonResponse({ items: [HOT], canManage: true }),
      [`PATCH /qualification-types/${TYPE}`]: () =>
        jsonResponse({ ...HOT, defaultValidityMonths: null, version: 2 }),
    });
    const { user } = renderApp('/qualification-types', {
      status: 'authenticated',
      identity: MANAGER,
    });

    await user.click(await screen.findByRole('button', { name: 'Modifier HOT_WORK' }));
    expect(screen.getByLabelText(q.types.fields.code, { exact: false })).toBeDisabled();
    await user.clear(screen.getByLabelText(q.types.fields.months, { exact: false }));
    await user.click(screen.getByRole('button', { name: q.types.save }));
    expect(await screen.findByText('Type HOT_WORK enregistré.')).toBeInTheDocument();
    expect(calls.find((call) => call.call === `PATCH /qualification-types/${TYPE}`)?.body).toEqual({
      version: 1,
      labels: HOT.labels,
      defaultValidityMonths: null,
    });
  });
});
