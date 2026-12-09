import {
  type PermitTypeDefinition,
  permitTypeGaps,
  type PermitTypeSummary,
  type PermitTypeVersionView,
  type PermitTypeView,
  PERMISSIONS,
} from '@qhse/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { identityWith, jsonResponse, renderApp, scopedIdentity } from '../../test/render-app';

const fr = translations.fr;
const TYPE = '0193a000-0000-7000-8000-000000000701';
const DRAFT = '0193a000-0000-7000-8000-000000000702';
const PUBLISHED = '0193a000-0000-7000-8000-000000000703';
const SITE = '0193a000-0000-7000-8000-0000000000e1';
const STEP = '0193a000-0000-7000-8000-000000000711';
const HOT_WORK = '0193a000-0000-7000-8000-000000000721';
const HEIGHT = '0193a000-0000-7000-8000-000000000722';
const CHECKLIST = '0193a000-0000-7000-8000-000000000731';

const DJENO = {
  id: SITE,
  name: 'Terminal Djeno',
  companyName: 'DÉMO Société',
  timeZone: 'Africa/Brazzaville',
};

const COMPLETE: PermitTypeDefinition = {
  maxDurationHours: 12,
  extensions: { maxCount: 1, maxHours: 4 },
  approvals: {
    steps: [{ id: STEP, permission: 'permit:approve', count: 1 }],
    separationOfDuties: true,
  },
  qualificationTypeIds: [HOT_WORK],
  taskAnalysisRequired: true,
  checklistTemplateId: CHECKLIST,
  lockoutRequired: false,
  contractorsClearedRequired: false,
};

const REFERENCES: PermitTypeVersionView['references'] = {
  qualificationTypes: [
    {
      id: HOT_WORK,
      code: 'HOT_WORK',
      labels: { fr: 'DÉMO Travaux par point chaud', en: 'DEMO Hot work' },
      archived: false,
    },
  ],
  checklist: {
    id: CHECKLIST,
    number: 'CHK-0001',
    title: { fr: 'DÉMO Vérifications avant feu', en: 'DEMO Pre-fire checks' },
  },
};

function version(overrides: Partial<PermitTypeVersionView>): PermitTypeVersionView {
  const definition = overrides.definition ?? COMPLETE;
  const gaps = permitTypeGaps(definition);
  return {
    id: DRAFT,
    permitTypeId: TYPE,
    code: 'HOT_WORK',
    title: { fr: 'DÉMO Travail à chaud (à valider)', en: 'DEMO Hot work (to be validated)' },
    number: 2,
    status: 'DRAFT',
    site: DJENO,
    definition,
    references: REFERENCES,
    gaps,
    createdAt: '2026-12-01T09:00:00.000Z',
    createdBy: 'demo.user@example.test',
    publishedAt: null,
    retiredAt: null,
    version: 1,
    availableActions: gaps.length === 0 ? ['publish'] : [],
    canEdit: true,
    ...overrides,
  };
}

const VIEW: PermitTypeView = {
  id: TYPE,
  code: 'HOT_WORK',
  title: { fr: 'DÉMO Travail à chaud (à valider)', en: 'DEMO Hot work (to be validated)' },
  status: 'ACTIVE',
  site: DJENO,
  published: { id: PUBLISHED, number: 1, publishedAt: '2026-11-20T09:00:00.000Z' },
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

const SUMMARY: PermitTypeSummary = {
  id: VIEW.id,
  code: VIEW.code,
  title: VIEW.title,
  status: VIEW.status,
  site: VIEW.site,
  published: VIEW.published,
  draft: VIEW.draft,
  updatedAt: VIEW.updatedAt,
  canManage: true,
};

const OPTIONS = {
  qualificationTypes: [
    { id: HOT_WORK, code: 'HOT_WORK', labels: REFERENCES.qualificationTypes[0]?.labels },
    { id: HEIGHT, code: 'HEIGHT', labels: { fr: 'DÉMO Travail en hauteur', en: 'DEMO Height' } },
  ],
  checklists: [{ id: CHECKLIST, number: 'CHK-0001', title: REFERENCES.checklist?.title }],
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
    'GET /permit-types': () => page([SUMMARY]),
    'GET /permit-types/places': () => jsonResponse({ tenant: true, sites: [DJENO] }),
    'GET /permit-types/options': () => jsonResponse(OPTIONS),
    [`GET /permit-types/${TYPE}`]: () => jsonResponse(VIEW),
    [`GET /permit-types/${TYPE}/history`]: () =>
      jsonResponse([
        {
          id: '0193a000-0000-7000-8000-000000000801',
          occurredAt: '2026-11-20T09:00:00.000Z',
          action: 'permit_type.version_published',
          actorEmail: 'demo.user@example.test',
          versionNumber: 1,
          fromStatus: 'DRAFT',
          toStatus: 'PUBLISHED',
          reason: null,
        },
      ]),
    [`GET /permit-types/${TYPE}/versions/${DRAFT}`]: () => jsonResponse(version({})),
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

const MANAGER = identityWith([PERMISSIONS.PERMIT_TYPE_READ, PERMISSIONS.PERMIT_TYPE_MANAGE]);
const READER = scopedIdentity([PERMISSIONS.PERMIT_TYPE_READ]);
const DRAFT_PATH = `/permit-types/${TYPE}/versions/${DRAFT}`;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('permit type list', () => {
  it('shows each type with its scope and version in use, and searches', async () => {
    const calls = stubApi();
    const { user } = renderApp('/permit-types', { status: 'authenticated', identity: MANAGER });

    const row = (await screen.findByRole('link', { name: 'HOT_WORK' })).closest(
      'tr',
    ) as HTMLElement;
    expect(row).toHaveTextContent('DÉMO Travail à chaud (à valider)');
    expect(row).toHaveTextContent('DÉMO Société — Terminal Djeno');
    expect(row).toHaveTextContent(/v1, publiée le/);
    expect(within(row).getByRole('link', { name: 'v2' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: fr.nav.permitTypes })).toBeInTheDocument();

    await user.type(screen.getByLabelText(fr.permitTypes.filters.search), 'chaud');
    await user.click(screen.getByRole('button', { name: fr.permitTypes.filters.submit }));
    await waitFor(() =>
      expect(calls.some((call) => call.query.includes('search=chaud'))).toBe(true),
    );
  });

  it('creates a type with a valid code and both titles, then opens its draft', async () => {
    const calls = stubApi({
      'POST /permit-types': () =>
        jsonResponse({ ...VIEW, published: null, versions: [VIEW.versions[0]] }, 201),
    });
    const { user, router } = renderApp('/permit-types', {
      status: 'authenticated',
      identity: MANAGER,
    });

    await user.click(await screen.findByRole('button', { name: fr.permitTypes.create.open }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: fr.permitTypes.create.confirm });
    await user.type(within(dialog).getByLabelText(fr.permitTypes.fields.code), '9 bad');
    await user.click(confirm);
    expect(within(dialog).getByText(fr.permitTypes.fields.codeInvalid)).toBeInTheDocument();
    expect(within(dialog).getAllByText(fr.permitTypes.fields.titleMissing)).toHaveLength(2);
    expect(calls.some((call) => call.call === 'POST /permit-types')).toBe(false);

    await user.selectOptions(within(dialog).getByLabelText(fr.permitTypes.create.place), SITE);
    await user.clear(within(dialog).getByLabelText(fr.permitTypes.fields.code));
    await user.type(within(dialog).getByLabelText(fr.permitTypes.fields.code), 'hot_work');
    await user.type(within(dialog).getByLabelText('Intitulé en français'), 'DÉMO Travail à chaud');
    await user.type(within(dialog).getByLabelText('Intitulé en anglais'), 'DEMO Hot work');
    await user.click(confirm);

    await waitFor(() => expect(router.state.location.pathname).toBe(DRAFT_PATH));
    const post = calls.find((call) => call.call === 'POST /permit-types');
    expect(post?.idempotencyKey).toBeTruthy();
    expect(post?.body).toMatchObject({
      siteId: SITE,
      code: 'HOT_WORK',
      title: { fr: 'DÉMO Travail à chaud', en: 'DEMO Hot work' },
      definition: {
        maxDurationHours: null,
        approvals: {
          steps: [{ permission: 'permit:approve', count: 1 }],
          separationOfDuties: true,
        },
      },
    });
  });

  it('offers no creation to a reader', async () => {
    const calls = stubApi();
    renderApp('/permit-types', { status: 'authenticated', identity: READER });

    await screen.findByRole('link', { name: 'HOT_WORK' });
    expect(screen.queryByRole('button', { name: fr.permitTypes.create.open })).toBeNull();
    expect(calls.some((call) => call.call === 'GET /permit-types/places')).toBe(false);
  });
});

describe('permit type page', () => {
  it('shows the code, the versions and the history', async () => {
    stubApi();
    renderApp(`/permit-types/${TYPE}`, { status: 'authenticated', identity: MANAGER });

    expect(await screen.findByText('Version v1 publiée')).toBeInTheDocument();
    expect(screen.getAllByText('HOT_WORK').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: fr.permitTypes.versions.newDraft })).toBeNull();
  });

  it('archives with a reason', async () => {
    const archived: PermitTypeView = {
      ...VIEW,
      status: 'ARCHIVED',
      archivedAt: '2026-12-04T09:00:00.000Z',
      canManage: false,
      availableActions: ['restore'],
      version: 4,
    };
    const calls = stubApi({
      [`POST /permit-types/${TYPE}/transitions`]: () => jsonResponse(archived),
    });
    const { user } = renderApp(`/permit-types/${TYPE}`, {
      status: 'authenticated',
      identity: MANAGER,
    });

    await user.click(
      await screen.findByRole('button', { name: fr.permitTypes.actions.archive.label }),
    );
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', {
      name: fr.permitTypes.actions.archive.confirm,
    });
    await user.click(confirm);
    expect(within(dialog).getByText(fr.permitTypes.actions.reasonMissing)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(fr.permitTypes.actions.reason), 'DÉMO motif');
    await user.click(confirm);

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText(fr.permitTypes.statuses.ARCHIVED)).toBeInTheDocument();
    expect(calls.find((call) => call.call.endsWith('/transitions'))?.body).toEqual({
      action: 'archive',
      version: 3,
      reason: 'DÉMO motif',
    });
  });
});

describe('permit type version', () => {
  it('edits duration, approvals and conditions, then saves with the version read', async () => {
    const calls = stubApi({
      [`PATCH ${DRAFT_PATH}`]: ({ body }) =>
        jsonResponse(version({ ...(body as object), version: 2 })),
    });
    const { user } = renderApp(DRAFT_PATH, { status: 'authenticated', identity: MANAGER });

    const save = await screen.findByRole('button', { name: fr.permitTypes.editor.save });
    expect(save).toBeDisabled();
    const duration = screen.getByLabelText(fr.permitTypes.editor.maxDurationHours);
    await user.clear(duration);
    await user.type(duration, '8');
    await user.click(screen.getByRole('button', { name: fr.permitTypes.editor.addStep }));
    await user.selectOptions(
      screen.getByLabelText('Permission exigée (étape 2)'),
      'task-analysis:validate',
    );
    const count = screen.getByLabelText('Approbateurs (étape 2)');
    await user.clear(count);
    await user.type(count, '2');
    await user.click(screen.getByRole('button', { name: 'Monter l’étape 2' }));
    await user.click(await screen.findByRole('checkbox', { name: /HEIGHT/ }));
    await user.click(screen.getByRole('checkbox', { name: fr.permitTypes.editor.lockout }));
    await user.selectOptions(screen.getByLabelText(fr.permitTypes.editor.checklist), '');
    await user.click(save);

    await waitFor(() =>
      expect(calls.some((call) => call.call === `PATCH ${DRAFT_PATH}`)).toBe(true),
    );
    const patch = calls.find((call) => call.call === `PATCH ${DRAFT_PATH}`);
    expect(patch?.idempotencyKey).toBeTruthy();
    const body = patch?.body as { version: number; definition: PermitTypeDefinition };
    expect(body.version).toBe(1);
    expect(body.definition).toMatchObject({
      maxDurationHours: 8,
      qualificationTypeIds: [HOT_WORK, HEIGHT],
      checklistTemplateId: null,
      lockoutRequired: true,
      taskAnalysisRequired: true,
    });
    expect(body.definition.approvals.steps.map((step) => [step.permission, step.count])).toEqual([
      ['task-analysis:validate', 2],
      ['permit:approve', 1],
    ]);
  });

  it('lists what publication still needs and offers no publication then', async () => {
    stubApi({
      [`GET ${DRAFT_PATH}`]: () =>
        jsonResponse(
          version({
            definition: {
              ...COMPLETE,
              maxDurationHours: null,
              approvals: { steps: [], separationOfDuties: true },
            },
          }),
        ),
    });
    renderApp(DRAFT_PATH, { status: 'authenticated', identity: MANAGER });

    expect(await screen.findByText(fr.permitTypes.gaps.title)).toBeInTheDocument();
    expect(screen.getByText(fr.permitTypes.gaps.max_duration)).toBeInTheDocument();
    expect(screen.getByText(fr.permitTypes.gaps.no_approval)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: fr.permitTypes.versionActions.publish.label }),
    ).toBeNull();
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
            gaps: [],
          }),
        ),
    });
    const { user } = renderApp(DRAFT_PATH, { status: 'authenticated', identity: MANAGER });

    await user.click(
      await screen.findByRole('button', { name: fr.permitTypes.versionActions.publish.label }),
    );
    const dialog = await screen.findByRole('dialog');
    await user.click(
      within(dialog).getByRole('button', { name: fr.permitTypes.versionActions.publish.confirm }),
    );

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText(fr.permitTypes.versionStatuses.PUBLISHED)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: fr.permitTypes.editor.save })).toBeNull();
    expect(screen.getByText('12 heures')).toBeVisible();
    expect(screen.getByText('1 prolongation d’au plus 4 h')).toBeVisible();
    expect(screen.getByText('CHK-0001 — DÉMO Vérifications avant feu')).toBeVisible();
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
            publishedAt: '2026-12-04T09:00:00.000Z',
            canEdit: false,
            gaps: [],
            availableActions: ['retire'],
          }),
        ),
      [`POST ${DRAFT_PATH}/transitions`]: () => apiError(409, 'CONFLICT', 'stale_version'),
    });
    const { user } = renderApp(DRAFT_PATH, { status: 'authenticated', identity: MANAGER });

    await user.click(
      await screen.findByRole('button', { name: fr.permitTypes.versionActions.retire.label }),
    );
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', {
      name: fr.permitTypes.versionActions.retire.confirm,
    });
    await user.click(confirm);
    expect(within(dialog).getByText(fr.permitTypes.actions.reasonMissing)).toBeInTheDocument();
    expect(calls.some((call) => call.call.endsWith('/transitions'))).toBe(false);
    await user.type(within(dialog).getByLabelText(fr.permitTypes.actions.reason), 'DÉMO motif');
    await user.click(confirm);
    expect(await within(dialog).findByText(fr.permitTypes.errors.stale_version)).toBeVisible();
  });

  it('shows a reader the version without any editor or action', async () => {
    const calls = stubApi({
      [`GET ${DRAFT_PATH}`]: () =>
        jsonResponse(
          version({
            status: 'PUBLISHED',
            publishedAt: '2026-12-04T09:00:00.000Z',
            canEdit: false,
            gaps: [],
            availableActions: [],
          }),
        ),
    });
    renderApp(DRAFT_PATH, { status: 'authenticated', identity: READER });

    expect(await screen.findByText(/DÉMO Travaux par point chaud/)).toBeInTheDocument();
    expect(screen.getByText(fr.permitTypes.editor.separationOn)).toBeVisible();
    expect(screen.queryByRole('button', { name: fr.permitTypes.editor.save })).toBeNull();
    expect(calls.some((call) => call.call === 'GET /permit-types/options')).toBe(false);
  });
});
