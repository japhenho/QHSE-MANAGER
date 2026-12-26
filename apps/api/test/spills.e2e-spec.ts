import {
  type Paginated,
  PERMISSIONS,
  type PermissionKey,
  type SpillFormOptions,
  type SpillHistoryEntry,
  type SpillPhotoList,
  type SpillPhotoView,
  type SpillSummary,
  type SpillView,
  utcToZonedLocal,
} from '@qhse/shared';
import type pg from 'pg';
import request from 'supertest';
import { createHash } from 'node:crypto';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { uuidv7 } from '../src/tenancy/index.js';
import { createTestApp, type TestApp } from './create-test-app.js';
import {
  type Account,
  addUser,
  grantPermissions,
  openSession,
  seedAccount,
} from './support/auth.js';
import { createOwnerClient, resetDatabase } from './support/db.js';
import {
  type EndpointCase,
  expectInvisibleAcrossTenants,
  expectInvisibleOutsideScope,
  expectListLimitedToScope,
  expectPermissionRequired,
} from './support/endpoint-contract.js';
import { pdfText } from './support/pdf-text.js';
import { SAMPLE_FILES } from './support/sample-files.js';
import { asTenant, sqlState } from './support/tenants.js';

const P = PERMISSIONS;
const { SPILL_READ: READ, SPILL_REPORT: REPORT, SPILL_MANAGE: MANAGE } = P;
const API = '/api/v1';
const ZONE = 'Africa/Brazzaville';
const CHECK_VIOLATION = '23514';
const hoursAgo = (hours: number) => utcToZonedLocal(new Date(Date.now() - hours * 3_600_000), ZONE);

/**
 * Spills (lot P4-07). Every product, quantity and place here is invented: no regulatory
 * threshold (D-18). Tenant A: C1 ── S1, S2; tenant B: CB ── SB.
 */
describe('Spills (lot P4-07)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let adminA: Account;
  let tokenA: string;
  let tokenB: string;
  const id = {} as Record<'C1' | 'S1' | 'S2' | 'CB' | 'SB', string>;
  const value = {} as Record<'nearMiss' | 'minor', string>;
  /** Reads, reports and manages the spills of S1; reads its incidents. */
  let managerS1: string;
  /** Reads the spills of S1. */
  let readerS1: string;
  /** Reports spills on S1, and nothing else. */
  let reporterS1Account: Account;
  let reporterS1: string;
  /** Holds nothing. */
  let nobody: string;
  /** Reads, reports and manages the spills of S2 only. */
  let managerS2: string;
  let capaManagerAccount: Account;
  let capaManager: string;

  const server = () => request(app.getHttpServer());
  const http = (token: string) => {
    const auth = { Authorization: `Bearer ${token}` };
    return {
      get: (url: string) => server().get(`${API}${url}`).set(auth),
      post: (url: string, body: object = {}) => server().post(`${API}${url}`).set(auth).send(body),
      patch: (url: string, body: object) => server().patch(`${API}${url}`).set(auth).send(body),
    };
  };
  const reasonOf = (body: unknown) => (body as { details?: { reason?: string } }).details?.reason;
  const addPhoto = (
    token: string,
    spillId: string,
    fields: { id?: string; content?: Buffer; sha?: string } = {},
  ) => {
    let req = server()
      .post(`${API}/spills/${spillId}/photos`)
      .set('Authorization', `Bearer ${token}`);
    if (fields.sha !== undefined) req = req.set('X-Content-SHA256', fields.sha);
    if (fields.id) req = req.field('id', fields.id);
    return req.attach('file', fields.content ?? SAMPLE_FILES.png(), { filename: 'photo.png' });
  };

  async function tokenOf(account: Account): Promise<string> {
    app.get(RateLimiter).reset();
    return (await openSession(app, account)).accessToken;
  }
  let counter = 0;
  async function accountWith(
    permissions: readonly PermissionKey[],
    scope?: { type: 'company' | 'site'; id: string },
  ): Promise<Account> {
    counter += 1;
    return addUser(owner, adminA, `spill-user${String(counter)}`, { permissions, scope });
  }
  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, adminA.tenantId, async () => (await owner.query<T>(sql, values)).rows);

  async function declared(token: string, body: Record<string, unknown> = {}): Promise<SpillView> {
    return (
      await http(token)
        .post('/spills', {
          siteId: id.S1,
          occurredAtLocal: hoursAgo(2),
          product: 'DÉMO Gazole',
          estimatedQuantity: '120.5',
          unit: 'L',
          media: ['SOIL'],
          location: 'DÉMO Aire de dépotage',
          ...body,
        })
        .expect(201)
    ).body as SpillView;
  }
  const act = (token: string, spill: SpillView, action: string, reason?: string) =>
    http(token).post(`/spills/${spill.id}/transitions`, {
      action,
      version: spill.version,
      ...(reason === undefined ? {} : { reason }),
    });
  const edit = (token: string, spill: SpillView, body: Record<string, unknown>) =>
    http(token).patch(`/spills/${spill.id}`, { version: spill.version, ...body });
  /** Declared by `managerS1`, then taken to `CLEANED` with everything closure needs. */
  async function cleaned(): Promise<SpillView> {
    const spill = await declared(managerS1, {
      containmentMeasures: 'DÉMO Boudins absorbants posés',
      cleanupMeasures: 'DÉMO Terre souillée excavée',
      recoveredQuantity: '0',
    });
    const contained = (await act(managerS1, spill, 'contain').expect(200)).body as SpillView;
    return (await act(managerS1, contained, 'clean').expect(200)).body as SpillView;
  }
  async function submittedIncident(siteId: string): Promise<{ id: string; number: string }> {
    const draft = (
      await http(tokenA)
        .post('/incidents', {
          siteId,
          occurredAtLocal: hoursAgo(3),
          eventTypeId: value.nearMiss,
          severityId: value.minor,
          title: 'DÉMO Fuite sur flexible',
          description: 'DÉMO Égouttures au dépotage.',
        })
        .expect(201)
    ).body as { id: string; version: number };
    return (
      await http(tokenA)
        .post(`/incidents/${draft.id}/transitions`, { action: 'submit', version: draft.version })
        .expect(200)
    ).body as { id: string; number: string };
  }

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'spill-alpha', { administrator: true });
    const adminB = await seedAccount(owner, 'spill-bravo', { administrator: true });
    app = await createTestApp();
    tokenA = await tokenOf(adminA);
    tokenB = await tokenOf(adminB);
    const company = async (token: string, code: string) =>
      (
        await http(token)
          .post('/companies', { code, name: `DÉMO Entreprise ${code}` })
          .expect(201)
      ).body.id as string;
    const site = async (token: string, companyId: string, code: string) =>
      (
        await http(token)
          .post('/sites', {
            companyId,
            code,
            name: `DÉMO Site ${code}`,
            countryCode: 'CG',
            timeZone: ZONE,
            currencyCode: 'XAF',
          })
          .expect(201)
      ).body.id as string;
    id.C1 = await company(tokenA, 'C1');
    id.S1 = await site(tokenA, id.C1, 'S1');
    id.S2 = await site(tokenA, id.C1, 'S2');
    id.CB = await company(tokenB, 'CB');
    id.SB = await site(tokenB, id.CB, 'SB');
    const classify = async (kind: 'EVENT_TYPE' | 'SEVERITY', code: string) =>
      (
        await http(tokenA)
          .post('/incident-classification/values', {
            kind,
            code,
            rank: 1,
            labels: { fr: code, en: code },
          })
          .expect(201)
      ).body.id as string;
    value.nearMiss = await classify('EVENT_TYPE', 'NEAR_MISS');
    value.minor = await classify('SEVERITY', 'MINOR');

    const s1 = { type: 'site', id: id.S1 } as const;
    managerS1 = await tokenOf(await accountWith([READ, REPORT, MANAGE, P.INCIDENT_READ], s1));
    readerS1 = await tokenOf(await accountWith([READ], s1));
    reporterS1Account = await accountWith([REPORT], s1);
    reporterS1 = await tokenOf(reporterS1Account);
    nobody = await tokenOf(await accountWith([]));
    managerS2 = await tokenOf(
      await accountWith([READ, REPORT, MANAGE], { type: 'site', id: id.S2 }),
    );
    capaManagerAccount = await accountWith([P.CAPA_READ, P.CAPA_MANAGE, READ], s1);
    capaManager = await tokenOf(capaManagerAccount);
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  // ---------------------------------------------------------- access contract

  /** One of each route about one spill, on a spill of tenant A. */
  async function routesOnA(): Promise<EndpointCase[]> {
    const spill = await declared(managerS1);
    const photo = (await addPhoto(managerS1, spill.id).expect(201)).body as SpillPhotoView;
    const s = `${API}/spills/${spill.id}`;
    return [
      { method: 'get', url: s },
      { method: 'get', url: `${s}/history` },
      { method: 'get', url: `${s}/pdf` },
      { method: 'patch', url: s, body: { version: spill.version, product: 'DÉMO Fioul' } },
      {
        method: 'post',
        url: `${s}/transitions`,
        body: { action: 'contain', version: spill.version },
      },
      { method: 'get', url: `${s}/photos` },
      { method: 'post', url: `${s}/photos/${photo.id}/archive` },
      { method: 'post', url: `${s}/photos/${photo.id}/download-link` },
    ];
  }

  /** The same route with every identifier replaced by a random one. */
  const unknown = (url: string) =>
    url.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, () => uuidv7());

  it('CC-2: spill routes need spill permissions', async () => {
    const routes = await routesOnA();
    const lists: EndpointCase[] = [
      { method: 'get', url: `${API}/spills` },
      { method: 'get', url: `${API}/spills/options` },
      {
        method: 'post',
        url: `${API}/spills`,
        body: {
          siteId: id.S1,
          occurredAtLocal: hoursAgo(1),
          product: 'x',
          estimatedQuantity: '1',
          unit: 'L',
          media: ['SOIL'],
        },
      },
    ];
    for (const entry of [...routes, ...lists]) await expectPermissionRequired(app, entry, nobody);
    const spill = await declared(managerS1);
    await server().post(`${API}/spills/${spill.id}/photos`).expect(401);
    await addPhoto(nobody, spill.id).expect(403);
    // A reader changes nothing.
    await http(readerS1).get('/spills/options').expect(403);
    await edit(readerS1, spill, { product: 'DÉMO x' }).expect(403);
    await http(readerS1).post('/spills', { siteId: id.S1 }).expect(403);
    expect((await http(readerS1).get(`/spills/${spill.id}`).expect(200)).body).toMatchObject({
      canManage: false,
      availableActions: [],
    });
    expect(reasonOf((await act(readerS1, spill, 'contain').expect(403)).body)).toBe(
      'transition_forbidden',
    );
    expect(reasonOf((await addPhoto(readerS1, spill.id).expect(403)).body)).toBeUndefined();
    // Seen on S1 but managed on S2 only: outside the scope of the role.
    const mixed = await accountWith([READ], { type: 'site', id: id.S1 });
    await grantPermissions(owner, mixed, [MANAGE], { type: 'site', id: id.S2 });
    const refused = await edit(await tokenOf(mixed), spill, { product: 'DÉMO x' }).expect(403);
    expect(reasonOf(refused.body)).toBe('outside_scope');
  });

  it('CC-1: a user of another tenant gets the answer of an unknown spill', async () => {
    const routes = await routesOnA();
    for (const entry of routes) {
      await expectInvisibleAcrossTenants(app, entry, unknown(entry.url), tokenB);
    }
    const spill = await declared(managerS1);
    const foreign = await addPhoto(tokenB, spill.id).expect(404);
    const missing = await addPhoto(tokenB, uuidv7()).expect(404);
    expect({ ...foreign.body, requestId: undefined }).toEqual({
      ...missing.body,
      requestId: undefined,
    });
    expect((await http(tokenB).get('/spills').expect(200)).body).toMatchObject({
      items: [],
      total: 0,
    });
    // A site of tenant A is unknown in tenant B, and the other way round.
    const body = {
      occurredAtLocal: hoursAgo(1),
      product: 'DÉMO x',
      estimatedQuantity: '1',
      unit: 'L',
      media: ['SEA'],
    };
    await http(tokenB)
      .post('/spills', { ...body, siteId: id.S1 })
      .expect(404);
    await http(tokenA)
      .post('/spills', { ...body, siteId: id.SB })
      .expect(404);
  });

  it('scope: a holder of S1 neither sees nor changes the spills of S2', async () => {
    const onS2 = await declared(managerS2, { siteId: id.S2 });
    const photo = (await addPhoto(managerS2, onS2.id).expect(201)).body as SpillPhotoView;
    const s = `${API}/spills/${onS2.id}`;
    const routes: EndpointCase[] = [
      { method: 'get', url: s },
      { method: 'get', url: `${s}/history` },
      { method: 'get', url: `${s}/pdf` },
      { method: 'patch', url: s, body: { version: onS2.version, product: 'DÉMO x' } },
      { method: 'post', url: `${s}/transitions`, body: { action: 'contain', version: 1 } },
      { method: 'get', url: `${s}/photos` },
      { method: 'post', url: `${s}/photos/${photo.id}/archive` },
      { method: 'post', url: `${s}/photos/${photo.id}/download-link` },
    ];
    for (const entry of routes) {
      await expectInvisibleOutsideScope(app, entry, unknown(entry.url), managerS1);
    }
    await addPhoto(managerS1, onS2.id).expect(404);
    await http(managerS1)
      .post('/spills', {
        siteId: id.S2,
        occurredAtLocal: hoursAgo(1),
        product: 'DÉMO x',
        estimatedQuantity: '1',
        unit: 'L',
        media: ['SOIL'],
      })
      .expect(404);
    const onS1 = await declared(managerS1);
    await expectListLimitedToScope(app, `${API}/spills?pageSize=100`, managerS2, {
      visibleIds: [onS2.id],
      hiddenIds: [onS1.id],
    });
    const options = (await http(managerS2).get('/spills/options').expect(200))
      .body as SpillFormOptions;
    expect(options.sites.map((entry) => entry.id)).toEqual([id.S2]);
  });

  // ---------------------------------------------------------------- register

  it('a spill gets a server number, a time on the site clocks never in the future, and is never deleted', async () => {
    const local = hoursAgo(5);
    const spill = await declared(reporterS1, {
      occurredAtLocal: local,
      media: ['SOIL', 'FRESHWATER'],
      estimatedQuantity: '1250.305',
    });
    expect(spill).toMatchObject({
      number: expect.stringMatching(/^DEV-\d{4}$/),
      status: 'DECLARED',
      occurredAtLocal: local,
      estimatedQuantity: '1250.305',
      media: ['SOIL', 'FRESHWATER'],
      createdBy: { id: reporterS1Account.userId },
      canManage: false,
      blockers: ['containment_measures_missing'],
    });
    // The reporter alone declares; reading needs spill:read.
    await http(reporterS1).get(`/spills/${spill.id}`).expect(403);
    // A retried declaration gives the same spill back.
    const clientId = uuidv7();
    const first = await declared(reporterS1, { id: clientId });
    expect((await declared(reporterS1, { id: clientId })).number).toBe(first.number);
    await http(managerS1)
      .post('/spills', {
        id: clientId,
        siteId: id.S1,
        occurredAtLocal: hoursAgo(1),
        product: 'DÉMO x',
        estimatedQuantity: '1',
        unit: 'L',
        media: ['SOIL'],
      })
      .expect(409);
    // Never in the future, never a zero quantity, never twice the same medium.
    const future = await http(managerS1)
      .post('/spills', {
        siteId: id.S1,
        occurredAtLocal: utcToZonedLocal(new Date(Date.now() + 2 * 3_600_000), ZONE),
        product: 'DÉMO x',
        estimatedQuantity: '1',
        unit: 'L',
        media: ['SOIL'],
      })
      .expect(400);
    expect(reasonOf(future.body)).toBe('future_date');
    for (const wrong of [
      { estimatedQuantity: '0' },
      { estimatedQuantity: '1.2345' },
      { media: [] },
      { media: ['SOIL', 'SOIL'] },
      { unit: 'GAL' },
    ]) {
      await http(managerS1)
        .post('/spills', {
          siteId: id.S1,
          occurredAtLocal: hoursAgo(1),
          product: 'DÉMO x',
          estimatedQuantity: '1',
          unit: 'L',
          media: ['SOIL'],
          ...wrong,
        })
        .expect(400);
    }
    // The database agrees: never deleted, never after its declaration, number fixed.
    expect(await sqlState(() => sqlA('DELETE FROM spills WHERE id = $1', [spill.id]))).toBe(
      CHECK_VIOLATION,
    );
    expect(
      await sqlState(() =>
        sqlA(`UPDATE spills SET occurred_at = created_at + interval '1 hour' WHERE id = $1`, [
          spill.id,
        ]),
      ),
    ).toBe(CHECK_VIOLATION);
    expect(
      await sqlState(() => sqlA(`UPDATE spills SET number = 'DEV-9999' WHERE id = $1`, [spill.id])),
    ).toBe(CHECK_VIOLATION);
    // Listed, filtered by medium and searched by product.
    const listed = (
      await http(managerS1).get('/spills?medium=FRESHWATER&search=gazole&pageSize=100').expect(200)
    ).body as Paginated<SpillSummary>;
    expect(listed.items.map((item) => item.id)).toContain(spill.id);
    expect(listed.items.every((item) => item.media.includes('FRESHWATER'))).toBe(true);
  });

  it('each step needs its measures, closure the recovered quantity; a step goes back with a reason; closed is frozen', async () => {
    let spill = await declared(managerS1);
    expect(spill.availableActions).toEqual([]);
    const early = await act(managerS1, spill, 'contain').expect(409);
    expect(early.body.details).toMatchObject({
      reason: 'containment_measures_missing',
      blockers: ['containment_measures_missing'],
    });
    spill = (
      await edit(managerS1, spill, { containmentMeasures: 'DÉMO Boudins absorbants' }).expect(200)
    ).body as SpillView;
    expect(spill.availableActions).toEqual(['contain']);
    spill = (await act(managerS1, spill, 'contain').expect(200)).body as SpillView;
    expect(spill).toMatchObject({ status: 'CONTAINED', blockers: ['cleanup_measures_missing'] });
    // What the status reached required is never taken away.
    const cleared = await edit(managerS1, spill, { containmentMeasures: null }).expect(409);
    expect(reasonOf(cleared.body)).toBe('containment_measures_missing');
    expect(
      await sqlState(() =>
        sqlA('UPDATE spills SET containment_measures = NULL WHERE id = $1', [spill.id]),
      ),
    ).toBe(CHECK_VIOLATION);
    // Sent back: with a reason only.
    expect(reasonOf((await act(managerS1, spill, 'return').expect(400)).body)).toBe(
      'reason_required',
    );
    spill = (await act(managerS1, spill, 'return', 'DÉMO Fuite reprise').expect(200))
      .body as SpillView;
    expect(spill).toMatchObject({ status: 'DECLARED', statusReason: 'DÉMO Fuite reprise' });
    spill = (await act(managerS1, spill, 'contain').expect(200)).body as SpillView;
    spill = (await edit(managerS1, spill, { cleanupMeasures: 'DÉMO Terre excavée' }).expect(200))
      .body as SpillView;
    spill = (await act(managerS1, spill, 'clean').expect(200)).body as SpillView;
    expect(spill).toMatchObject({
      status: 'CLEANED',
      blockers: ['recovered_quantity_missing'],
      availableActions: ['return'],
    });
    expect(reasonOf((await act(managerS1, spill, 'close').expect(409)).body)).toBe(
      'recovered_quantity_missing',
    );
    // The database refuses a closure without the recovered quantity.
    expect(
      await sqlState(() => sqlA(`UPDATE spills SET status = 'CLOSED' WHERE id = $1`, [spill.id])),
    ).toBe(CHECK_VIOLATION);
    // Zero is a known quantity: nothing could be recovered.
    spill = (await edit(managerS1, spill, { recoveredQuantity: '0' }).expect(200))
      .body as SpillView;
    await act(managerS1, { ...spill, version: spill.version - 1 }, 'close').expect(409);
    spill = (await act(managerS1, spill, 'close').expect(200)).body as SpillView;
    expect(spill).toMatchObject({
      status: 'CLOSED',
      recoveredQuantity: '0',
      canManage: false,
      availableActions: [],
      actionable: false,
    });
    // Closed: frozen, here and in the database.
    expect(reasonOf((await edit(managerS1, spill, { product: 'DÉMO x' }).expect(409)).body)).toBe(
      'not_editable',
    );
    expect(reasonOf((await addPhoto(managerS1, spill.id).expect(409)).body)).toBe('not_editable');
    expect(
      await sqlState(() => sqlA(`UPDATE spills SET product = 'x' WHERE id = $1`, [spill.id])),
    ).toBe(CHECK_VIOLATION);
    // The history tells the steps, with the reason of the return and the fields edited.
    const history = (await http(readerS1).get(`/spills/${spill.id}/history`).expect(200))
      .body as SpillHistoryEntry[];
    expect(history.map((entry) => entry.action)).toEqual([
      'spill.declared',
      'spill.updated',
      'spill.contained',
      'spill.returned',
      'spill.contained',
      'spill.updated',
      'spill.cleaned',
      'spill.updated',
      'spill.closed',
    ]);
    expect(history[1]?.changes).toEqual(['containmentMeasures']);
    expect(history[3]).toMatchObject({
      fromStatus: 'CONTAINED',
      toStatus: 'DECLARED',
      reason: 'DÉMO Fuite reprise',
    });
  });

  it('the incident named is one of the site the caller sees; hidden from whoever does not read incidents', async () => {
    const onS1 = await submittedIncident(id.S1);
    const onS2 = await submittedIncident(id.S2);
    const wrong = await http(managerS1)
      .post('/spills', {
        siteId: id.S1,
        occurredAtLocal: hoursAgo(1),
        product: 'DÉMO x',
        estimatedQuantity: '1',
        unit: 'L',
        media: ['SOIL'],
        incidentId: onS2.id,
      })
      .expect(409);
    expect(reasonOf(wrong.body)).toBe('invalid_reference');
    const spill = await declared(managerS1, { incidentId: onS1.id });
    expect(spill).toMatchObject({
      incident: { id: onS1.id, number: onS1.number },
      incidentHidden: false,
    });
    // A reader of spills who does not read incidents knows one is named, not which.
    expect((await http(readerS1).get(`/spills/${spill.id}`).expect(200)).body).toMatchObject({
      incident: null,
      incidentHidden: true,
    });
    // The database refuses an incident of another site.
    expect(
      await sqlState(() =>
        sqlA('UPDATE spills SET incident_id = $2 WHERE id = $1', [spill.id, onS2.id]),
      ),
    ).toBe(CHECK_VIOLATION);
    const unlinked = (await edit(managerS1, spill, { incidentId: null }).expect(200))
      .body as SpillView;
    expect(unlinked).toMatchObject({ incident: null, incidentHidden: false });
  });

  it('photos are added, listed, removed logically and downloaded through the spill only', async () => {
    const spill = await declared(managerS1);
    const photoId = uuidv7();
    const photo = (await addPhoto(managerS1, spill.id, { id: photoId }).expect(201))
      .body as SpillPhotoView;
    expect(photo).toMatchObject({ id: photoId, canRemove: true, archivedAt: null });
    // A retried upload gives the same photo back.
    expect(
      ((await addPhoto(managerS1, spill.id, { id: photoId }).expect(201)).body as SpillPhotoView)
        .file.id,
    ).toBe(photo.file.id);
    const listed = (await http(readerS1).get(`/spills/${spill.id}/photos`).expect(200))
      .body as SpillPhotoList;
    expect(listed).toMatchObject({ canAdd: false, items: [{ id: photoId, canRemove: false }] });
    await http(readerS1).post(`/spills/${spill.id}/photos/${photoId}/archive`).expect(403);
    // Never reachable through /files.
    await http(tokenA).get(`/files/${photo.file.id}`).expect(404);
    const link = (
      await http(readerS1).post(`/spills/${spill.id}/photos/${photoId}/download-link`).expect(200)
    ).body as { url: string };
    expect(link.url).toContain('/files/content/');
    const removed = (
      await http(managerS1).post(`/spills/${spill.id}/photos/${photoId}/archive`).expect(200)
    ).body as SpillPhotoView;
    expect(removed).toMatchObject({ archivedBy: { email: expect.any(String) }, canRemove: false });
    expect(
      reasonOf(
        (await http(managerS1).post(`/spills/${spill.id}/photos/${photoId}/archive`).expect(409))
          .body,
      ),
    ).toBe('already_removed');
    expect(await sqlState(() => sqlA('DELETE FROM spill_photos WHERE id = $1', [photoId]))).toBe(
      CHECK_VIOLATION,
    );
    const history = (await http(readerS1).get(`/spills/${spill.id}/history`).expect(200))
      .body as SpillHistoryEntry[];
    expect(history.map((entry) => entry.action)).toEqual([
      'spill.declared',
      'spill.photo_added',
      'spill.photo_download_link_issued',
      'spill.photo_removed',
    ]);
  });

  it('a spill not closed is the source of a corrective action', async () => {
    const spill = await cleaned();
    const action = (title: string) =>
      http(capaManager).post('/capa', {
        source: { type: 'SPILL', id: spill.id },
        type: 'CORRECTIVE',
        priority: 'HIGH',
        title,
        ownerId: capaManagerAccount.userId,
        dueDate: utcToZonedLocal(new Date(Date.now() + 10 * 86_400_000), ZONE).slice(0, 10),
      });
    const created = (await action('DÉMO Remplacer le flexible').expect(201)).body as {
      siteId: string;
      source: { type: string; reference: string };
    };
    expect(created).toMatchObject({
      siteId: id.S1,
      source: { type: 'SPILL', reference: spill.number },
    });
    await act(managerS1, spill, 'close').expect(200);
    expect(reasonOf((await action('DÉMO Trop tard').expect(409)).body)).toBe('source_closed');
    // A spill of another site is unknown to whoever acts on S1.
    const onS2 = await declared(managerS2, { siteId: id.S2 });
    await http(capaManager)
      .post('/capa', {
        source: { type: 'SPILL', id: onS2.id },
        type: 'CORRECTIVE',
        priority: 'LOW',
        title: 'DÉMO x',
        ownerId: capaManagerAccount.userId,
        dueDate: utcToZonedLocal(new Date(Date.now() + 10 * 86_400_000), ZONE).slice(0, 10),
      })
      .expect(404);
  });

  it('the spill record prints as a PDF, exact quantities, and the printing is audited', async () => {
    const spill = await declared(managerS1, {
      estimatedQuantity: '1250.305',
      media: ['SOIL', 'SEA'],
      containmentMeasures: 'DÉMO Barrage flottant déployé',
    });
    const res = await server()
      .get(`${API}/spills/${spill.id}/pdf?locale=fr`)
      .set({ Authorization: `Bearer ${readerS1}` })
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="deversement-${spill.number}.pdf"`,
    );
    const { text } = await pdfText(res.body as Buffer);
    expect(text).toContain('Fiche de déversement');
    expect(text).toContain(spill.number);
    expect(text).toContain('Statut : Déclaré');
    expect(text).toContain('1250,305 L');
    expect(text).toContain('Sol, Mer');
    expect(text).toContain('DÉMO Barrage flottant déployé');
    const events = await sqlA<{ action: string }>(
      `SELECT action FROM audit_events WHERE action = 'spill.pdf_generated' AND resource_id = $1`,
      [spill.id],
    );
    expect(events).toHaveLength(1);
  });

  // ---------------------------------------------------------- content fingerprint (P5-05)

  describe('content fingerprint of a photo (lot P5-05)', () => {
    const sha256 = (content: Buffer) => createHash('sha256').update(content).digest('hex');
    /** A valid PDF whose content differs by `marker`. */
    const pdf = (marker: string) =>
      Buffer.concat([SAMPLE_FILES.pdf(), Buffer.from(`%${marker}\n`)]);
    const storedFiles = async () =>
      Number((await sqlA<{ n: string }>('SELECT count(*) AS n FROM stored_files'))[0]?.n);
    const photoAudit = (spillId: string) =>
      sqlA<{ action: string }>(
        `SELECT action FROM audit_events WHERE resource_id = $1 AND action LIKE 'spill.photo%'`,
        [spillId],
      );

    it('a matching fingerprint is accepted; a different one stores nothing and records nothing', async () => {
      const spill = await declared(managerS1);
      const photo = pdf('spill-ok');
      await addPhoto(managerS1, spill.id, { content: photo, sha: sha256(photo) }).expect(201);
      const files = await storedFiles();
      const refused = await addPhoto(managerS1, spill.id, {
        id: uuidv7(),
        content: pdf('spill-received'),
        sha: sha256(pdf('spill-taken')),
      }).expect(422);
      expect(reasonOf(refused.body)).toBe('content_hash_mismatch');
      expect(await storedFiles()).toBe(files);
      expect(await photoAudit(spill.id)).toHaveLength(1);
      const listed = (await http(managerS1).get(`/spills/${spill.id}/photos`).expect(200)).body as {
        items: unknown[];
      };
      expect(listed.items).toHaveLength(1);
      await addPhoto(managerS1, spill.id, { sha: 'not-a-fingerprint' }).expect(400);
    });

    it('CC-2: without spill:report nor spill:manage, refused even with a correct fingerprint', async () => {
      const spill = await declared(managerS1);
      const photo = pdf('spill-cc2');
      await addPhoto(readerS1, spill.id, { content: photo, sha: sha256(photo) }).expect(403);
      await addPhoto(nobody, spill.id, { content: photo, sha: sha256(photo) }).expect(403);
      expect(await photoAudit(spill.id)).toHaveLength(0);
    });

    it('CC-1 and scope: another tenant, or a holder of S1 on S2, gets the answer of an unknown spill', async () => {
      const photo = pdf('spill-cc1');
      const sha = sha256(photo);
      const spill = await declared(managerS1);
      const foreign = await addPhoto(tokenB, spill.id, { content: photo, sha }).expect(404);
      const missing = await addPhoto(tokenB, uuidv7(), { content: photo, sha }).expect(404);
      expect({ ...foreign.body, requestId: undefined }).toEqual({
        ...missing.body,
        requestId: undefined,
      });
      const onS2 = await declared(managerS2, { siteId: id.S2 });
      await addPhoto(managerS1, onS2.id, { content: photo, sha }).expect(404);
      expect(await photoAudit(spill.id)).toHaveLength(0);
      expect(await photoAudit(onS2.id)).toHaveLength(0);
    });
  });
});
