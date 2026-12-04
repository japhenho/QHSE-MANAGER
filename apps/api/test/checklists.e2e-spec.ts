import { type ChecklistDefinition, PERMISSIONS, type PermissionKey } from '@qhse/shared';
import type pg from 'pg';
import request from 'supertest';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { uuidv7 } from '../src/tenancy/index.js';
import { createTestApp, type TestApp } from './create-test-app.js';
import { type Account, addUser, openSession, seedAccount } from './support/auth.js';
import { createOwnerClient, resetDatabase } from './support/db.js';
import {
  type EndpointCase,
  expectInvisibleAcrossTenants,
  expectInvisibleOutsideScope,
  expectListExcludes,
  expectListLimitedToScope,
  expectPermissionRequired,
} from './support/endpoint-contract.js';
import { asTenant, sqlState } from './support/tenants.js';

const SITE = { countryCode: 'CG', timeZone: 'Africa/Brazzaville', currencyCode: 'XAF' };
const { CHECKLIST_READ: READ, CHECKLIST_MANAGE: MANAGE } = PERMISSIONS;
const BASE = '/api/v1/checklists';

const labels = (text: string) => ({ fr: `DÉMO ${text}`, en: `DEMO ${text}` });

/** Two sections, three points: a conformity, a bounded number and a text. */
function complete(tag = ''): ChecklistDefinition {
  return {
    sections: [
      {
        id: uuidv7(),
        labels: labels(`Accès${tag}`),
        points: [
          {
            id: uuidv7(),
            labels: labels('Balisage en place'),
            response: { type: 'CONFORMITY' },
            required: true,
            photoRequired: false,
          },
          {
            id: uuidv7(),
            labels: labels('Pression extincteur'),
            response: { type: 'NUMBER', unit: 'bar', min: 0, max: 20 },
            required: true,
            photoRequired: true,
          },
        ],
      },
      {
        id: uuidv7(),
        labels: labels('Observations'),
        points: [
          {
            id: uuidv7(),
            labels: labels('Remarque'),
            response: { type: 'TEXT' },
            required: false,
            photoRequired: false,
          },
        ],
      },
    ],
  };
}

/** An empty section, a missing English label and inverted bounds. */
function incomplete(): ChecklistDefinition {
  const definition = complete();
  const [first, second] = definition.sections;
  if (!first || !second) throw new Error('sections');
  const [conformity, number] = first.points;
  if (!conformity || !number) throw new Error('points');
  return {
    sections: [
      {
        ...first,
        points: [
          { ...conformity, labels: { ...conformity.labels, en: '' } },
          { ...number, response: { type: 'NUMBER', unit: 'bar', min: 10, max: 1 } },
        ],
      },
      { ...second, points: [] },
    ],
  };
}

interface VersionRef {
  id: string;
  number: number;
}
interface ChecklistBody {
  id: string;
  number: string;
  title: { fr: string; en: string };
  status: string;
  site: { id: string; name: string } | null;
  published: (VersionRef & { publishedAt: string; points: number }) | null;
  draft: VersionRef | null;
  canManage: boolean;
  version: number;
  availableActions: string[];
  versions: (VersionRef & { status: string })[];
}
interface VersionBody extends VersionRef {
  checklistId: string;
  checklistNumber: string;
  status: string;
  definition: ChecklistDefinition;
  gaps: { kind: string }[];
  version: number;
  availableActions: string[];
  canEdit: boolean;
  publishedAt: string | null;
  retiredAt: string | null;
}
interface HistoryBody {
  action: string;
  versionNumber: number | null;
  fromStatus: string | null;
  toStatus: string | null;
  reason: string | null;
}

/**
 * Checklist templates, versioned (lot P2-10).
 * Tenant A: C1 ── S1, S2; tenant B: CB ── SB.
 */
describe('Checklist templates (lot P2-10)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let adminA: Account;
  let tokenA: string;
  let tokenB: string;
  const id = {} as Record<'C1' | 'S1' | 'S2' | 'CB' | 'SB', string>;
  /** Manages the templates of the whole tenant. */
  let tenantManager: string;
  /** Manages the templates of S1. */
  let managerS1: string;
  /** Manages the templates of S2. */
  let managerS2: string;
  /** Reads the templates of S1 (and the tenant's). */
  let readerS1: string;
  /** Holds nothing. */
  let nobody: string;

  const server = () => request(app.getHttpServer());
  const http = (token: string) => {
    const auth = { Authorization: `Bearer ${token}` };
    return {
      get: (url: string) => server().get(`/api/v1${url}`).set(auth),
      post: (url: string, body: object = {}) => server().post(`/api/v1${url}`).set(auth).send(body),
      patch: (url: string, body: object) => server().patch(`/api/v1${url}`).set(auth).send(body),
    };
  };
  const reasonOf = (body: unknown) => (body as { details?: { reason?: string } }).details?.reason;

  async function tokenOf(account: Account): Promise<string> {
    app.get(RateLimiter).reset();
    return (await openSession(app, account)).accessToken;
  }
  let counter = 0;
  async function accountWith(
    permissions?: readonly PermissionKey[],
    scope?: { type: 'company' | 'site'; id: string },
  ): Promise<Account> {
    counter += 1;
    return addUser(owner, adminA, `checklist-user${String(counter)}`, { permissions, scope });
  }

  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, adminA.tenantId, async () => (await owner.query<T>(sql, values)).rows);

  async function createTemplate(
    token: string,
    definition: ChecklistDefinition,
    siteId?: string,
    title = labels('Inspection'),
  ): Promise<ChecklistBody> {
    return (
      await http(token)
        .post('/checklists', { title, definition, ...(siteId ? { siteId } : {}) })
        .expect(201)
    ).body as ChecklistBody;
  }
  const templateOf = async (token: string, templateId: string) =>
    (await http(token).get(`/checklists/${templateId}`).expect(200)).body as ChecklistBody;
  const versionOf = async (token: string, templateId: string, versionId: string) =>
    (await http(token).get(`/checklists/${templateId}/versions/${versionId}`).expect(200))
      .body as VersionBody;
  async function draftOf(token: string, template: ChecklistBody): Promise<VersionBody> {
    if (!template.draft) throw new Error('no draft');
    return versionOf(token, template.id, template.draft.id);
  }
  async function move(
    token: string,
    version: VersionBody,
    action: string,
    reason?: string,
  ): Promise<VersionBody> {
    return (
      await http(token)
        .post(`/checklists/${version.checklistId}/versions/${version.id}/transitions`, {
          action,
          version: version.version,
          ...(reason ? { reason } : {}),
        })
        .expect(200)
    ).body as VersionBody;
  }

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'checklist-alpha', { administrator: true });
    const adminB = await seedAccount(owner, 'checklist-bravo', { administrator: true });
    app = await createTestApp();
    tokenA = await tokenOf(adminA);
    tokenB = await tokenOf(adminB);
    const company = async (token: string, code: string) =>
      (
        await http(token)
          .post('/companies', { code, name: `Company ${code}` })
          .expect(201)
      ).body.id as string;
    const site = async (token: string, companyId: string, code: string) =>
      (
        await http(token)
          .post('/sites', { companyId, code, name: `Site ${code}`, ...SITE })
          .expect(201)
      ).body.id as string;
    id.C1 = await company(tokenA, 'C1');
    id.S1 = await site(tokenA, id.C1, 'S1');
    id.S2 = await site(tokenA, id.C1, 'S2');
    id.CB = await company(tokenB, 'CB');
    id.SB = await site(tokenB, id.CB, 'SB');

    const s1 = { type: 'site', id: id.S1 } as const;
    const s2 = { type: 'site', id: id.S2 } as const;
    tenantManager = await tokenOf(await accountWith([READ, MANAGE]));
    managerS1 = await tokenOf(await accountWith([READ, MANAGE], s1));
    managerS2 = await tokenOf(await accountWith([READ, MANAGE], s2));
    readerS1 = await tokenOf(await accountWith([READ], s1));
    nobody = await tokenOf(await accountWith([]));
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  // ------------------------------------------------------------ creation

  describe('creation', () => {
    it('a manager of the whole tenant creates a tenant template, numbered by the server', async () => {
      const template = await createTemplate(tenantManager, complete(), undefined, labels('Poste'));
      expect(template).toMatchObject({
        number: 'CHK-0001',
        status: 'ACTIVE',
        site: null,
        published: null,
        draft: { number: 1 },
        canManage: true,
        availableActions: ['archive'],
      });
      const draft = await draftOf(tenantManager, template);
      expect(draft).toMatchObject({
        status: 'DRAFT',
        checklistNumber: 'CHK-0001',
        gaps: [],
        canEdit: true,
        availableActions: ['publish'],
      });
      // Several templates may share a place.
      const second = await createTemplate(tenantManager, complete('-2'));
      expect(second.number).toBe('CHK-0002');
    });

    it('a tenant template needs the permission on the whole tenant', async () => {
      const refused = await http(managerS1)
        .post('/checklists', { title: labels('X'), definition: complete() })
        .expect(403);
      expect(reasonOf(refused.body)).toBe('outside_scope');
    });

    it('a manager of S1 creates a template of S1, not of S2', async () => {
      const ofS1 = await createTemplate(managerS1, incomplete(), id.S1);
      expect(ofS1).toMatchObject({ site: { id: id.S1 }, canManage: true });
      const ofS2 = await http(managerS1)
        .post('/checklists', { title: labels('X'), definition: complete(), siteId: id.S2 })
        .expect(404);
      expect(ofS2.body).toMatchObject({ code: 'NOT_FOUND' });
    });

    it('offers the tenant and the active sites of the caller’s scope', async () => {
      const ofTenant = (await http(tenantManager).get('/checklists/places').expect(200)).body as {
        tenant: boolean;
        sites: { id: string }[];
      };
      expect(ofTenant.tenant).toBe(true);
      expect(ofTenant.sites.map((site) => site.id).sort()).toEqual([id.S1, id.S2].sort());
      expect((await http(managerS1).get('/checklists/places').expect(200)).body).toEqual({
        tenant: false,
        sites: [{ id: id.S1, name: 'Site S1', companyName: 'Company C1', timeZone: SITE.timeZone }],
      });
    });

    it('a retried creation gives the same template back; another author gets id_taken', async () => {
      const clientId = uuidv7();
      const body = {
        id: clientId,
        title: labels('Reprise'),
        definition: complete(),
        siteId: id.S2,
      };
      const first = (await http(managerS2).post('/checklists', body).expect(201))
        .body as ChecklistBody;
      const replay = (await http(managerS2).post('/checklists', body).expect(201))
        .body as ChecklistBody;
      expect(replay).toMatchObject({ id: clientId, number: first.number });
      const stolen = await http(tenantManager).post('/checklists', body).expect(409);
      expect(reasonOf(stolen.body)).toBe('id_taken');
    });

    it('validates the definition: duplicate identifiers are refused', async () => {
      const definition = complete();
      const [section] = definition.sections;
      if (!section) throw new Error('section');
      const duplicated = { sections: [section, section] };
      await http(tenantManager)
        .post('/checklists', { title: labels('X'), definition: duplicated })
        .expect(400);
    });
  });

  // ------------------------------------------------------------ drafts and publication

  describe('drafts and publication', () => {
    let template: ChecklistBody;

    beforeAll(async () => {
      template = await createTemplate(managerS1, incomplete(), id.S1, labels('Publication'));
    });

    it('an incomplete draft lists its gaps and cannot be published', async () => {
      const draft = await draftOf(managerS1, template);
      expect(draft.gaps).toEqual(
        expect.arrayContaining([
          { kind: 'label', section: 1, point: 1, locale: 'en' },
          { kind: 'bounds', section: 1, point: 2 },
          { kind: 'empty_section', section: 2 },
        ]),
      );
      expect(draft.availableActions).toEqual([]);
      const refused = await http(managerS1)
        .post(`/checklists/${template.id}/versions/${draft.id}/transitions`, {
          action: 'publish',
          version: draft.version,
        })
        .expect(409);
      expect(reasonOf(refused.body)).toBe('checklist_incomplete');
      expect(refused.body.details.gaps).toHaveLength(draft.gaps.length);
    });

    it('a draft keeps the order it is sent in; a stale version is refused', async () => {
      const draft = await draftOf(managerS1, template);
      const definition = complete();
      const reordered = { sections: [...definition.sections].reverse() };
      const saved = (
        await http(managerS1)
          .patch(`/checklists/${template.id}/versions/${draft.id}`, {
            version: draft.version,
            definition: reordered,
          })
          .expect(200)
      ).body as VersionBody;
      expect(saved.definition.sections.map((section) => section.id)).toEqual(
        reordered.sections.map((section) => section.id),
      );
      expect(saved).toMatchObject({ gaps: [], availableActions: ['publish'] });
      const stale = await http(managerS1)
        .patch(`/checklists/${template.id}/versions/${draft.id}`, {
          version: draft.version,
          definition: complete(),
        })
        .expect(409);
      expect(reasonOf(stale.body)).toBe('stale_version');
    });

    it('publishing makes the draft the version in use', async () => {
      const draft = await draftOf(managerS1, template);
      const published = await move(managerS1, draft, 'publish');
      expect(published).toMatchObject({
        status: 'PUBLISHED',
        canEdit: false,
        availableActions: ['retire'],
      });
      expect(published.publishedAt).not.toBeNull();
      template = await templateOf(managerS1, template.id);
      expect(template).toMatchObject({ draft: null, published: { number: 1, points: 3 } });
    });

    it('a published version never changes, through the API or in the database', async () => {
      const published = await versionOf(managerS1, template.id, template.published?.id ?? '');
      const refused = await http(managerS1)
        .patch(`/checklists/${template.id}/versions/${published.id}`, {
          version: published.version,
          definition: complete(),
        })
        .expect(409);
      expect(reasonOf(refused.body)).toBe('not_draft');
      expect(
        await sqlState(() =>
          sqlA(
            `UPDATE checklist_template_versions SET definition = '{"sections":[]}' WHERE id = $1`,
            [published.id],
          ),
        ),
      ).not.toBeNull();
    });

    it('a new draft copies the published version; one draft at a time', async () => {
      const created = (
        await http(managerS1).post(`/checklists/${template.id}/versions`).expect(201)
      ).body as VersionBody;
      const published = await versionOf(managerS1, template.id, template.published?.id ?? '');
      expect(created).toMatchObject({ number: 2, status: 'DRAFT' });
      expect(created.definition).toEqual(published.definition);
      const again = await http(managerS1).post(`/checklists/${template.id}/versions`).expect(409);
      expect(reasonOf(again.body)).toBe('draft_exists');
    });

    it('publishing the new draft retires the previous version', async () => {
      template = await templateOf(managerS1, template.id);
      const draft = await draftOf(managerS1, template);
      await move(managerS1, draft, 'publish');
      const previous = await versionOf(managerS1, template.id, template.published?.id ?? '');
      expect(previous.status).toBe('RETIRED');
      expect(previous.retiredAt).not.toBeNull();
      template = await templateOf(managerS1, template.id);
      expect(template.published?.number).toBe(2);
      expect(template.versions.map((version) => [version.number, version.status])).toEqual(
        expect.arrayContaining([
          [1, 'RETIRED'],
          [2, 'PUBLISHED'],
        ]),
      );
    });

    it('retiring needs a reason; the history tells every step', async () => {
      const published = await versionOf(managerS1, template.id, template.published?.id ?? '');
      const refused = await http(managerS1)
        .post(`/checklists/${template.id}/versions/${published.id}/transitions`, {
          action: 'retire',
          version: published.version,
        })
        .expect(400);
      expect(reasonOf(refused.body)).toBe('reason_required');
      await move(managerS1, published, 'retire', 'DÉMO Modèle remplacé');
      template = await templateOf(managerS1, template.id);
      expect(template.published).toBeNull();

      const history = (await http(readerS1).get(`/checklists/${template.id}/history`).expect(200))
        .body as HistoryBody[];
      expect(history.map((entry) => [entry.action, entry.versionNumber])).toEqual([
        ['checklist.created', 1],
        ['checklist.draft_updated', 1],
        ['checklist.version_published', 1],
        ['checklist.draft_created', 2],
        // The version replaced leaves first, in the same unit of work.
        ['checklist.version_retired', 1],
        ['checklist.version_published', 2],
        ['checklist.version_retired', 2],
      ]);
      expect(history.at(-1)).toMatchObject({
        fromStatus: 'PUBLISHED',
        toStatus: 'RETIRED',
        reason: 'DÉMO Modèle remplacé',
      });
    });

    it('the database refuses deletions and a publication without points', async () => {
      expect(
        await sqlState(() =>
          sqlA('DELETE FROM checklist_template_versions WHERE template_id = $1', [template.id]),
        ),
      ).toBe('42501');
      expect(
        await sqlState(() => sqlA('DELETE FROM checklist_templates WHERE id = $1', [template.id])),
      ).toBe('42501');
      const empty = await createTemplate(managerS1, { sections: [] }, id.S1);
      expect(
        await sqlState(() =>
          sqlA(
            `UPDATE checklist_template_versions
                SET status = 'PUBLISHED', published_at = now(), published_by = $2
              WHERE id = $1`,
            [empty.draft?.id, adminA.userId],
          ),
        ),
      ).toBe('23514');
    });
  });

  // ------------------------------------------------------------ archiving

  describe('archiving', () => {
    let template: ChecklistBody;

    beforeAll(async () => {
      template = await createTemplate(managerS2, complete(), id.S2, labels('Archivage'));
    });

    it('renaming needs the version read', async () => {
      const renamed = (
        await http(managerS2)
          .patch(`/checklists/${template.id}`, {
            version: template.version,
            title: labels('Archivage renommé'),
          })
          .expect(200)
      ).body as ChecklistBody;
      expect(renamed.title.fr).toBe('DÉMO Archivage renommé');
      const stale = await http(managerS2)
        .patch(`/checklists/${template.id}`, { version: template.version, title: labels('X') })
        .expect(409);
      expect(reasonOf(stale.body)).toBe('stale_version');
      template = renamed;
    });

    it('archiving needs a reason and freezes the template', async () => {
      const refused = await http(managerS2)
        .post(`/checklists/${template.id}/transitions`, {
          action: 'archive',
          version: template.version,
        })
        .expect(400);
      expect(reasonOf(refused.body)).toBe('reason_required');
      template = (
        await http(managerS2)
          .post(`/checklists/${template.id}/transitions`, {
            action: 'archive',
            version: template.version,
            reason: 'DÉMO Plus utilisé',
          })
          .expect(200)
      ).body as ChecklistBody;
      expect(template).toMatchObject({
        status: 'ARCHIVED',
        canManage: false,
        availableActions: ['restore'],
      });
      const rename = await http(managerS2)
        .patch(`/checklists/${template.id}`, { version: template.version, title: labels('X') })
        .expect(409);
      expect(reasonOf(rename.body)).toBe('not_editable');
      const draft = await draftOf(managerS2, template);
      expect(draft).toMatchObject({ canEdit: false, availableActions: [] });
      const edit = await http(managerS2)
        .patch(`/checklists/${template.id}/versions/${draft.id}`, {
          version: draft.version,
          definition: complete(),
        })
        .expect(409);
      expect(reasonOf(edit.body)).toBe('not_editable');

      // Archived templates leave the default list.
      const active = (await http(managerS2).get('/checklists').expect(200)).body as {
        items: ChecklistBody[];
      };
      expect(active.items.map((item) => item.id)).not.toContain(template.id);
      const archived = (await http(managerS2).get('/checklists?status=ARCHIVED').expect(200))
        .body as { items: ChecklistBody[] };
      expect(archived.items.map((item) => item.id)).toContain(template.id);
    });

    it('restoring makes it editable again', async () => {
      template = (
        await http(managerS2)
          .post(`/checklists/${template.id}/transitions`, {
            action: 'restore',
            version: template.version,
          })
          .expect(200)
      ).body as ChecklistBody;
      expect(template).toMatchObject({ status: 'ACTIVE', canManage: true });
    });
  });

  // ------------------------------------------------------------ readers

  describe('readers', () => {
    it('a reader of S1 sees the tenant templates and S1’s, changes nothing', async () => {
      const all = (await http(tenantManager).get('/checklists?pageSize=100').expect(200)).body as {
        items: ChecklistBody[];
      };
      const ofS2 = all.items.filter((item) => item.site?.id === id.S2).map((item) => item.id);
      const visible = all.items.filter((item) => item.site?.id !== id.S2).map((item) => item.id);
      expect(ofS2.length).toBeGreaterThan(0);
      await expectListLimitedToScope(app, `${BASE}?pageSize=100`, readerS1, {
        visibleIds: visible,
        hiddenIds: ofS2,
      });
      const mine = (await http(readerS1).get('/checklists?pageSize=100').expect(200)).body as {
        items: ChecklistBody[];
      };
      expect(mine.items.every((item) => !item.canManage)).toBe(true);
    });

    it('a manager of S1 reads a tenant template but cannot change it', async () => {
      const list = (await http(managerS1).get('/checklists?level=tenant').expect(200)).body as {
        items: ChecklistBody[];
      };
      const tenantTemplate = await templateOf(managerS1, list.items[0]?.id ?? '');
      expect(tenantTemplate).toMatchObject({ canManage: false, availableActions: [] });
      const draft = await draftOf(managerS1, tenantTemplate);
      expect(draft).toMatchObject({ canEdit: false, availableActions: [] });
      await http(managerS1)
        .patch(`/checklists/${tenantTemplate.id}/versions/${draft.id}`, {
          version: draft.version,
          definition: complete(),
        })
        .expect(403);
      await http(managerS1).post(`/checklists/${tenantTemplate.id}/versions`).expect(403);
    });

    it('searches by number and by title', async () => {
      const byNumber = (await http(tenantManager).get('/checklists?search=chk-0001').expect(200))
        .body as { items: ChecklistBody[] };
      expect(byNumber.items.map((item) => item.number)).toEqual(['CHK-0001']);
      const byTitle = (await http(tenantManager).get('/checklists?search=Poste').expect(200))
        .body as { items: ChecklistBody[] };
      expect(byTitle.items.map((item) => item.number)).toEqual(['CHK-0001']);
    });
  });

  // ------------------------------------------------------------ CC-1 / CC-2 / scope

  describe('isolation and permissions', () => {
    let onS1: ChecklistBody;
    let onS1Version: VersionBody;
    let onS2: ChecklistBody;
    let onS2Version: VersionBody;

    beforeAll(async () => {
      onS1 = await createTemplate(tenantManager, complete(), id.S1, labels('Isolation S1'));
      onS2 = await createTemplate(tenantManager, complete(), id.S2, labels('Isolation S2'));
      onS1Version = await draftOf(tenantManager, onS1);
      onS2Version = await draftOf(tenantManager, onS2);
    });

    const routes = (template: ChecklistBody, version: VersionBody): EndpointCase[] => [
      { method: 'get', url: `${BASE}/${template.id}` },
      {
        method: 'patch',
        url: `${BASE}/${template.id}`,
        body: { version: template.version, title: labels('X') },
      },
      {
        method: 'post',
        url: `${BASE}/${template.id}/transitions`,
        body: { action: 'archive', version: template.version, reason: 'x' },
      },
      { method: 'get', url: `${BASE}/${template.id}/history` },
      { method: 'post', url: `${BASE}/${template.id}/versions`, body: {} },
      { method: 'get', url: `${BASE}/${template.id}/versions/${version.id}` },
      {
        method: 'patch',
        url: `${BASE}/${template.id}/versions/${version.id}`,
        body: { version: version.version, definition: complete() },
      },
      {
        method: 'post',
        url: `${BASE}/${template.id}/versions/${version.id}/transitions`,
        body: { action: 'publish', version: version.version },
      },
    ];

    it('CC-2: checklist routes need checklist:read or checklist:manage', async () => {
      const create = {
        method: 'post' as const,
        url: BASE,
        body: { title: labels('X'), definition: complete(), siteId: id.S1 },
      };
      const all: EndpointCase[] = [
        { method: 'get', url: BASE },
        { method: 'get', url: `${BASE}/places` },
        create,
        ...routes(onS1, onS1Version),
      ];
      for (const route of all) await expectPermissionRequired(app, route, nobody);
      // Reading does not allow managing.
      for (const route of [
        { method: 'get' as const, url: `${BASE}/places` },
        create,
        ...routes(onS1, onS1Version).filter((route) => route.method !== 'get'),
      ]) {
        await expectPermissionRequired(app, route, readerS1);
      }
    });

    it('CC-1: a user of another tenant gets the answer of an unknown template', async () => {
      for (const route of routes(onS1, onS1Version)) {
        await expectInvisibleAcrossTenants(
          app,
          route,
          route.url.replace(onS1.id, uuidv7()),
          tokenB,
        );
      }
      await expectListExcludes(app, BASE, tokenB, [onS1.id, onS2.id]);
      await http(tokenB)
        .post('/checklists', { title: labels('X'), definition: complete(), siteId: id.S1 })
        .expect(404);
      // A version of another template is unknown under this one.
      await http(tenantManager)
        .get(`/checklists/${onS2.id}/versions/${onS1Version.id}`)
        .expect(404);
    });

    it('scope: a holder of S1 neither sees nor changes a template of S2', async () => {
      for (const route of routes(onS2, onS2Version)) {
        await expectInvisibleOutsideScope(
          app,
          route,
          route.url.replace(onS2.id, uuidv7()),
          managerS1,
        );
      }
      await expectListExcludes(app, BASE, readerS1, [onS2.id]);
    });
  });
});
