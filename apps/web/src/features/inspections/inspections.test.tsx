import {
  type ChecklistDefinition,
  type InspectionAnswerView,
  type InspectionPhotoList,
  type InspectionPhotoView,
  type InspectionSummary,
  type InspectionView,
  PERMISSIONS,
} from '@qhse/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { FakeXhr } from '../../test/fake-xhr';
import {
  identityWith,
  jsonResponse,
  renderApp,
  scopedIdentity,
  TEST_IDENTITY,
} from '../../test/render-app';

// The browser's image codec is absent from jsdom: a photo is "reduced" to 1 000 bytes.
vi.mock('../../lib/images/prepare-image', async (original) => ({
  ...(await original<typeof import('../../lib/images/prepare-image')>()),
  prepareImage: vi.fn(async (file: File) => ({
    file: new File([new Uint8Array(1000)], 'IMG_0001.jpg', { type: 'image/jpeg' }),
    originalSize: file.size,
    compressed: true,
  })),
}));

const fr = translations.fr;
const ins = fr.inspections;
const ID = '0193a000-0000-7000-8000-000000000701';
const SITE = '0193a000-0000-7000-8000-0000000000e1';
const TEMPLATE = '0193a000-0000-7000-8000-000000000501';
const VERSION = '0193a000-0000-7000-8000-000000000503';
const SECTION_A = '0193a000-0000-7000-8000-000000000511';
const SECTION_B = '0193a000-0000-7000-8000-000000000512';
const POINT_1 = '0193a000-0000-7000-8000-000000000521';
const POINT_2 = '0193a000-0000-7000-8000-000000000522';
const POINT_3 = '0193a000-0000-7000-8000-000000000523';
const FINDING = '0193a000-0000-7000-8000-000000000731';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ME = { id: TEST_IDENTITY.user.id, email: TEST_IDENTITY.user.email };
const OTHER = { id: '0193a000-0000-7000-8000-000000000012', email: 'demo.other@example.test' };

const DJENO = {
  id: SITE,
  name: 'DÉMO Terminal Djeno',
  companyName: 'DÉMO Société',
  timeZone: 'Africa/Brazzaville',
};
const TEMPLATE_REF = {
  id: TEMPLATE,
  number: 'CHK-0001',
  title: { fr: 'DÉMO Inspection du poste', en: 'DEMO Workstation inspection' },
};

const DEFINITION: ChecklistDefinition = {
  sections: [
    {
      id: SECTION_A,
      labels: { fr: 'DÉMO Accès', en: 'DEMO Access' },
      points: [
        {
          id: POINT_1,
          labels: { fr: 'DÉMO Balisage en place', en: 'DEMO Barriers in place' },
          response: { type: 'CONFORMITY' },
          required: true,
          photoRequired: false,
        },
        {
          id: POINT_2,
          labels: { fr: 'DÉMO Pression extincteur', en: 'DEMO Extinguisher pressure' },
          response: { type: 'NUMBER', unit: 'bar', min: 0, max: 20 },
          required: true,
          photoRequired: true,
        },
      ],
    },
    {
      id: SECTION_B,
      labels: { fr: 'DÉMO Observations', en: 'DEMO Remarks' },
      points: [
        {
          id: POINT_3,
          labels: { fr: 'DÉMO Remarque', en: 'DEMO Remark' },
          response: { type: 'TEXT' },
          required: false,
          photoRequired: false,
        },
      ],
    },
  ],
};

function answer(
  pointId: string,
  value: InspectionAnswerView['answer'],
  overrides: Partial<InspectionAnswerView> = {},
): InspectionAnswerView {
  return {
    pointId,
    answer: value,
    comment: null,
    outOfRange: false,
    version: 1,
    answeredAt: '2026-12-04T08:00:00.000Z',
    answeredBy: ME,
    ...overrides,
  };
}

function inspection(overrides: Partial<InspectionView> = {}): InspectionView {
  return {
    id: ID,
    number: 'INS-0001',
    status: 'IN_PROGRESS',
    site: DJENO,
    template: TEMPLATE_REF,
    inspector: ME,
    plannedDate: '2026-12-04',
    overdue: false,
    findings: 0,
    updatedAt: '2026-12-04T08:00:00.000Z',
    version: 2,
    createdAt: '2026-12-01T09:00:00.000Z',
    createdBy: 'demo.qhse@example.test',
    startedAt: '2026-12-04T07:30:00.000Z',
    completedAt: null,
    closedAt: null,
    cancelledAt: null,
    checklist: { versionId: VERSION, versionNumber: 1, definition: DEFINITION },
    answers: [],
    blockers: [
      { kind: 'answer', section: 1, point: 1 },
      { kind: 'answer', section: 1, point: 2 },
    ],
    findingList: [],
    availableActions: ['cancel'],
    canAnswer: true,
    canEdit: false,
    ...overrides,
  };
}

function photo(overrides: Partial<InspectionPhotoView> = {}): InspectionPhotoView {
  return {
    id: '0193a000-0000-7000-8000-000000000741',
    pointId: POINT_2,
    originalSizeBytes: 4_200_000,
    file: {
      id: '0193a000-0000-7000-8000-000000000751',
      originalName: 'IMG_0001.jpg',
      mediaType: 'image/jpeg',
      sizeBytes: 1000,
      sha256: 'a'.repeat(64),
      scanStatus: 'NOT_SCANNED',
    },
    createdBy: ME,
    createdAt: '2026-12-04T08:10:00.000Z',
    archivedAt: null,
    canRemove: true,
    ...overrides,
  };
}

const SUMMARY: InspectionSummary = {
  id: ID,
  number: 'INS-0001',
  status: 'PLANNED',
  site: DJENO,
  template: TEMPLATE_REF,
  inspector: ME,
  plannedDate: '2026-12-03',
  overdue: true,
  findings: 0,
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
const photoList = (items: InspectionPhotoView[], canAdd = true): InspectionPhotoList => ({
  items,
  canAdd,
  limit: 100,
});

function stubApi(overrides: Record<string, Handler> = {}) {
  const calls: Call[] = [];
  const handlers: Record<string, Handler> = {
    'GET /inspections': () => page([SUMMARY]),
    [`GET /inspections/${ID}`]: () => jsonResponse(inspection()),
    [`GET /inspections/${ID}/history`]: () => jsonResponse([]),
    [`GET /inspections/${ID}/photos`]: () => jsonResponse(photoList([])),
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
  PERMISSIONS.INSPECTION_READ,
  PERMISSIONS.INSPECTION_MANAGE,
  PERMISSIONS.INSPECTION_PERFORM,
  PERMISSIONS.CAPA_READ,
  PERMISSIONS.CAPA_MANAGE,
]);
const INSPECTOR = scopedIdentity([PERMISSIONS.INSPECTION_READ, PERMISSIONS.INSPECTION_PERFORM]);
const PATH = `/inspections/${ID}`;

beforeEach(() => {
  FakeXhr.attempts = [];
  vi.stubGlobal('XMLHttpRequest', FakeXhr);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('inspection list', () => {
  it('shows each inspection, late ones marked, and filters', async () => {
    const calls = stubApi();
    const { user } = renderApp('/inspections', { status: 'authenticated', identity: INSPECTOR });

    const row = (await screen.findByRole('link', { name: 'INS-0001' })).closest(
      'tr',
    ) as HTMLElement;
    expect(row).toHaveTextContent('CHK-0001 — DÉMO Inspection du poste');
    expect(row).toHaveTextContent('DÉMO Terminal Djeno');
    expect(row).toHaveTextContent(ME.email);
    expect(row).toHaveTextContent('03/12/2026');
    expect(within(row).getByText(ins.overdue)).toBeInTheDocument();
    expect(within(row).getByText(ins.statuses.PLANNED)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: fr.nav.inspections })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: ins.plan.open })).toBeNull();

    await user.click(screen.getByLabelText(ins.filters.overdue));
    await user.click(screen.getByLabelText(ins.filters.mine));
    await waitFor(() =>
      expect(
        calls.some(
          (call) => call.query.includes('overdue=true') && call.query.includes('mine=true'),
        ),
      ).toBe(true),
    );
  });

  it('plans an inspection from a published template and opens it', async () => {
    const planned = inspection({
      status: 'PLANNED',
      startedAt: null,
      answers: [],
      blockers: [],
      availableActions: ['start', 'cancel'],
      canAnswer: false,
      canEdit: true,
      version: 1,
    });
    const calls = stubApi({
      'GET /inspections/planning-sites': () => jsonResponse([DJENO]),
      'GET /inspections/planning-options': () =>
        jsonResponse({
          templates: [{ ...TEMPLATE_REF, versionNumber: 1, points: 3 }],
          inspectors: [ME, OTHER],
        }),
      'POST /inspections': () => jsonResponse(planned, 201),
      [`GET /inspections/${ID}`]: () => jsonResponse(planned),
    });
    const { user, router } = renderApp('/inspections', {
      status: 'authenticated',
      identity: MANAGER,
    });

    await user.click(await screen.findByRole('button', { name: ins.plan.open }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: ins.plan.confirm });
    await user.click(confirm);
    expect(within(dialog).getAllByText(ins.fields.required).length).toBeGreaterThan(0);
    expect(calls.some((call) => call.call === 'POST /inspections')).toBe(false);

    await user.selectOptions(await within(dialog).findByLabelText(ins.fields.site), SITE);
    const template = within(dialog).getByLabelText(ins.fields.template);
    await waitFor(() =>
      expect(
        within(template).getByRole('option', {
          name: 'CHK-0001 — DÉMO Inspection du poste (v1, 3 points)',
        }),
      ).toBeInTheDocument(),
    );
    expect(calls.find((call) => call.call === 'GET /inspections/planning-options')?.query).toBe(
      `?siteId=${SITE}`,
    );
    await user.selectOptions(template, TEMPLATE);
    await user.selectOptions(within(dialog).getByLabelText(ins.fields.inspector), OTHER.id);
    await user.type(within(dialog).getByLabelText(ins.fields.plannedDate), '2026-12-10');
    await user.click(confirm);

    await waitFor(() => expect(router.state.location.pathname).toBe(PATH));
    const post = calls.find((call) => call.call === 'POST /inspections');
    expect(post?.idempotencyKey).toBeTruthy();
    expect(post?.body).toEqual({
      id: expect.stringMatching(UUID) as unknown,
      siteId: SITE,
      templateId: TEMPLATE,
      inspectorId: OTHER.id,
      plannedDate: '2026-12-10',
    });
  });
});

describe('inspection page', () => {
  it('previews the checklist of a planned inspection and starts it', async () => {
    const planned = inspection({
      status: 'PLANNED',
      startedAt: null,
      blockers: [],
      availableActions: ['start', 'cancel'],
      canAnswer: false,
      version: 1,
    });
    const calls = stubApi({
      [`GET /inspections/${ID}`]: () => jsonResponse(planned),
      [`POST /inspections/${ID}/transitions`]: () => jsonResponse(inspection()),
    });
    const { user } = renderApp(PATH, { status: 'authenticated', identity: INSPECTOR });

    expect(await screen.findByText(ins.checklist.preview)).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Réponse au point 1.1' })).toBeNull();
    await user.click(screen.getByRole('button', { name: ins.actions.start.label }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: ins.actions.start.confirm }));

    expect(await screen.findByRole('group', { name: 'Réponse au point 1.1' })).toBeVisible();
    expect(calls.find((call) => call.call.endsWith('/transitions'))?.body).toEqual({
      action: 'start',
      version: 1,
    });
    // The photos are read only once the inspection is started.
    await waitFor(() =>
      expect(calls.some((call) => call.call === `GET /inspections/${ID}/photos`)).toBe(true),
    );
  });

  it('saves each answer on its own, with the version read, and keeps it', async () => {
    const calls = stubApi({
      [`PUT /inspections/${ID}/answers/${POINT_1}`]: () =>
        jsonResponse(answer(POINT_1, { type: 'CONFORMITY', value: 'NON_COMPLIANT' })),
      [`PUT /inspections/${ID}/answers/${POINT_2}`]: ({ body }) =>
        jsonResponse(
          answer(POINT_2, (body as { answer: InspectionAnswerView['answer'] }).answer, {
            outOfRange: true,
            comment: 'DÉMO Manomètre dans le rouge',
          }),
        ),
    });
    const { user } = renderApp(PATH, { status: 'authenticated', identity: INSPECTOR });

    const group = () => screen.getByRole('group', { name: 'Réponse au point 1.1' });
    await screen.findByRole('group', { name: 'Réponse au point 1.1' });
    expect(screen.getByText(ins.checklist.hint)).toBeInTheDocument();
    await user.click(within(group()).getByRole('button', { name: ins.conformity.NON_COMPLIANT }));
    await waitFor(() =>
      expect(
        within(group()).getByRole('button', { name: ins.conformity.NON_COMPLIANT }),
      ).toHaveAttribute('aria-pressed', 'true'),
    );

    const value = screen.getByLabelText('Réponse au point 1.2');
    await user.type(value, 'abc');
    await user.click(screen.getByRole('button', { name: 'Enregistrer le point 1.2' }));
    expect(screen.getByText(ins.point.notANumber)).toBeInTheDocument();
    await user.clear(value);
    await user.type(value, '25');
    expect(screen.getByText(ins.point.outOfRange)).toBeInTheDocument();
    await user.type(
      screen.getByLabelText('Commentaire du point 1.2 (facultatif)'),
      'DÉMO Manomètre dans le rouge',
    );
    await user.click(screen.getByRole('button', { name: 'Enregistrer le point 1.2' }));
    await waitFor(() =>
      expect(calls.filter((call) => call.call.startsWith('PUT'))).toHaveLength(2),
    );

    const puts = calls.filter((call) => call.call.startsWith('PUT'));
    expect(puts[0]?.idempotencyKey).toBeTruthy();
    expect(puts[0]?.body).toEqual({
      version: null,
      answer: { type: 'CONFORMITY', value: 'NON_COMPLIANT' },
      comment: '',
    });
    expect(puts[1]?.body).toEqual({
      version: null,
      answer: { type: 'NUMBER', value: 25 },
      comment: 'DÉMO Manomètre dans le rouge',
    });
    // Saved answers update the page in place: the inspection is not read again.
    expect(calls.filter((call) => call.call === `GET /inspections/${ID}`)).toHaveLength(1);
    // Point 1.2 still asks for a photo.
    expect(screen.getByText(ins.point.missingPhoto)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: ins.actions.complete.label })).toBeNull();
  });

  it('reads the inspection again when an answer was saved meanwhile elsewhere', async () => {
    const calls = stubApi({
      [`PUT /inspections/${ID}/answers/${POINT_1}`]: () =>
        apiError(409, 'CONFLICT', 'stale_version'),
    });
    const { user } = renderApp(PATH, { status: 'authenticated', identity: INSPECTOR });

    const group = await screen.findByRole('group', { name: 'Réponse au point 1.1' });
    await user.click(within(group).getByRole('button', { name: ins.conformity.COMPLIANT }));
    expect(await screen.findByText(ins.errors.stale_version)).toBeInTheDocument();
    await waitFor(() =>
      expect(calls.filter((call) => call.call === `GET /inspections/${ID}`)).toHaveLength(2),
    );
  });

  it('adds a photo to a point, reduced, under a client id', async () => {
    let reads = 0;
    const answered = inspection({
      answers: [
        answer(POINT_1, { type: 'CONFORMITY', value: 'COMPLIANT' }),
        answer(POINT_2, { type: 'NUMBER', value: 12 }),
      ],
      blockers: [{ kind: 'photo', section: 1, point: 2 }],
    });
    const calls = stubApi({
      [`GET /inspections/${ID}`]: () => jsonResponse(answered),
      [`GET /inspections/${ID}/photos`]: () => {
        reads += 1;
        return jsonResponse(photoList(reads === 1 ? [] : [photo()]));
      },
    });
    const { user } = renderApp(PATH, { status: 'authenticated', identity: INSPECTOR });

    const point = (
      await screen.findByRole('heading', { name: '1.2 — DÉMO Pression extincteur' })
    ).closest('li') as HTMLElement;
    expect(within(point).getByText(ins.point.missingPhoto)).toBeInTheDocument();
    expect(
      screen.getByText('Il reste 1 élément à compléter avant de terminer l’inspection.'),
    ).toBeInTheDocument();
    const chooser = within(point).getByLabelText('Photo du point 1.2');
    expect(chooser).toHaveAttribute('capture', 'environment');
    await user.upload(
      chooser,
      new File([new Uint8Array(4_200_000)], 'IMG_0001.png', { type: 'image/png' }),
    );

    await waitFor(() => expect(FakeXhr.attempts).toHaveLength(1));
    const attempt = FakeXhr.attempts[0] as FakeXhr;
    expect(attempt.url).toContain(`/api/v1/inspections/${ID}/photos`);
    expect(attempt.form?.get('id')).toMatch(UUID);
    expect(attempt.form?.get('pointId')).toBe(POINT_2);
    expect(attempt.form?.get('originalSize')).toBe('4200000');
    expect((attempt.form?.get('file') as File).name).toBe('IMG_0001.jpg');
    attempt.respond(201, photo());

    expect(
      await within(point).findByRole('button', { name: 'Voir : Photo 1 du point 1.2' }),
    ).toBeInTheDocument();
    expect(within(point).queryByText(ins.point.missingPhoto)).toBeNull();
    // Nothing is missing any more: the inspector may complete.
    expect(
      await screen.findByRole('button', { name: ins.actions.complete.label }),
    ).toBeInTheDocument();
    expect(calls.filter((call) => call.call === `GET /inspections/${ID}/photos`)).toHaveLength(2);
  });

  it('completes, then shows the findings read-only with their actions', async () => {
    const ready = inspection({
      answers: [
        answer(
          POINT_1,
          { type: 'CONFORMITY', value: 'NON_COMPLIANT' },
          { comment: 'DÉMO Ruban absent' },
        ),
        answer(POINT_2, { type: 'NUMBER', value: 12 }),
      ],
      blockers: [],
      availableActions: ['complete', 'cancel'],
    });
    const completed = inspection({
      ...ready,
      status: 'COMPLETED',
      completedAt: '2026-12-04T09:00:00.000Z',
      findings: 1,
      findingList: [
        {
          id: FINDING,
          reference: 'INS-0001-1',
          pointId: POINT_1,
          section: 1,
          point: 1,
          labels: DEFINITION.sections[0]!.points[0]!.labels,
          comment: 'DÉMO Ruban absent',
        },
      ],
      availableActions: ['close'],
      canAnswer: false,
      version: 3,
    });
    const calls = stubApi({
      [`GET /inspections/${ID}`]: () => jsonResponse(ready),
      [`GET /inspections/${ID}/photos`]: () => jsonResponse(photoList([photo()])),
      [`POST /inspections/${ID}/transitions`]: () => jsonResponse(completed),
    });
    const { user } = renderApp(PATH, { status: 'authenticated', identity: MANAGER });

    await user.click(await screen.findByRole('button', { name: ins.actions.complete.label }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: ins.actions.complete.confirm }));

    expect(await screen.findByText('INS-0001-1')).toBeInTheDocument();
    expect(screen.getByText('Point 1.1 — DÉMO Balisage en place')).toBeInTheDocument();
    expect(calls.find((call) => call.call.endsWith('/transitions'))?.body).toEqual({
      action: 'complete',
      version: 2,
    });
    // Read-only: no answer buttons, no photo chooser, the saved answers shown.
    expect(screen.queryByRole('group', { name: 'Réponse au point 1.1' })).toBeNull();
    expect(screen.queryByLabelText('Photo du point 1.2')).toBeNull();
    expect(screen.getAllByText(ins.conformity.NON_COMPLIANT).length).toBeGreaterThan(0);

    const actions = await screen.findByRole('region', {
      name: 'Actions du constat INS-0001-1',
    });
    expect(await within(actions).findByText(ins.findings.noActions)).toBeInTheDocument();
    expect(within(actions).getByRole('link', { name: ins.findings.createAction })).toHaveAttribute(
      'href',
      `/capa/new?inspectionId=${ID}&findingId=${FINDING}`,
    );
    const source = calls.find((call) => call.call === 'GET /capa')?.query ?? '';
    expect(source).toContain('sourceType=INSPECTION_FINDING');
    expect(source).toContain(`sourceId=${FINDING}`);
  });

  it('cancels with a reason only', async () => {
    const calls = stubApi({
      [`POST /inspections/${ID}/transitions`]: () =>
        jsonResponse(
          inspection({
            status: 'CANCELLED',
            cancelledAt: '2026-12-04T09:00:00.000Z',
            availableActions: [],
            canAnswer: false,
            version: 3,
          }),
        ),
    });
    const { user } = renderApp(PATH, { status: 'authenticated', identity: MANAGER });

    await user.click(await screen.findByRole('button', { name: ins.actions.cancel.label }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: ins.actions.cancel.confirm });
    await user.click(confirm);
    expect(within(dialog).getByText(ins.actions.reasonMissing)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(ins.actions.reason), 'DÉMO Arrêt de l’unité');
    await user.click(confirm);

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getAllByText(ins.statuses.CANCELLED).length).toBeGreaterThan(0);
    expect(calls.find((call) => call.call.endsWith('/transitions'))?.body).toEqual({
      action: 'cancel',
      version: 2,
      reason: 'DÉMO Arrêt de l’unité',
    });
  });

  it('lets only the inspector answer', async () => {
    stubApi({
      [`GET /inspections/${ID}`]: () =>
        jsonResponse(inspection({ inspector: OTHER, canAnswer: false })),
    });
    renderApp(PATH, { status: 'authenticated', identity: MANAGER });

    expect(await screen.findByText(ins.checklist.readOnly)).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Réponse au point 1.1' })).toBeNull();
    expect(screen.getAllByText(ins.point.unanswered).length).toBe(3);
  });
});

describe('action from a finding', () => {
  it('is placed on the inspection’s site and names the finding as its source', async () => {
    const completed = inspection({
      status: 'COMPLETED',
      findingList: [
        {
          id: FINDING,
          reference: 'INS-0001-1',
          pointId: POINT_1,
          section: 1,
          point: 1,
          labels: DEFINITION.sections[0]!.points[0]!.labels,
          comment: null,
        },
      ],
      availableActions: ['close'],
      canAnswer: false,
    });
    stubApi({
      [`GET /inspections/${ID}`]: () => jsonResponse(completed),
      'GET /capa/owner-candidates': () => jsonResponse([OTHER]),
    });
    renderApp(`/capa/new?inspectionId=${ID}&findingId=${FINDING}`, {
      status: 'authenticated',
      identity: MANAGER,
    });

    expect(
      await screen.findByText(fr.capa.create.fromFinding.replace('{{number}}', 'INS-0001-1')),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: ins.backToInspection })).toHaveAttribute('href', PATH);
    expect(screen.queryByLabelText(fr.capa.fields.site)).not.toBeInTheDocument();
  });

  it('says so when the finding is unknown', async () => {
    stubApi();
    renderApp(`/capa/new?inspectionId=${ID}&findingId=${FINDING}`, {
      status: 'authenticated',
      identity: MANAGER,
    });
    expect(await screen.findByText(fr.capa.create.sourceMissing)).toBeInTheDocument();
  });
});
