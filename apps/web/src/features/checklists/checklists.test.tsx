import {
  type ChecklistDefinition,
  checklistGaps,
  type ChecklistSummary,
  type ChecklistVersionView,
  type ChecklistView,
  PERMISSIONS,
} from '@qhse/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { identityWith, jsonResponse, renderApp, scopedIdentity } from '../../test/render-app';

const fr = translations.fr;
const CHECKLIST = '0193a000-0000-7000-8000-000000000501';
const DRAFT = '0193a000-0000-7000-8000-000000000502';
const PUBLISHED = '0193a000-0000-7000-8000-000000000503';
const SITE = '0193a000-0000-7000-8000-0000000000e1';
const SECTION_A = '0193a000-0000-7000-8000-000000000511';
const SECTION_B = '0193a000-0000-7000-8000-000000000512';
const POINT_1 = '0193a000-0000-7000-8000-000000000521';
const POINT_2 = '0193a000-0000-7000-8000-000000000522';
const POINT_3 = '0193a000-0000-7000-8000-000000000523';

const DJENO = {
  id: SITE,
  name: 'Terminal Djeno',
  companyName: 'DÉMO Société',
  timeZone: 'Africa/Brazzaville',
};

const COMPLETE: ChecklistDefinition = {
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

function version(overrides: Partial<ChecklistVersionView>): ChecklistVersionView {
  const definition = overrides.definition ?? COMPLETE;
  return {
    id: DRAFT,
    checklistId: CHECKLIST,
    checklistNumber: 'CHK-0001',
    title: { fr: 'DÉMO Inspection du poste', en: 'DEMO Workstation inspection' },
    number: 2,
    status: 'DRAFT',
    site: DJENO,
    definition,
    gaps: checklistGaps(definition),
    createdAt: '2026-12-01T09:00:00.000Z',
    createdBy: 'demo.user@example.test',
    publishedAt: null,
    retiredAt: null,
    version: 1,
    availableActions: checklistGaps(definition).length === 0 ? ['publish'] : [],
    canEdit: true,
    ...overrides,
  };
}

const VIEW: ChecklistView = {
  id: CHECKLIST,
  number: 'CHK-0001',
  title: { fr: 'DÉMO Inspection du poste', en: 'DEMO Workstation inspection' },
  status: 'ACTIVE',
  site: DJENO,
  published: { id: PUBLISHED, number: 1, publishedAt: '2026-11-20T09:00:00.000Z', points: 3 },
  draft: { id: DRAFT, number: 2 },
  updatedAt: '2026-12-01T09:00:00.000Z',
  canManage: true,
  createdAt: '2026-11-19T09:00:00.000Z',
  createdBy: 'demo.user@example.test',
  archivedAt: null,
  version: 3,
  availableActions: ['archive'],
  versions: [
    {
      id: DRAFT,
      number: 2,
      status: 'DRAFT',
      createdAt: '2026-12-01T09:00:00.000Z',
      createdBy: 'demo.user@example.test',
      publishedAt: null,
      retiredAt: null,
    },
    {
      id: PUBLISHED,
      number: 1,
      status: 'PUBLISHED',
      createdAt: '2026-11-19T09:00:00.000Z',
      createdBy: 'demo.user@example.test',
      publishedAt: '2026-11-20T09:00:00.000Z',
      retiredAt: null,
    },
  ],
};

const SUMMARY: ChecklistSummary = {
  id: VIEW.id,
  number: VIEW.number,
  title: VIEW.title,
  status: VIEW.status,
  site: VIEW.site,
  published: VIEW.published,
  draft: VIEW.draft,
  updatedAt: VIEW.updatedAt,
  canManage: true,
};

const page = <T,>(items: T[]) =>
  jsonResponse({ items, page: 1, pageSize: 25, total: items.length });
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
    'GET /checklists': () => page([SUMMARY]),
    'GET /checklists/places': () => jsonResponse({ tenant: true, sites: [DJENO] }),
    [`GET /checklists/${CHECKLIST}`]: () => jsonResponse(VIEW),
    [`GET /checklists/${CHECKLIST}/history`]: () =>
      jsonResponse([
        {
          id: '0193a000-0000-7000-8000-000000000601',
          occurredAt: '2026-11-20T09:00:00.000Z',
          action: 'checklist.version_published',
          actorEmail: 'demo.user@example.test',
          versionNumber: 1,
          fromStatus: 'DRAFT',
          toStatus: 'PUBLISHED',
          reason: null,
        },
      ]),
    [`GET /checklists/${CHECKLIST}/versions/${DRAFT}`]: () => jsonResponse(version({})),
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

const MANAGER = identityWith([PERMISSIONS.CHECKLIST_READ, PERMISSIONS.CHECKLIST_MANAGE]);
const READER = scopedIdentity([PERMISSIONS.CHECKLIST_READ]);
const DRAFT_PATH = `/checklists/${CHECKLIST}/versions/${DRAFT}`;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('checklist list', () => {
  it('shows each template with its version in use, and searches', async () => {
    const calls = stubApi();
    const { user } = renderApp('/checklists', { status: 'authenticated', identity: MANAGER });

    const row = (await screen.findByRole('link', { name: 'CHK-0001' })).closest(
      'tr',
    ) as HTMLElement;
    expect(row).toHaveTextContent('DÉMO Inspection du poste');
    expect(row).toHaveTextContent('DÉMO Société — Terminal Djeno');
    expect(row).toHaveTextContent(/v1 \(3 points\), publiée le/);
    expect(within(row).getByRole('link', { name: 'v2' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: fr.nav.checklists })).toBeInTheDocument();

    await user.type(screen.getByLabelText(fr.checklists.filters.search), 'poste');
    await user.click(screen.getByRole('button', { name: fr.checklists.filters.submit }));
    await waitFor(() =>
      expect(calls.some((call) => call.query.includes('search=poste'))).toBe(true),
    );
  });

  it('creates a template titled in both languages and opens its draft', async () => {
    const calls = stubApi({
      'POST /checklists': () =>
        jsonResponse({ ...VIEW, published: null, versions: [VIEW.versions[0]] }, 201),
    });
    const { user, router } = renderApp('/checklists', {
      status: 'authenticated',
      identity: MANAGER,
    });

    await user.click(await screen.findByRole('button', { name: fr.checklists.create.open }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: fr.checklists.create.confirm });
    await user.click(confirm);
    expect(within(dialog).getAllByText(fr.checklists.fields.titleMissing)).toHaveLength(2);
    expect(calls.some((call) => call.call === 'POST /checklists')).toBe(false);

    await user.selectOptions(within(dialog).getByLabelText(fr.checklists.create.place), SITE);
    await user.type(within(dialog).getByLabelText('Titre en français'), 'DÉMO Ronde du soir');
    await user.type(within(dialog).getByLabelText('Titre en anglais'), 'DEMO Evening round');
    await user.click(confirm);

    await waitFor(() => expect(router.state.location.pathname).toBe(DRAFT_PATH));
    const post = calls.find((call) => call.call === 'POST /checklists');
    expect(post?.idempotencyKey).toBeTruthy();
    expect(post?.body).toMatchObject({
      siteId: SITE,
      title: { fr: 'DÉMO Ronde du soir', en: 'DEMO Evening round' },
      definition: { sections: [] },
    });
  });

  it('offers no creation to a reader', async () => {
    const calls = stubApi();
    renderApp('/checklists', { status: 'authenticated', identity: READER });

    await screen.findByRole('link', { name: 'CHK-0001' });
    expect(screen.queryByRole('button', { name: fr.checklists.create.open })).toBeNull();
    expect(calls.some((call) => call.call === 'GET /checklists/places')).toBe(false);
  });
});

describe('checklist page', () => {
  it('shows the versions and the history; a draft exists, so no second one', async () => {
    stubApi();
    renderApp(`/checklists/${CHECKLIST}`, { status: 'authenticated', identity: MANAGER });

    expect(await screen.findByText('Version v1 publiée')).toBeInTheDocument();
    expect(screen.getAllByText(/v1 \(3 points\), publiée le/).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: fr.checklists.versions.newDraft })).toBeNull();
  });

  it('archives with a reason, then shows it archived and read-only', async () => {
    const archived: ChecklistView = {
      ...VIEW,
      status: 'ARCHIVED',
      archivedAt: '2026-12-04T09:00:00.000Z',
      canManage: false,
      availableActions: ['restore'],
      version: 4,
    };
    const calls = stubApi({
      [`POST /checklists/${CHECKLIST}/transitions`]: () => jsonResponse(archived),
    });
    const { user } = renderApp(`/checklists/${CHECKLIST}`, {
      status: 'authenticated',
      identity: MANAGER,
    });

    await user.click(
      await screen.findByRole('button', { name: fr.checklists.actions.archive.label }),
    );
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', {
      name: fr.checklists.actions.archive.confirm,
    });
    await user.click(confirm);
    expect(within(dialog).getByText(fr.checklists.actions.reasonMissing)).toBeInTheDocument();
    await user.type(
      within(dialog).getByLabelText(fr.checklists.actions.reason),
      'DÉMO Remplacé par un autre modèle',
    );
    await user.click(confirm);

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText(fr.checklists.statuses.ARCHIVED)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: fr.checklists.actions.restore.label })).toBeVisible();
    expect(screen.queryByRole('button', { name: fr.checklists.rename.save })).toBeNull();
    expect(calls.find((call) => call.call.endsWith('/transitions'))?.body).toEqual({
      action: 'archive',
      version: 3,
      reason: 'DÉMO Remplacé par un autre modèle',
    });
  });

  it('renames the template with the version read', async () => {
    const calls = stubApi({
      [`PATCH /checklists/${CHECKLIST}`]: ({ body }) =>
        jsonResponse({ ...VIEW, ...(body as object), version: 4 }),
    });
    const { user } = renderApp(`/checklists/${CHECKLIST}`, {
      status: 'authenticated',
      identity: MANAGER,
    });

    const field = (await screen.findAllByLabelText('Titre en français')).find(
      (element) => element.tagName === 'INPUT',
    ) as HTMLInputElement;
    await user.clear(field);
    expect(screen.getByRole('button', { name: fr.checklists.rename.save })).toBeDisabled();
    await user.type(field, 'DÉMO Inspection du poste de travail');
    await user.click(screen.getByRole('button', { name: fr.checklists.rename.save }));

    await waitFor(() =>
      expect(calls.find((call) => call.call === `PATCH /checklists/${CHECKLIST}`)?.body).toEqual({
        version: 3,
        title: { fr: 'DÉMO Inspection du poste de travail', en: 'DEMO Workstation inspection' },
      }),
    );
  });
});

describe('checklist draft', () => {
  it('reorders, adds and edits points, then saves with the version read', async () => {
    const calls = stubApi({
      [`PATCH ${DRAFT_PATH}`]: ({ body }) =>
        jsonResponse(version({ ...(body as object), version: 2 })),
    });
    const { user } = renderApp(DRAFT_PATH, { status: 'authenticated', identity: MANAGER });

    const save = await screen.findByRole('button', { name: fr.checklists.editor.save });
    expect(save).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Monter la section 2' }));
    await user.click(screen.getByRole('button', { name: 'Descendre le point 2.1' }));
    await user.click(screen.getByRole('button', { name: 'Ajouter un point à la section 1' }));
    await user.type(screen.getByLabelText('Point 1.2 — libellé en français'), 'DÉMO Note');
    await user.selectOptions(screen.getByLabelText('Point 1.2 — type de réponse'), 'NUMBER');
    await user.type(screen.getByLabelText('Point 1.2 — minimum'), '5');
    await user.type(screen.getByLabelText('Point 1.2 — maximum'), '1');
    expect(screen.getByText(fr.checklists.editor.boundsError)).toBeInTheDocument();
    expect(screen.getByText(fr.checklists.editor.unsaved)).toBeInTheDocument();
    await user.click(save);

    await screen.findByText(fr.checklists.editor.saved);
    const patch = calls.find((call) => call.call.startsWith('PATCH'));
    expect(patch?.idempotencyKey).toBeTruthy();
    const sent = (patch?.body as { version: number; definition: ChecklistDefinition }).definition;
    expect((patch?.body as { version: number }).version).toBe(1);
    expect(sent.sections.map((section) => section.id)).toEqual([SECTION_B, SECTION_A]);
    expect(sent.sections[0]?.points[0]?.id).toBe(POINT_3);
    expect(sent.sections[0]?.points[1]).toMatchObject({
      labels: { fr: 'DÉMO Note', en: '' },
      response: { type: 'NUMBER', unit: '', min: 5, max: 1 },
      required: true,
      photoRequired: false,
    });
    expect(sent.sections[1]?.points.map((point) => point.id)).toEqual([POINT_2, POINT_1]);
  });

  it('removes a section', async () => {
    const calls = stubApi({
      [`PATCH ${DRAFT_PATH}`]: ({ body }) =>
        jsonResponse(version({ ...(body as object), version: 2 })),
    });
    const { user } = renderApp(DRAFT_PATH, { status: 'authenticated', identity: MANAGER });

    await user.click(await screen.findByRole('button', { name: 'Retirer la section 2' }));
    expect(screen.queryByLabelText('Section 2 — libellé en français')).toBeNull();
    await user.click(screen.getByRole('button', { name: fr.checklists.editor.save }));
    await screen.findByText(fr.checklists.editor.saved);
    const sent = (
      calls.find((call) => call.call.startsWith('PATCH'))?.body as {
        definition: ChecklistDefinition;
      }
    ).definition;
    expect(sent.sections.map((section) => section.id)).toEqual([SECTION_A]);
  });

  it('lists what publication still needs and offers no publication then', async () => {
    stubApi({
      [`GET ${DRAFT_PATH}`]: () => jsonResponse(version({ definition: { sections: [] } })),
    });
    renderApp(DRAFT_PATH, { status: 'authenticated', identity: MANAGER });

    expect(await screen.findByText(fr.checklists.gaps.title)).toBeInTheDocument();
    expect(screen.getByText(fr.checklists.gaps.no_points)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: fr.checklists.versionActions.publish.label }),
    ).toBeNull();
    expect(screen.getByRole('button', { name: fr.checklists.editor.addSection })).toBeEnabled();
  });

  it('publishes a complete draft, then shows it read-only', async () => {
    const calls = stubApi({
      [`POST ${DRAFT_PATH}/transitions`]: () =>
        jsonResponse(
          version({
            status: 'PUBLISHED',
            publishedAt: '2026-12-04T09:00:00.000Z',
            version: 2,
            availableActions: ['retire'],
            canEdit: false,
          }),
        ),
    });
    const { user } = renderApp(DRAFT_PATH, { status: 'authenticated', identity: MANAGER });

    await user.click(
      await screen.findByRole('button', { name: fr.checklists.versionActions.publish.label }),
    );
    const dialog = await screen.findByRole('dialog');
    await user.click(
      within(dialog).getByRole('button', { name: fr.checklists.versionActions.publish.confirm }),
    );

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText(fr.checklists.versionStatuses.PUBLISHED)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: fr.checklists.editor.save })).toBeNull();
    expect(
      screen.getByText('Valeur numérique · unité : bar · minimum 0 · maximum 20'),
    ).toBeVisible();
    expect(calls.find((call) => call.call.endsWith('/transitions'))?.body).toEqual({
      action: 'publish',
      version: 1,
    });
  });

  it('demands a reason to retire, and shows the server refusal', async () => {
    const calls = stubApi({
      [`GET ${DRAFT_PATH}`]: () =>
        jsonResponse(
          version({
            status: 'PUBLISHED',
            publishedAt: '2026-12-01T10:00:00.000Z',
            availableActions: ['retire'],
            canEdit: false,
          }),
        ),
      [`POST ${DRAFT_PATH}/transitions`]: () => apiError(409, 'CONFLICT', 'stale_version'),
    });
    const { user } = renderApp(DRAFT_PATH, { status: 'authenticated', identity: MANAGER });

    await user.click(
      await screen.findByRole('button', { name: fr.checklists.versionActions.retire.label }),
    );
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', {
      name: fr.checklists.versionActions.retire.confirm,
    });
    await user.click(confirm);
    expect(within(dialog).getByText(fr.checklists.actions.reasonMissing)).toBeInTheDocument();
    expect(calls.some((call) => call.call.endsWith('/transitions'))).toBe(false);

    await user.type(
      within(dialog).getByLabelText(fr.checklists.actions.reason),
      'DÉMO Plus en usage',
    );
    await user.click(confirm);
    expect(await within(dialog).findByText(fr.checklists.errors.stale_version)).toBeInTheDocument();
  });

  it('shows a reader the version without any editor or action', async () => {
    stubApi({
      [`GET ${DRAFT_PATH}`]: () =>
        jsonResponse(version({ status: 'PUBLISHED', availableActions: [], canEdit: false })),
    });
    renderApp(DRAFT_PATH, { status: 'authenticated', identity: READER });

    expect(await screen.findByText(/DÉMO Balisage en place/)).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getAllByText(fr.checklists.editor.requiredBadge)).toHaveLength(2);
    expect(screen.getByText(fr.checklists.editor.photoBadge)).toBeInTheDocument();
  });
});
