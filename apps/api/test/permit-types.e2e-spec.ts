import { PERMISSIONS, type PermissionKey, type PermitTypeDefinition } from '@qhse/shared';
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
  expectPermissionRequired,
} from './support/endpoint-contract.js';
import { asTenant, sqlState } from './support/tenants.js';

const SITE = { countryCode: 'CG', timeZone: 'Africa/Brazzaville', currencyCode: 'XAF' };
const { PERMIT_TYPE_READ: READ, PERMIT_TYPE_MANAGE: MANAGE } = PERMISSIONS;
const BASE = '/api/v1/permit-types';

const labels = (text: string) => ({ fr: `DÉMO ${text}`, en: `DEMO ${text}` });

interface VersionRef {
  id: string;
  number: number;
}
interface TypeBody {
  id: string;
  code: string;
  title: { fr: string; en: string };
  status: string;
  site: { id: string } | null;
  published: (VersionRef & { publishedAt: string }) | null;
  draft: VersionRef | null;
  canManage: boolean;
  version: number;
  availableActions: string[];
  versions: (VersionRef & { status: string })[];
}
interface VersionBody extends VersionRef {
  permitTypeId: string;
  code: string;
  status: string;
  definition: PermitTypeDefinition;
  references: {
    qualificationTypes: { id: string; code: string; archived: boolean }[];
    checklist: { id: string; number: string } | null;
  };
  gaps: { kind: string; id?: string; step?: number }[];
  version: number;
  availableActions: string[];
  canEdit: boolean;
}
interface ResolvedBody {
  id: string;
  code: string;
  siteId: string | null;
  versionId: string;
  versionNumber: number;
}

/**
 * Permit types and their activation conditions, versioned (lot P3-05).
 * Tenant A: C1 ── S1, S2; tenant B: CB ── SB.
 */
describe('Permit types (lot P3-05)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let adminA: Account;
  let tokenA: string;
  let tokenB: string;
  const id = {} as Record<'C1' | 'S1' | 'S2' | 'CB' | 'SB', string>;
  /** Qualification types: in use, archived. */
  let hotWork: string;
  let retired: string;
  /** Published checklist templates: of the tenant, of S1, of S2. */
  let tenantChecklist: string;
  let checklistS1: string;
  let checklistS2: string;
  let tenantManager: string;
  let managerS1: string;
  let managerS2: string;
  let readerS1: string;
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
    return addUser(owner, adminA, `permit-type-user${String(counter)}`, { permissions, scope });
  }
  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, adminA.tenantId, async () => (await owner.query<T>(sql, values)).rows);

  function complete(overrides: Partial<PermitTypeDefinition> = {}): PermitTypeDefinition {
    return {
      maxDurationHours: 12,
      extensions: { maxCount: 1, maxHours: 4 },
      approvals: {
        steps: [{ id: uuidv7(), permission: 'permit:approve', count: 1 }],
        separationOfDuties: true,
      },
      qualificationTypeIds: [hotWork],
      taskAnalysisRequired: true,
      checklistTemplateId: tenantChecklist,
      lockoutRequired: false,
      contractorsClearedRequired: false,
      ...overrides,
    };
  }

  async function createType(
    token: string,
    code: string,
    definition: PermitTypeDefinition,
    siteId?: string,
  ): Promise<TypeBody> {
    return (
      await http(token)
        .post('/permit-types', {
          code,
          title: labels(code),
          definition,
          ...(siteId ? { siteId } : {}),
        })
        .expect(201)
    ).body as TypeBody;
  }
  const typeOf = async (token: string, typeId: string) =>
    (await http(token).get(`/permit-types/${typeId}`).expect(200)).body as TypeBody;
  const versionOf = async (token: string, typeId: string, versionId: string) =>
    (await http(token).get(`/permit-types/${typeId}/versions/${versionId}`).expect(200))
      .body as VersionBody;
  async function draftOf(token: string, type: TypeBody): Promise<VersionBody> {
    if (!type.draft) throw new Error('no draft');
    return versionOf(token, type.id, type.draft.id);
  }
  async function move(
    token: string,
    version: VersionBody,
    action: string,
    reason?: string,
  ): Promise<VersionBody> {
    return (
      await http(token)
        .post(`/permit-types/${version.permitTypeId}/versions/${version.id}/transitions`, {
          action,
          version: version.version,
          ...(reason ? { reason } : {}),
        })
        .expect(200)
    ).body as VersionBody;
  }
  async function published(token: string, code: string, siteId?: string): Promise<TypeBody> {
    const type = await createType(token, code, complete(), siteId);
    await move(token, await draftOf(token, type), 'publish');
    return typeOf(token, type.id);
  }

  async function publishedChecklist(title: string, siteId?: string): Promise<string> {
    const template = (
      await http(tokenA)
        .post('/checklists', {
          title: labels(title),
          ...(siteId ? { siteId } : {}),
          definition: {
            sections: [
              {
                id: uuidv7(),
                labels: labels('Vérifications'),
                points: [
                  {
                    id: uuidv7(),
                    labels: labels('Zone balisée'),
                    response: { type: 'CONFORMITY' },
                    required: true,
                    photoRequired: false,
                  },
                ],
              },
            ],
          },
        })
        .expect(201)
    ).body as { id: string; draft: { id: string } };
    const draft = (
      await http(tokenA).get(`/checklists/${template.id}/versions/${template.draft.id}`).expect(200)
    ).body as { version: number };
    await http(tokenA)
      .post(`/checklists/${template.id}/versions/${template.draft.id}/transitions`, {
        action: 'publish',
        version: draft.version,
      })
      .expect(200);
    return template.id;
  }

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'permit-type-alpha', { administrator: true });
    const adminB = await seedAccount(owner, 'permit-type-bravo', { administrator: true });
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

    const qualificationType = async (code: string) =>
      (
        await http(tokenA)
          .post('/qualification-types', {
            code,
            labels: labels(code),
            defaultValidityMonths: 12,
          })
          .expect(201)
      ).body.id as string;
    hotWork = await qualificationType('HOT_WORK');
    retired = await qualificationType('RETIRED_TYPE');
    await http(tokenA).post(`/qualification-types/${retired}/archive`).expect(200);
    tenantChecklist = await publishedChecklist('Avant activation');
    checklistS1 = await publishedChecklist('Avant activation S1', id.S1);
    checklistS2 = await publishedChecklist('Avant activation S2', id.S2);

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

  describe('creation', () => {
    it('a manager of the whole tenant creates a tenant type with its first draft', async () => {
      const type = await createType(tenantManager, 'hot_work', complete());
      expect(type).toMatchObject({
        code: 'HOT_WORK',
        status: 'ACTIVE',
        site: null,
        published: null,
        draft: { number: 1 },
        canManage: true,
        availableActions: ['archive'],
      });
      const draft = await draftOf(tenantManager, type);
      expect(draft).toMatchObject({
        status: 'DRAFT',
        code: 'HOT_WORK',
        gaps: [],
        canEdit: true,
        availableActions: ['publish'],
        references: {
          qualificationTypes: [{ id: hotWork, code: 'HOT_WORK', archived: false }],
          checklist: { id: tenantChecklist },
        },
      });
    });

    it('a code is used once per place; a site may reuse a tenant code', async () => {
      const again = await http(tenantManager)
        .post('/permit-types', { code: 'HOT_WORK', title: labels('X'), definition: complete() })
        .expect(409);
      expect(reasonOf(again.body)).toBe('code_taken');
      await createType(managerS1, 'HOT_WORK', complete(), id.S1);
      const twice = await http(managerS1)
        .post('/permit-types', {
          code: 'HOT_WORK',
          title: labels('X'),
          definition: complete(),
          siteId: id.S1,
        })
        .expect(409);
      expect(reasonOf(twice.body)).toBe('code_taken');
    });

    it('a tenant type needs the permission on the whole tenant; a site type, on the site', async () => {
      const refused = await http(managerS1)
        .post('/permit-types', { code: 'X_TYPE', title: labels('X'), definition: complete() })
        .expect(403);
      expect(reasonOf(refused.body)).toBe('outside_scope');
      await http(managerS1)
        .post('/permit-types', {
          code: 'X_TYPE',
          title: labels('X'),
          definition: complete(),
          siteId: id.S2,
        })
        .expect(404);
    });

    it('offers the tenant and the sites of the caller’s scope, and what a draft may require there', async () => {
      const places = (await http(managerS1).get('/permit-types/places').expect(200)).body as {
        tenant: boolean;
        sites: { id: string }[];
      };
      expect(places).toMatchObject({ tenant: false, sites: [{ id: id.S1 }] });
      const ofS1 = (await http(managerS1).get(`/permit-types/options?siteId=${id.S1}`).expect(200))
        .body as { qualificationTypes: { id: string }[]; checklists: { id: string }[] };
      expect(ofS1.qualificationTypes.map((type) => type.id)).toEqual([hotWork]);
      expect(ofS1.checklists.map((checklist) => checklist.id).sort()).toEqual(
        [tenantChecklist, checklistS1].sort(),
      );
      const ofTenant = (await http(tenantManager).get('/permit-types/options').expect(200))
        .body as { checklists: { id: string }[] };
      expect(ofTenant.checklists.map((checklist) => checklist.id)).toEqual([tenantChecklist]);
      expect(reasonOf((await http(managerS1).get('/permit-types/options').expect(403)).body)).toBe(
        'outside_scope',
      );
      await http(managerS1).get(`/permit-types/options?siteId=${id.S2}`).expect(404);
    });

    it('a retried creation gives the same type back; another author gets id_taken', async () => {
      const body = {
        id: uuidv7(),
        code: 'RETRY',
        title: labels('Reprise'),
        definition: complete(),
        siteId: id.S2,
      };
      const first = (await http(managerS2).post('/permit-types', body).expect(201))
        .body as TypeBody;
      const replay = (await http(managerS2).post('/permit-types', body).expect(201))
        .body as TypeBody;
      expect(replay.id).toBe(first.id);
      expect(
        reasonOf((await http(tenantManager).post('/permit-types', body).expect(409)).body),
      ).toBe('id_taken');
    });

    it('validates the definition and the code', async () => {
      const invalid = [
        { code: 'OK_CODE', definition: { ...complete(), maxDurationHours: 0 } },
        {
          code: 'OK_CODE',
          definition: {
            ...complete(),
            approvals: {
              steps: [{ id: uuidv7(), permission: 'permit:anything', count: 1 }],
              separationOfDuties: true,
            },
          },
        },
        {
          code: 'OK_CODE',
          definition: { ...complete(), qualificationTypeIds: [hotWork, hotWork] },
        },
        { code: '9BAD', definition: complete() },
      ];
      for (const body of invalid) {
        await http(tenantManager)
          .post('/permit-types', { ...body, title: labels('X') })
          .expect(400);
      }
    });
  });

  describe('drafts and publication', () => {
    let type: TypeBody;

    beforeAll(async () => {
      type = await createType(
        managerS1,
        'CONFINED',
        complete({
          maxDurationHours: null,
          extensions: { maxCount: 2, maxHours: null },
          qualificationTypeIds: [hotWork, retired, uuidv7()],
          // A template of another site does not apply here.
          checklistTemplateId: checklistS2,
        }),
        id.S1,
      );
    });

    it('an incoherent configuration lists its gaps and cannot be published', async () => {
      const draft = await draftOf(managerS1, type);
      expect(draft.gaps).toEqual([
        { kind: 'max_duration' },
        { kind: 'extensions' },
        { kind: 'qualification_type', id: retired },
        { kind: 'qualification_type', id: draft.definition.qualificationTypeIds[2] },
        { kind: 'checklist' },
      ]);
      expect(draft.references.qualificationTypes.map((ref) => ref.archived)).toEqual([false, true]);
      expect(draft.availableActions).toEqual([]);
      const refused = await http(managerS1)
        .post(`/permit-types/${type.id}/versions/${draft.id}/transitions`, {
          action: 'publish',
          version: draft.version,
        })
        .expect(409);
      expect(reasonOf(refused.body)).toBe('permit_type_incomplete');
      expect(refused.body.details.gaps).toHaveLength(5);
    });

    it('a draft is replaced whole, with the version read', async () => {
      const draft = await draftOf(managerS1, type);
      const saved = (
        await http(managerS1)
          .patch(`/permit-types/${type.id}/versions/${draft.id}`, {
            version: draft.version,
            definition: complete({ checklistTemplateId: checklistS1 }),
          })
          .expect(200)
      ).body as VersionBody;
      expect(saved).toMatchObject({ gaps: [], availableActions: ['publish'] });
      const stale = await http(managerS1)
        .patch(`/permit-types/${type.id}/versions/${draft.id}`, {
          version: draft.version,
          definition: complete(),
        })
        .expect(409);
      expect(reasonOf(stale.body)).toBe('stale_version');
    });

    it('a published version is immutable, through the API and in the database', async () => {
      const version = await move(managerS1, await draftOf(managerS1, type), 'publish');
      expect(version).toMatchObject({ status: 'PUBLISHED', canEdit: false, gaps: [] });
      expect(version.availableActions).toEqual(['retire']);
      const refused = await http(managerS1)
        .patch(`/permit-types/${type.id}/versions/${version.id}`, {
          version: version.version,
          definition: complete(),
        })
        .expect(409);
      expect(reasonOf(refused.body)).toBe('not_draft');
      expect(
        await sqlState(() =>
          sqlA(
            `UPDATE permit_type_versions SET definition = jsonb_set(definition, '{maxDurationHours}', '1') WHERE id = $1`,
            [version.id],
          ),
        ),
      ).not.toBeNull();
      expect(
        await sqlState(() => sqlA(`DELETE FROM permit_type_versions WHERE id = $1`, [version.id])),
      ).not.toBeNull();
      expect(
        await sqlState(() =>
          sqlA(`UPDATE permit_types SET code = 'OTHER' WHERE id = $1`, [type.id]),
        ),
      ).not.toBeNull();
      expect(
        await sqlState(() => sqlA(`DELETE FROM permit_types WHERE id = $1`, [type.id])),
      ).not.toBeNull();
    });

    it('a new draft copies the published version; publishing it retires the previous one', async () => {
      const created = (
        await http(managerS1).post(`/permit-types/${type.id}/versions`, {}).expect(201)
      ).body as VersionBody;
      expect(created).toMatchObject({ number: 2, status: 'DRAFT' });
      expect(created.definition.checklistTemplateId).toBe(checklistS1);
      expect(
        reasonOf(
          (await http(managerS1).post(`/permit-types/${type.id}/versions`, {}).expect(409)).body,
        ),
      ).toBe('draft_exists');
      await move(managerS1, created, 'publish');
      type = await typeOf(managerS1, type.id);
      expect(type.versions.map((version) => [version.number, version.status])).toEqual([
        [2, 'PUBLISHED'],
        [1, 'RETIRED'],
      ]);
    });

    it('the database refuses to publish without a duration or an approval', async () => {
      const draft = (
        await http(managerS1).post(`/permit-types/${type.id}/versions`, {}).expect(201)
      ).body as VersionBody;
      await sqlA(
        `UPDATE permit_type_versions SET definition = jsonb_set(definition, '{approvals,steps}', '[]') WHERE id = $1`,
        [draft.id],
      );
      expect(
        await sqlState(() =>
          sqlA(
            `UPDATE permit_type_versions SET status = 'PUBLISHED', published_at = now(), published_by = created_by WHERE id = $1`,
            [draft.id],
          ),
        ),
      ).toBe('23514');
      const reread = await versionOf(managerS1, type.id, draft.id);
      expect(reread.gaps).toEqual([{ kind: 'no_approval' }]);
    });

    it('retiring needs a reason; the history tells every step', async () => {
      const current = await typeOf(managerS1, type.id);
      const version = await versionOf(managerS1, type.id, current.published?.id ?? '');
      const missing = await http(managerS1)
        .post(`/permit-types/${type.id}/versions/${version.id}/transitions`, {
          action: 'retire',
          version: version.version,
        })
        .expect(400);
      expect(reasonOf(missing.body)).toBe('reason_required');
      await move(managerS1, version, 'retire', 'DÉMO remplacé par une procédure de site');
      const history = (await http(readerS1).get(`/permit-types/${type.id}/history`).expect(200))
        .body as { action: string; versionNumber: number | null; reason: string | null }[];
      expect(history.map((entry) => entry.action)).toEqual([
        'permit_type.created',
        'permit_type.draft_updated',
        'permit_type.version_published',
        'permit_type.draft_created',
        'permit_type.version_retired',
        'permit_type.version_published',
        'permit_type.draft_created',
        'permit_type.version_retired',
      ]);
      expect(history.at(-1)).toMatchObject({
        versionNumber: 2,
        reason: 'DÉMO remplacé par une procédure de site',
      });
    });
  });

  describe('archiving and resolution', () => {
    it('archiving needs a reason and freezes the type and its drafts', async () => {
      const type = await createType(tenantManager, 'ARCHIVED_TYPE', complete());
      const missing = await http(tenantManager)
        .post(`/permit-types/${type.id}/transitions`, { action: 'archive', version: type.version })
        .expect(400);
      expect(reasonOf(missing.body)).toBe('reason_required');
      const archived = (
        await http(tenantManager)
          .post(`/permit-types/${type.id}/transitions`, {
            action: 'archive',
            version: type.version,
            reason: 'DÉMO plus utilisé',
          })
          .expect(200)
      ).body as TypeBody;
      expect(archived).toMatchObject({
        status: 'ARCHIVED',
        canManage: false,
        availableActions: ['restore'],
      });
      const draft = await draftOf(tenantManager, archived);
      expect(draft).toMatchObject({ canEdit: false, availableActions: [] });
      const rename = await http(tenantManager)
        .patch(`/permit-types/${type.id}`, { version: archived.version, title: labels('Y') })
        .expect(409);
      expect(reasonOf(rename.body)).toBe('not_editable');
      const restored = (
        await http(tenantManager)
          .post(`/permit-types/${type.id}/transitions`, {
            action: 'restore',
            version: archived.version,
          })
          .expect(200)
      ).body as TypeBody;
      expect(restored).toMatchObject({ status: 'ACTIVE', canManage: true });
    });

    it('on a site, the site’s type of a code replaces the tenant’s, state included', async () => {
      const tenantHeight = await published(tenantManager, 'HEIGHT');
      const tenantElectric = await published(tenantManager, 'ELECTRIC');
      // A tenant type without a published version is not offered.
      await createType(tenantManager, 'DRAFT_ONLY', complete());
      const heightS1 = await published(managerS1, 'HEIGHT', id.S1);
      const electricS1 = await published(managerS1, 'ELECTRIC', id.S1);
      await http(managerS1)
        .post(`/permit-types/${electricS1.id}/transitions`, {
          action: 'archive',
          version: electricS1.version,
          reason: 'DÉMO pas de travaux électriques sur ce site',
        })
        .expect(200);

      const onS1 = (await http(readerS1).get(`/permit-types/resolved?siteId=${id.S1}`).expect(200))
        .body as ResolvedBody[];
      const codes = (list: ResolvedBody[]) => list.map((type) => [type.code, type.id]);
      expect(codes(onS1)).not.toContainEqual(['ELECTRIC', tenantElectric.id]);
      expect(codes(onS1)).toContainEqual(['HEIGHT', heightS1.id]);
      expect(codes(onS1)).not.toContainEqual(['DRAFT_ONLY', expect.any(String)]);
      expect(onS1.find((type) => type.code === 'HEIGHT')).toMatchObject({
        siteId: id.S1,
        versionId: heightS1.published?.id,
        versionNumber: 1,
      });
      const onS2 = (await http(managerS2).get(`/permit-types/resolved?siteId=${id.S2}`).expect(200))
        .body as ResolvedBody[];
      expect(codes(onS2)).toContainEqual(['HEIGHT', tenantHeight.id]);
      expect(codes(onS2)).toContainEqual(['ELECTRIC', tenantElectric.id]);
      // Outside the caller's scope: the answer of an unknown site.
      await http(readerS1).get(`/permit-types/resolved?siteId=${id.S2}`).expect(404);
    });
  });

  describe('readers', () => {
    it('a reader of S1 sees the tenant’s types and S1’s, changes nothing', async () => {
      const list = (await http(readerS1).get('/permit-types?pageSize=100').expect(200)).body as {
        items: TypeBody[];
      };
      expect(list.items.length).toBeGreaterThan(0);
      for (const item of list.items) {
        expect([null, id.S1]).toContain(item.site?.id ?? null);
        expect(item.canManage).toBe(false);
      }
      const search = (await http(readerS1).get('/permit-types?search=heig').expect(200)).body as {
        items: TypeBody[];
      };
      expect(search.items.map((item) => item.code)).toEqual(['HEIGHT', 'HEIGHT']);
    });
  });

  describe('isolation and permissions', () => {
    let onS1: TypeBody;
    let onS1Version: VersionBody;
    let onS2: TypeBody;
    let onS2Version: VersionBody;

    beforeAll(async () => {
      onS1 = await createType(tenantManager, 'ISOLATION', complete(), id.S1);
      onS2 = await createType(tenantManager, 'ISOLATION', complete(), id.S2);
      onS1Version = await draftOf(tenantManager, onS1);
      onS2Version = await draftOf(tenantManager, onS2);
    });

    const routes = (type: TypeBody, version: VersionBody): EndpointCase[] => [
      { method: 'get', url: `${BASE}/${type.id}` },
      {
        method: 'patch',
        url: `${BASE}/${type.id}`,
        body: { version: type.version, title: labels('X') },
      },
      {
        method: 'post',
        url: `${BASE}/${type.id}/transitions`,
        body: { action: 'archive', version: type.version, reason: 'x' },
      },
      { method: 'get', url: `${BASE}/${type.id}/history` },
      { method: 'post', url: `${BASE}/${type.id}/versions`, body: {} },
      { method: 'get', url: `${BASE}/${type.id}/versions/${version.id}` },
      {
        method: 'patch',
        url: `${BASE}/${type.id}/versions/${version.id}`,
        body: { version: version.version, definition: complete() },
      },
      {
        method: 'post',
        url: `${BASE}/${type.id}/versions/${version.id}/transitions`,
        body: { action: 'publish', version: version.version },
      },
    ];

    it('CC-2: permit type routes need permit-type:read or permit-type:manage', async () => {
      const create = {
        method: 'post' as const,
        url: BASE,
        body: { code: 'CC_TWO', title: labels('X'), definition: complete(), siteId: id.S1 },
      };
      const all: EndpointCase[] = [
        { method: 'get', url: BASE },
        { method: 'get', url: `${BASE}/places` },
        { method: 'get', url: `${BASE}/options?siteId=${id.S1}` },
        { method: 'get', url: `${BASE}/resolved?siteId=${id.S1}` },
        create,
        ...routes(onS1, onS1Version),
      ];
      for (const route of all) await expectPermissionRequired(app, route, nobody);
      for (const route of [
        { method: 'get' as const, url: `${BASE}/places` },
        { method: 'get' as const, url: `${BASE}/options?siteId=${id.S1}` },
        create,
        ...routes(onS1, onS1Version).filter((route) => route.method !== 'get'),
      ]) {
        await expectPermissionRequired(app, route, readerS1);
      }
    });

    it('CC-1: a user of another tenant gets the answer of an unknown permit type', async () => {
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
        .post('/permit-types', {
          code: 'FOREIGN',
          title: labels('X'),
          definition: complete(),
          siteId: id.S1,
        })
        .expect(404);
      await http(tokenB).get(`/permit-types/resolved?siteId=${id.S1}`).expect(404);
      await http(tokenB).get(`/permit-types/options?siteId=${id.S1}`).expect(404);
      await http(tenantManager)
        .get(`/permit-types/${onS2.id}/versions/${onS1Version.id}`)
        .expect(404);
    });

    it('scope: a holder of S1 neither sees nor changes a permit type of S2', async () => {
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
