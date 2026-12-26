import {
  OFFLINE_PACK_FORMAT,
  OFFLINE_PACK_LIMITS,
  type OfflinePack,
  PERMISSIONS,
  type PermissionKey,
  type PermitTypeDefinition,
  todayIn,
  utcToZonedLocal,
} from '@qhse/shared';
import type pg from 'pg';
import request from 'supertest';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { uuidv7 } from '../src/tenancy/index.js';
import { createTestApp, type TestApp } from './create-test-app.js';
import { type Account, addUser, FakeClock, openSession, seedAccount } from './support/auth.js';
import { createOwnerClient, resetDatabase } from './support/db.js';
import { expectInvisibleAcrossTenants } from './support/endpoint-contract.js';

const ZONE = 'Africa/Brazzaville';
const SITE = { countryCode: 'CG', timeZone: ZONE, currencyCode: 'XAF' };
const HOUR = 3_600_000;
const {
  INCIDENT_REPORT,
  EQUIPMENT_READ,
  EQUIPMENT_CHECK,
  INSPECTION_READ,
  INSPECTION_PERFORM,
  PERMIT_READ,
  PERMIT_APPROVE,
} = PERMISSIONS;
const FIELD: readonly PermissionKey[] = [
  INCIDENT_REPORT,
  EQUIPMENT_READ,
  EQUIPMENT_CHECK,
  INSPECTION_READ,
  INSPECTION_PERFORM,
  PERMIT_READ,
];

const labels = (text: string) => ({ fr: `DÉMO ${text}`, en: `DEMO ${text}` });
const packUrl = (siteId: string) => `/api/v1/offline/sites/${siteId}/pack`;

/**
 * Offline packs per site (lot P5-03). Tenant A: C1 ── S1, S2, S3; tenant B: CB ── SB.
 * Each section of the pack follows one permission held on the site; the server clock is
 * fake, so that a permit can run out of time.
 */
describe('Offline packs per site (lot P5-03)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let clock: FakeClock;
  let adminA: Account;
  let tokenA: string;
  let tokenB: string;
  const id = {} as Record<'C1' | 'S1' | 'S2' | 'S3' | 'CB' | 'SB', string>;
  /** Holds every field permission on S1; inspector of the S1 inspection. */
  let field: Account;
  let fieldS1: string;
  /** Reports incidents on S1, nothing else. */
  let reporterS1: string;
  /** Holds every field permission on S2. */
  let fieldS2: string;
  /** Approves permits on S1. */
  let approverS1: string;
  let nobody: string;
  /** Performs inspections on S3, where more than the cap are planned. */
  let crowded: Account;
  let crowdedS3: string;
  let eventType: string;
  let equipmentId: string;
  let inspectionId: string;
  let permitId: string;
  let checklistId: string;

  const server = () => request(app.getHttpServer());
  const accounts = new Map<string, Account>();
  const latest = new Map<string, string>();
  const current = (token: string) => latest.get(token) ?? token;
  /** Moving the clock by hours outlives access tokens: every account signs in again. */
  async function advance(seconds: number): Promise<void> {
    clock.advance(seconds);
    app.get(RateLimiter).reset();
    for (const [first, account] of accounts) {
      latest.set(first, (await openSession(app, account)).accessToken);
    }
  }
  const http = (token: string) => {
    const auth = { Authorization: `Bearer ${current(token)}` };
    return {
      get: (url: string) => server().get(`/api/v1${url}`).set(auth),
      post: (url: string, body: object = {}) => server().post(`/api/v1${url}`).set(auth).send(body),
      put: (url: string, body: object) => server().put(`/api/v1${url}`).set(auth).send(body),
    };
  };
  const pack = (token: string, siteId: string) =>
    server()
      .get(packUrl(siteId))
      .set('Authorization', `Bearer ${current(token)}`);
  const packOf = async (token: string, siteId = id.S1) =>
    (await pack(token, siteId).expect(200)).body as OfflinePack;
  const today = () => todayIn(ZONE, clock.now());
  const local = (offsetHours: number) =>
    utcToZonedLocal(new Date(clock.now().getTime() + offsetHours * HOUR), ZONE);

  async function tokenOf(account: Account): Promise<string> {
    app.get(RateLimiter).reset();
    const token = (await openSession(app, account)).accessToken;
    accounts.set(token, account);
    return token;
  }
  let counter = 0;
  function accountWith(
    permissions: readonly PermissionKey[],
    scope?: { type: 'company' | 'site'; id: string },
  ): Promise<Account> {
    counter += 1;
    return addUser(owner, adminA, `offline-user${String(counter)}`, { permissions, scope });
  }
  const planInspection = async (siteId: string, inspectorId: string) =>
    (
      await http(tokenA)
        .post('/inspections', {
          siteId,
          templateId: checklistId,
          inspectorId,
          plannedDate: today(),
        })
        .expect(201)
    ).body as { id: string; version: number };

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'offline-alpha', { administrator: true });
    const adminB = await seedAccount(owner, 'offline-bravo', { administrator: true });
    clock = new FakeClock();
    app = await createTestApp({}, { clock });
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
    id.S3 = await site(tokenA, id.C1, 'S3');
    id.CB = await company(tokenB, 'CB');
    id.SB = await site(tokenB, id.CB, 'SB');

    const s1 = { type: 'site', id: id.S1 } as const;
    field = await accountWith(FIELD, s1);
    fieldS1 = await tokenOf(field);
    reporterS1 = await tokenOf(await accountWith([INCIDENT_REPORT], s1));
    fieldS2 = await tokenOf(await accountWith(FIELD, { type: 'site', id: id.S2 }));
    approverS1 = await tokenOf(await accountWith([PERMIT_READ, PERMIT_APPROVE], s1));
    nobody = await tokenOf(await accountWith([]));
    crowded = await accountWith([INSPECTION_READ, INSPECTION_PERFORM], {
      type: 'site',
      id: id.S3,
    });
    crowdedS3 = await tokenOf(crowded);

    // Classification: one tenant value.
    eventType = (
      await http(tokenA)
        .post('/incident-classification/values', {
          kind: 'EVENT_TYPE',
          code: 'FALL',
          rank: 1,
          labels: labels('Chute'),
        })
        .expect(201)
    ).body.id as string;

    // Equipment of S1 with a check plan; one of S2.
    const category = (
      await http(tokenA)
        .post('/equipment-categories', {
          code: 'PUMP',
          labels: labels('Pompe'),
          measuringInstrument: false,
        })
        .expect(201)
    ).body.id as string;
    const checkType = (
      await http(tokenA)
        .post('/equipment-check-types', {
          code: 'VISUAL',
          labels: labels('Visuel'),
          kind: 'INSPECTION',
          intervalMonths: 1,
        })
        .expect(201)
    ).body.id as string;
    const equipment = async (siteId: string, name: string) =>
      (
        await http(tokenA)
          .post('/equipment', {
            siteId,
            categoryId: category,
            name: `DÉMO ${name}`,
            criticality: 'CRITICAL',
          })
          .expect(201)
      ).body.id as string;
    equipmentId = await equipment(id.S1, 'Pompe incendie');
    await equipment(id.S2, 'Pompe ailleurs');
    await http(tokenA)
      .post(`/equipment/${equipmentId}/check-plans`, {
        checkTypeId: checkType,
        mandatory: true,
        firstDueOn: today(),
      })
      .expect(201);

    // A published checklist; an inspection of S1 planned for `field`.
    const template = (
      await http(tokenA)
        .post('/checklists', {
          title: labels('Tournée'),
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
    await http(tokenA)
      .post(`/checklists/${template.id}/versions/${template.draft.id}/transitions`, {
        action: 'publish',
        version: 1,
      })
      .expect(200);
    checklistId = template.id;
    inspectionId = (await planInspection(id.S1, field.userId)).id;

    // A simple permit of S1, approved: it starts in an hour and ends in seven.
    const definition: PermitTypeDefinition = {
      maxDurationHours: 8,
      extensions: { maxCount: 1, maxHours: 4 },
      approvals: {
        steps: [{ id: uuidv7(), permission: PERMIT_APPROVE, count: 1 }],
        separationOfDuties: true,
      },
      qualificationTypeIds: [],
      taskAnalysisRequired: false,
      checklistTemplateId: null,
      lockoutRequired: false,
      contractorsClearedRequired: false,
    };
    const type = (
      await http(tokenA)
        .post('/permit-types', { code: 'SIMPLE', title: labels('Simple'), definition })
        .expect(201)
    ).body as { id: string; draft: { id: string } };
    await http(tokenA)
      .post(`/permit-types/${type.id}/versions/${type.draft.id}/transitions`, {
        action: 'publish',
        version: 1,
      })
      .expect(200);
    const worker = (
      await http(tokenA)
        .post('/people', {
          siteId: id.S1,
          employerId: id.C1,
          lastName: 'DÉMO Soudeur',
          firstName: 'DÉMO',
        })
        .expect(201)
    ).body.id as string;
    await http(tokenA)
      .post(`/people/${worker}/fitness`, {
        status: 'FIT',
        assessedOn: '2025-01-01',
        validUntil: '2099-12-31',
      })
      .expect(201);
    const draft = (
      await http(tokenA)
        .post('/permits', {
          siteId: id.S1,
          permitTypeId: type.id,
          location: 'DÉMO Zone A',
          description: 'DÉMO Soudure sur la ligne 2',
          startsAtLocal: local(1),
          endsAtLocal: local(7),
          responsiblePersonId: worker,
          workerIds: [worker],
        })
        .expect(201)
    ).body as { id: string; version: number };
    const submitted = (
      await http(tokenA)
        .post(`/permits/${draft.id}/transitions`, { action: 'submit', version: draft.version })
        .expect(200)
    ).body as { version: number };
    await http(approverS1)
      .post(`/permits/${draft.id}/transitions`, { action: 'approve', version: submitted.version })
      .expect(200);
    permitId = draft.id;
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  it('a holder of every field permission on S1 receives the four sections of S1', async () => {
    const body = await packOf(fieldS1);
    expect(body).toMatchObject({
      format: OFFLINE_PACK_FORMAT,
      site: { id: id.S1, name: 'Site S1', companyName: 'Company C1', timeZone: ZONE },
    });
    expect(body.site.today).toBe(today());
    expect(body.classification?.map((value) => value.id)).toEqual([eventType]);
    expect(body.equipment?.canRecordChecks).toBe(true);
    expect(body.equipment?.items.map((item) => item.id)).toEqual([equipmentId]);
    const [item] = body.equipment?.items ?? [];
    expect(item?.label).toMatch(/^[\w-]{22}$/);
    expect(item?.plans).toHaveLength(1);
    expect(item?.availability).toBeDefined();
    expect(body.inspections?.map((inspection) => inspection.id)).toEqual([inspectionId]);
    expect(body.permits?.map((permit) => permit.id)).toEqual([permitId]);
    const [permit] = body.permits ?? [];
    expect(permit?.status).toBe('APPROVED');
    // A pack is read-only: no action of the moment travels with it.
    expect(permit).not.toHaveProperty('availableActions');
    expect(permit).not.toHaveProperty('canEdit');
  });

  it('CC-2: a section whose permission is not held on the site is null; with none, the site answers 404', async () => {
    const reporter = await packOf(reporterS1);
    expect(reporter.classification?.map((value) => value.id)).toEqual([eventType]);
    expect([reporter.equipment, reporter.inspections, reporter.permits]).toEqual([
      null,
      null,
      null,
    ]);

    // Inspections assigned to someone else are not the caller's to perform.
    const admin = await packOf(tokenA);
    expect(admin.inspections).toEqual([]);
    expect(admin.equipment?.items.map((item) => item.id)).toEqual([equipmentId]);

    const unknown = await pack(nobody, uuidv7()).expect(404);
    const refused = await pack(nobody, id.S1).expect(404);
    expect({ ...refused.body, requestId: undefined }).toEqual({
      ...unknown.body,
      requestId: undefined,
    });
    expect(refused.body).toMatchObject({ code: 'NOT_FOUND' });
    const anonymous = await server().get(packUrl(id.S1)).expect(401);
    expect(anonymous.body).toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('CC-1: a site of tenant A answers tenant B as an unknown site', async () => {
    await expectInvisibleAcrossTenants(
      app,
      { method: 'get', url: packUrl(id.S1) },
      packUrl(uuidv7()),
      tokenB,
    );
  });

  it('scope: a holder of S2 gets the pack of S2 only, and S1 answers as an unknown site', async () => {
    const s2 = await packOf(fieldS2, id.S2);
    expect(s2.site.id).toBe(id.S2);
    expect(JSON.stringify(s2)).not.toContain(equipmentId);
    expect(s2.equipment?.items).toHaveLength(1);
    expect(s2.inspections).toEqual([]);
    expect(s2.permits).toEqual([]);
    const refused = await pack(fieldS2, id.S1).expect(404);
    expect(refused.body).toMatchObject({ code: 'NOT_FOUND' });
    await pack(fieldS1, id.S2).expect(404);
  });

  describe('sites offered to a device (lot P5-06)', () => {
    const sitesOf = async (token: string) =>
      (
        (await http(token).get('/offline/sites').expect(200)).body as {
          items: { id: string; name: string; companyName: string; timeZone: string }[];
        }
      ).items;

    it('scope: a holder on one site is offered that site only; a tenant-wide holder every active site', async () => {
      expect(await sitesOf(fieldS1)).toEqual([
        { id: id.S1, name: 'Site S1', companyName: 'Company C1', timeZone: ZONE },
      ]);
      expect((await sitesOf(fieldS2)).map((site) => site.id)).toEqual([id.S2]);
      expect((await sitesOf(approverS1)).map((site) => site.id)).toEqual([id.S1]);
      expect((await sitesOf(crowdedS3)).map((site) => site.id)).toEqual([id.S3]);
      // An archived site is offered to nobody.
      const archived = (
        await http(tokenA)
          .post('/sites', { companyId: id.C1, code: 'S9', name: 'Site S9', ...SITE })
          .expect(201)
      ).body.id as string;
      await http(tokenA).post(`/sites/${archived}/archive`).expect(200);
      expect((await sitesOf(tokenA)).map((site) => site.id)).toEqual([id.S1, id.S2, id.S3]);
    });

    it('CC-2: without any permission of the pack the list is empty; without a session, 401', async () => {
      expect(await sitesOf(nobody)).toEqual([]);
      await server().get('/api/v1/offline/sites').expect(401);
    });

    it('CC-1: a user of tenant B is offered the sites of tenant B only', async () => {
      expect((await sitesOf(tokenB)).map((site) => site.id)).toEqual([id.SB]);
    });
  });

  it('an unchanged pack answers 304 to its tag; a change gives a new tag', async () => {
    const first = await pack(fieldS1, id.S1).expect(200);
    const tag = first.headers['etag'] as string;
    expect(tag).toMatch(/^"[\w-]+"$/);
    expect(first.headers['cache-control']).toBe('private, no-cache');

    const again = await pack(fieldS1, id.S1).set('If-None-Match', tag).expect(304);
    expect(again.text).toBe('');
    await pack(fieldS1, id.S1).set('If-None-Match', `W/${tag}`).expect(304);
    await pack(fieldS1, id.S1).set('If-None-Match', '"other"').expect(200);
    // Another account sees other sections: its tag differs.
    const reporter = await pack(reporterS1, id.S1).set('If-None-Match', tag).expect(200);
    expect(reporter.headers['etag']).not.toBe(tag);

    const value = (
      await http(tokenA)
        .post('/incident-classification/values', {
          kind: 'EVENT_TYPE',
          code: 'SLIP',
          rank: 2,
          labels: labels('Glissade'),
        })
        .expect(201)
    ).body.id as string;
    const changed = await pack(fieldS1, id.S1).set('If-None-Match', tag).expect(200);
    expect(changed.headers['etag']).not.toBe(tag);
    expect((changed.body as OfflinePack).classification?.map((v) => v.id)).toContain(value);
  });

  it('what leaves the site leaves the next pack: decommissioned equipment, completed inspection, expired permit', async () => {
    const equipment = (await http(tokenA).get(`/equipment/${equipmentId}`).expect(200)).body as {
      version: number;
    };
    await http(tokenA)
      .post(`/equipment/${equipmentId}/transitions`, {
        action: 'decommission',
        version: equipment.version,
        reason: 'DÉMO Réformée',
      })
      .expect(200);

    const planned = (await http(fieldS1).get(`/inspections/${inspectionId}`).expect(200)).body as {
      version: number;
    };
    const started = (
      await http(fieldS1)
        .post(`/inspections/${inspectionId}/transitions`, {
          action: 'start',
          version: planned.version,
        })
        .expect(200)
    ).body as { checklist: { definition: { sections: { points: { id: string }[] }[] } } };
    // A started inspection is still to be performed: it stays in the pack.
    expect((await packOf(fieldS1)).inspections?.map((i) => i.id)).toEqual([inspectionId]);
    const pointId = started.checklist.definition.sections[0]?.points[0]?.id ?? '';
    await http(fieldS1)
      .put(`/inspections/${inspectionId}/answers/${pointId}`, {
        version: null,
        answer: { type: 'CONFORMITY', value: 'COMPLIANT' },
      })
      .expect(200);
    const ready = (await http(fieldS1).get(`/inspections/${inspectionId}`).expect(200)).body as {
      version: number;
    };
    await http(fieldS1)
      .post(`/inspections/${inspectionId}/transitions`, {
        action: 'complete',
        version: ready.version,
      })
      .expect(200);

    const before = await packOf(fieldS1);
    expect(before.equipment?.items).toEqual([]);
    expect(before.inspections).toEqual([]);
    expect(before.permits?.map((permit) => permit.id)).toEqual([permitId]);

    // Past its end, the approved permit has expired at the server clock.
    await advance(8 * 3600);
    const after = await packOf(fieldS1);
    expect(after.permits).toEqual([]);
    expect(after.site.today).toBe(today());
  });

  it(`beyond a cap the pack is refused with 413, never cut short (${String(OFFLINE_PACK_LIMITS.inspections)} inspections)`, async () => {
    for (let n = 0; n < OFFLINE_PACK_LIMITS.inspections; n += 1) {
      await planInspection(id.S3, crowded.userId);
    }
    const full = await packOf(crowdedS3, id.S3);
    expect(full.inspections).toHaveLength(OFFLINE_PACK_LIMITS.inspections);

    await planInspection(id.S3, crowded.userId);
    const refused = await pack(crowdedS3, id.S3).expect(413);
    expect(refused.body).toMatchObject({
      code: 'BAD_REQUEST',
      details: {
        reason: 'offline_pack_too_large',
        list: 'inspections',
        max: OFFLINE_PACK_LIMITS.inspections,
      },
    });
  });
});
