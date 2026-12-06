import {
  PERMISSIONS,
  type TrainingCourseView,
  type TrainingParticipantView,
  type TrainingSessionSummary,
  type TrainingSessionView,
} from '@qhse/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { browser } from '../../lib/browser';
import { identityWith, jsonResponse, renderApp, scopedIdentity } from '../../test/render-app';

const fr = translations.fr;
const tr = fr.trainings;
const SESSION = '0193a000-0000-7000-8000-000000000901';
const COURSE = '0193a000-0000-7000-8000-000000000911';
const TYPE = '0193a000-0000-7000-8000-000000000921';
const SITE = '0193a000-0000-7000-8000-0000000000e1';
const PARTICIPANT = '0193a000-0000-7000-8000-000000000931';
const PERSON = '0193a000-0000-7000-8000-000000000941';
const CANDIDATE = '0193a000-0000-7000-8000-000000000942';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ME = { id: '0193a000-0000-7000-8000-000000000011', email: 'demo.qhse@example.test' };

const DJENO = {
  id: SITE,
  name: 'DÉMO Terminal Djeno',
  companyName: 'DÉMO Société',
  timeZone: 'Africa/Brazzaville',
};
const HOT_WORK = {
  id: TYPE,
  code: 'HOT_WORK',
  labels: { fr: 'DÉMO Travail à chaud', en: 'DEMO Hot work' },
  defaultValidityMonths: 24,
  archived: false,
};

function course(overrides: Partial<TrainingCourseView> = {}): TrainingCourseView {
  return {
    id: COURSE,
    code: 'HOT_WORK_BASICS',
    labels: { fr: 'DÉMO Travail à chaud — bases', en: 'DEMO Hot work basics' },
    qualificationType: HOT_WORK,
    validityMonths: 12,
    version: 1,
    createdAt: '2026-12-01T09:00:00.000Z',
    archivedAt: null,
    ...overrides,
  };
}

function participant(overrides: Partial<TrainingParticipantView> = {}): TrainingParticipantView {
  return {
    id: PARTICIPANT,
    person: {
      id: PERSON,
      number: 'INT-0001',
      lastName: 'DÉMO MOUKALA',
      firstName: 'Alain',
      archived: false,
    },
    attendance: null,
    result: null,
    qualificationId: null,
    version: 1,
    canDownloadAttestation: false,
    ...overrides,
  };
}

const SUMMARY: TrainingSessionSummary = {
  id: SESSION,
  number: 'FOR-0001',
  course: { id: COURSE, code: 'HOT_WORK_BASICS', labels: course().labels },
  site: DJENO,
  startsOn: '2026-12-03',
  endsOn: '2026-12-04',
  trainer: 'DÉMO Organisme',
  status: 'PLANNED',
  participantCount: 1,
};

function session(overrides: Partial<TrainingSessionView> = {}): TrainingSessionView {
  return {
    ...SUMMARY,
    courseDetail: course(),
    today: '2026-12-06',
    participants: [participant()],
    candidates: [{ id: CANDIDATE, number: 'INT-0002', lastName: 'DÉMO NGOMA', firstName: 'Brice' }],
    blockers: ['attendance_missing'],
    validatedAt: null,
    validatedBy: null,
    cancelledAt: null,
    cancelledBy: null,
    cancellationReason: null,
    createdAt: '2026-12-01T09:00:00.000Z',
    createdBy: ME,
    version: 3,
    availableActions: ['cancel'],
    canEdit: true,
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
    'GET /training-courses': () => jsonResponse({ items: [course()], canManage: true }),
    'GET /qualification-types': () =>
      jsonResponse({
        items: [
          {
            ...HOT_WORK,
            defaultValidityMonths: 24,
            version: 1,
            createdAt: '2026-12-01T09:00:00.000Z',
            archivedAt: null,
          },
        ],
      }),
    'GET /training-sessions': () => page([SUMMARY]),
    'GET /training-sessions/options': () => jsonResponse({ sites: [DJENO], courses: [course()] }),
    [`GET /training-sessions/${SESSION}`]: () => jsonResponse(session()),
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

const COURSE_MANAGER = identityWith([
  PERMISSIONS.TRAINING_COURSE_MANAGE,
  PERMISSIONS.QUALIFICATION_TYPE_MANAGE,
]);
const MANAGER = identityWith([
  PERMISSIONS.TRAINING_READ,
  PERMISSIONS.TRAINING_MANAGE,
  PERMISSIONS.TRAINING_VALIDATE,
]);
const READER = scopedIdentity([PERMISSIONS.TRAINING_READ]);
const PATH = `/training-sessions/${SESSION}`;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('training catalogue', () => {
  it('lists the courses and creates one that delivers a qualification', async () => {
    const calls = stubApi({
      'POST /training-courses': (call) =>
        jsonResponse(course({ id: (call.body as { id: string }).id, code: 'H2S_AWARENESS' }), 201),
    });
    const { user } = renderApp('/training-courses', {
      status: 'authenticated',
      identity: COURSE_MANAGER,
    });

    const row = (await screen.findByText('HOT_WORK_BASICS')).closest('tr') as HTMLElement;
    expect(row).toHaveTextContent('DÉMO Travail à chaud — bases');
    expect(row).toHaveTextContent('DÉMO Travail à chaud (12 mois)');
    expect(screen.getByRole('link', { name: fr.nav.trainingCourses })).toBeInTheDocument();

    const months = screen.getByLabelText(tr.courses.fields.months);
    expect(months).toBeDisabled();
    await user.type(screen.getByLabelText(new RegExp(tr.courses.fields.code)), 'h2s_awareness');
    await user.type(screen.getByLabelText(new RegExp(tr.courses.fields.labelFr)), 'DÉMO H2S');
    await user.type(screen.getByLabelText(new RegExp(tr.courses.fields.labelEn)), 'DEMO H2S');
    await user.selectOptions(screen.getByLabelText(tr.courses.fields.type), TYPE);
    await user.type(months, '6');
    await user.click(screen.getByRole('button', { name: tr.courses.create }));

    expect(await screen.findByText('Formation H2S_AWARENESS créée.')).toBeInTheDocument();
    const post = calls.find((call) => call.call === 'POST /training-courses');
    expect(post?.body).toEqual({
      id: expect.stringMatching(UUID),
      code: 'H2S_AWARENESS',
      labels: { fr: 'DÉMO H2S', en: 'DEMO H2S' },
      qualificationTypeId: TYPE,
      validityMonths: 6,
    });
    expect(post?.idempotencyKey).toBeTruthy();
  });

  it('shows the catalogue read-only to whoever does not configure it', async () => {
    stubApi({
      'GET /training-courses': () => jsonResponse({ items: [course()], canManage: false }),
    });
    renderApp('/training-courses', { status: 'authenticated', identity: COURSE_MANAGER });
    expect(await screen.findByText('HOT_WORK_BASICS')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: tr.courses.create })).toBeNull();
    expect(screen.queryByRole('button', { name: /Archiver/ })).toBeNull();
  });
});

describe('training sessions', () => {
  it('lists the sessions; a reader does not plan', async () => {
    stubApi();
    renderApp('/training-sessions', { status: 'authenticated', identity: READER });
    const row = (await screen.findByRole('link', { name: 'FOR-0001' })).closest(
      'tr',
    ) as HTMLElement;
    expect(row).toHaveTextContent('HOT_WORK_BASICS — DÉMO Travail à chaud — bases');
    expect(row).toHaveTextContent('DÉMO Terminal Djeno');
    expect(row).toHaveTextContent('Du 03/12/2026 au 04/12/2026');
    expect(within(row).getByText(tr.statuses.PLANNED)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: fr.nav.trainingSessions })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: tr.plan.open })).toBeNull();
  });

  it('plans a session and opens it', async () => {
    const calls = stubApi({
      'POST /training-sessions': () => jsonResponse(session({ participants: [] }), 201),
    });
    const { user } = renderApp('/training-sessions', {
      status: 'authenticated',
      identity: MANAGER,
    });
    await user.click(await screen.findByRole('button', { name: tr.plan.open }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: tr.plan.confirm }));
    expect(within(dialog).getAllByText(tr.fields.required).length).toBeGreaterThan(0);

    await waitFor(() => expect(within(dialog).getByLabelText(tr.fields.course)).toBeEnabled());
    await user.selectOptions(within(dialog).getByLabelText(tr.fields.course), COURSE);
    await user.selectOptions(within(dialog).getByLabelText(tr.fields.site), SITE);
    await user.type(within(dialog).getByLabelText(new RegExp(tr.fields.startsOn)), '2026-12-10');
    await user.type(within(dialog).getByLabelText(tr.fields.endsOn), '2026-12-11');
    await user.type(within(dialog).getByLabelText(new RegExp(tr.fields.trainer)), 'DÉMO Formateur');
    await user.click(within(dialog).getByRole('button', { name: tr.plan.confirm }));

    expect(
      await screen.findByRole('heading', {
        name: 'Session FOR-0001 — DÉMO Travail à chaud — bases',
      }),
    ).toBeInTheDocument();
    expect(calls.find((call) => call.call === 'POST /training-sessions')?.body).toEqual({
      id: expect.stringMatching(UUID),
      courseId: COURSE,
      siteId: SITE,
      startsOn: '2026-12-10',
      endsOn: '2026-12-11',
      trainer: 'DÉMO Formateur',
    });
  });
});

describe('training session page', () => {
  it('records attendance and results, registers and removes participants', async () => {
    const calls = stubApi({
      [`PATCH /training-sessions/${SESSION}/participants/${PARTICIPANT}`]: (call) => {
        const body = call.body as { attendance: 'PRESENT' | null; result: null };
        return jsonResponse(
          session({
            version: 4,
            participants: [participant({ attendance: body.attendance, version: 2 })],
            blockers: ['result_missing'],
          }),
        );
      },
      [`POST /training-sessions/${SESSION}/participants`]: () =>
        jsonResponse(
          session({
            version: 5,
            participants: [
              participant({ attendance: 'PRESENT', version: 2 }),
              participant({
                id: '0193a000-0000-7000-8000-000000000932',
                person: {
                  id: CANDIDATE,
                  number: 'INT-0002',
                  lastName: 'DÉMO NGOMA',
                  firstName: 'Brice',
                  archived: false,
                },
              }),
            ],
            candidates: [],
          }),
          201,
        ),
      [`POST /training-sessions/${SESSION}/participants/${PARTICIPANT}/remove`]: () =>
        jsonResponse(session({ version: 6, participants: [], blockers: ['no_participant'] })),
    });
    const { user } = renderApp(PATH, { status: 'authenticated', identity: MANAGER });

    expect(await screen.findByText(tr.blockers.attendance_missing)).toBeInTheDocument();
    expect(screen.getByText('DÉMO Travail à chaud (12 mois)')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: tr.actions.validate.label })).toBeNull();
    const name = 'DÉMO MOUKALA Alain (INT-0001)';
    await user.selectOptions(screen.getByLabelText(`Présence de ${name}`), 'PRESENT');
    await waitFor(() =>
      expect(calls.find((call) => call.call.startsWith('PATCH /training-sessions'))?.body).toEqual({
        version: 1,
        attendance: 'PRESENT',
        result: null,
      }),
    );
    expect(await screen.findByLabelText(`Résultat de ${name}`)).toBeInTheDocument();
    expect(await screen.findByText(tr.blockers.result_missing)).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(tr.participants.add), CANDIDATE);
    await user.click(screen.getByRole('button', { name: tr.participants.addConfirm }));
    expect(await screen.findByText('DÉMO NGOMA Brice (INT-0002)')).toBeInTheDocument();
    expect(
      calls.find((call) => call.call === `POST /training-sessions/${SESSION}/participants`)?.body,
    ).toEqual({ id: expect.stringMatching(UUID), personId: CANDIDATE });

    await user.click(screen.getByRole('button', { name: `Retirer ${name}` }));
    expect(await screen.findByText(tr.participants.empty)).toBeInTheDocument();
    expect(calls.find((call) => call.call.endsWith(`${PARTICIPANT}/remove`))?.body).toEqual({
      version: 2,
    });
  });

  it('validates a session once nothing blocks it', async () => {
    const calls = stubApi({
      [`GET /training-sessions/${SESSION}`]: () =>
        jsonResponse(
          session({
            participants: [participant({ attendance: 'PRESENT', result: 'PASSED' })],
            blockers: [],
            availableActions: ['validate', 'cancel'],
          }),
        ),
      [`POST /training-sessions/${SESSION}/transitions`]: () =>
        jsonResponse(
          session({
            status: 'VALIDATED',
            version: 4,
            canEdit: false,
            candidates: [],
            blockers: [],
            availableActions: [],
            validatedAt: '2026-12-06T10:00:00.000Z',
            validatedBy: ME,
            participants: [
              participant({
                attendance: 'PRESENT',
                result: 'PASSED',
                qualificationId: '0193a000-0000-7000-8000-000000000951',
                canDownloadAttestation: true,
              }),
            ],
          }),
        ),
    });
    const { user } = renderApp(PATH, { status: 'authenticated', identity: MANAGER });
    await user.click(await screen.findByRole('button', { name: tr.actions.validate.label }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: tr.actions.validate.confirm }));

    expect(await screen.findByText(tr.participants.granted)).toBeInTheDocument();
    expect(screen.getAllByText(tr.statuses.VALIDATED).length).toBeGreaterThan(0);
    expect(screen.queryByLabelText(tr.participants.add)).toBeNull();
    expect(calls.find((call) => call.call.endsWith('/transitions'))?.body).toEqual({
      action: 'validate',
      version: 3,
    });
  });

  it('cancels a session only with a reason', async () => {
    const calls = stubApi({
      [`POST /training-sessions/${SESSION}/transitions`]: () =>
        apiError(409, 'CONFLICT', 'stale_version'),
    });
    const { user } = renderApp(PATH, { status: 'authenticated', identity: MANAGER });
    await user.click(await screen.findByRole('button', { name: tr.actions.cancel.label }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: tr.actions.cancel.confirm }));
    expect(within(dialog).getByText(tr.actions.reasonMissing)).toBeInTheDocument();
    expect(calls.some((call) => call.call.endsWith('/transitions'))).toBe(false);

    await user.type(within(dialog).getByLabelText(tr.actions.reason), 'DÉMO report');
    await user.click(within(dialog).getByRole('button', { name: tr.actions.cancel.confirm }));
    expect(await within(dialog).findByText(tr.errors.stale_version)).toBeInTheDocument();
    expect(calls.find((call) => call.call.endsWith('/transitions'))?.body).toEqual({
      action: 'cancel',
      version: 3,
      reason: 'DÉMO report',
    });
  });

  it('downloads the attestation of a participant who passed', async () => {
    const calls = stubApi({
      [`GET /training-sessions/${SESSION}`]: () =>
        jsonResponse(
          session({
            status: 'VALIDATED',
            canEdit: false,
            candidates: [],
            blockers: [],
            availableActions: [],
            participants: [
              participant({
                attendance: 'PRESENT',
                result: 'PASSED',
                canDownloadAttestation: true,
              }),
            ],
          }),
        ),
      [`GET /training-sessions/${SESSION}/participants/${PARTICIPANT}/attestation`]: () =>
        new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]), {
          headers: {
            'Content-Type': 'application/pdf',
            'Content-Disposition': 'attachment; filename="attestation-FOR-0001-INT-0001.pdf"',
          },
        }),
    });
    const saved = vi.spyOn(browser, 'save').mockImplementation(() => undefined);
    const { user } = renderApp(PATH, { status: 'authenticated', identity: READER });
    expect(screen.queryByRole('button', { name: tr.actions.cancel.label })).toBeNull();
    await user.click(
      await screen.findByRole('button', {
        name: 'Attestation de DÉMO MOUKALA Alain (INT-0001)',
      }),
    );
    expect(
      await screen.findByText('Fichier « attestation-FOR-0001-INT-0001.pdf » téléchargé.'),
    ).toBeInTheDocument();
    expect(saved.mock.calls[0]?.[1]).toBe('attestation-FOR-0001-INT-0001.pdf');
    expect(calls.find((call) => call.call.endsWith('/attestation'))?.query).toBe('?locale=fr');
  });
});
