import {
  PERMISSIONS,
  type PermissionKey,
  todayIn,
  utcToZonedLocal,
  zonedLocalToUtc,
} from '@qhse/shared';
import type pg from 'pg';
import request from 'supertest';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { uuidv7 } from '../src/tenancy/index.js';
import { createTestApp, type TestApp } from './create-test-app.js';
import {
  type Account,
  addUser,
  FakeClock,
  grantPermissions,
  openSession,
  seedAccount,
} from './support/auth.js';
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

const ZONE = 'Africa/Brazzaville'; // UTC+1, no daylight saving time
const SITE = { countryCode: 'CG', timeZone: ZONE, currencyCode: 'XAF' };
const { CAPA_READ: READ, CAPA_MANAGE: MANAGE, INCIDENT_READ } = PERMISSIONS;
const BASE = '/api/v1/capa';

interface ActionBody {
  id: string;
  number: string;
  status: string;
  type: string;
  priority: string;
  title: string;
  description: string | null;
  siteId: string;
  owner: { id: string; email: string };
  dueDate: string;
  overdue: boolean;
  source: { type: string; id: string; reference: string } | null;
  version: number;
  availableActions: string[];
  canManage: boolean;
}

interface IncidentBody {
  id: string;
  number: string;
  version: number;
}

/** A day of the site's calendar, `days` after today. */
function dayFromToday(clock: FakeClock, days: number): string {
  const today = new Date(`${todayIn(ZONE, clock.now())}T00:00:00Z`);
  return new Date(today.getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * CAPA actions: creation, assignment, follow-up (lot P2-06).
 * Tenant A: C1 ── S1, S2; tenant B: CB ── SB.
 */
describe('CAPA actions (lot P2-06)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let clock: FakeClock;
  let adminA: Account;
  let tokenA: string;
  let tokenB: string;
  const id = {} as Record<'C1' | 'S1' | 'S2' | 'CB' | 'SB', string>;
  const value = {} as Record<'event' | 'severity' | 'eventB' | 'severityB', string>;
  /** Manages and reads actions, reads incidents, on S1. */
  let managerS1Account: Account;
  let managerS1: string;
  /** Reads the actions of S1: may own them. */
  let ownerAccount: Account;
  let ownerS1: string;
  /** Manages and reads actions, reads incidents, on S2. */
  let managerS2Account: Account;
  let managerS2: string;
  /** Manages actions on S1 but reads no incident. */
  let managerBlind: string;
  /** Reads the incidents of S1, manages actions on S2 only. */
  let incidentReaderS1: string;
  /** Holds no role. */
  let nobodyAccount: Account;
  let nobody: string;

  const server = () => request(app.getHttpServer());
  const http = (token: string) => {
    const auth = { Authorization: `Bearer ${token}` };
    return {
      get: (url: string) => server().get(`/api/v1${url}`).set(auth),
      post: (url: string, body: object = {}) => server().post(`/api/v1${url}`).set(auth).send(body),
      put: (url: string, body: object) => server().put(`/api/v1${url}`).set(auth).send(body),
      patch: (url: string, body: object) => server().patch(`/api/v1${url}`).set(auth).send(body),
    };
  };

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
    return addUser(owner, adminA, `capa-user${String(counter)}`, { permissions, scope });
  }

  /** A submitted incident (a draft when `draft`), by the administrator of its tenant. */
  async function incident(
    options: { siteId?: string; token?: string; draft?: boolean } = {},
  ): Promise<IncidentBody> {
    const siteId = options.siteId ?? id.S1;
    const inB = siteId === id.SB;
    const api = http(options.token ?? tokenA);
    const created = (
      await api
        .post('/incidents', {
          siteId,
          occurredAtLocal: utcToZonedLocal(new Date(Date.now() - 3_600_000), ZONE),
          eventTypeId: inB ? value.eventB : value.event,
          severityId: inB ? value.severityB : value.severity,
          title: 'Fuite au dépotage',
          description: 'Hydrocarbure répandu sur la dalle de dépotage.',
        })
        .expect(201)
    ).body as IncidentBody;
    if (options.draft) return created;
    return (
      await api
        .post(`/incidents/${created.id}/transitions`, {
          action: 'submit',
          version: created.version,
        })
        .expect(200)
    ).body as IncidentBody;
  }

  const standalone = (overrides: Record<string, unknown> = {}) => ({
    type: 'CORRECTIVE',
    priority: 'HIGH',
    title: 'Remplacer le joint du bras B2',
    siteId: id.S1,
    ownerId: ownerAccount.userId,
    dueDate: dayFromToday(clock, 7),
    ...overrides,
  });

  /** The fields of an action from a source: the source gives the site. */
  function withoutSite(): Omit<ReturnType<typeof standalone>, 'siteId'> {
    const fields: Partial<ReturnType<typeof standalone>> = standalone();
    delete fields.siteId;
    return fields as Omit<ReturnType<typeof standalone>, 'siteId'>;
  }

  async function created(
    overrides: Record<string, unknown> = {},
    token = managerS1,
  ): Promise<ActionBody> {
    return (await http(token).post('/capa', standalone(overrides)).expect(201)).body as ActionBody;
  }

  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, adminA.tenantId, async () => (await owner.query<T>(sql, values)).rows);

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'capa-alpha', { administrator: true });
    const adminB = await seedAccount(owner, 'capa-bravo', { administrator: true });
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
    id.CB = await company(tokenB, 'CB');
    id.SB = await site(tokenB, id.CB, 'SB');

    const classify = async (token: string, kind: 'EVENT_TYPE' | 'SEVERITY', code: string) =>
      (
        await http(token)
          .post('/incident-classification/values', {
            kind,
            code,
            rank: 1,
            labels: { fr: code, en: code },
          })
          .expect(201)
      ).body.id as string;
    value.event = await classify(tokenA, 'EVENT_TYPE', 'SPILL');
    value.severity = await classify(tokenA, 'SEVERITY', 'MINOR');
    value.eventB = await classify(tokenB, 'EVENT_TYPE', 'SPILL');
    value.severityB = await classify(tokenB, 'SEVERITY', 'MINOR');

    const s1 = { type: 'site', id: id.S1 } as const;
    const s2 = { type: 'site', id: id.S2 } as const;
    managerS1Account = await accountWith([READ, MANAGE, INCIDENT_READ], s1);
    managerS1 = await tokenOf(managerS1Account);
    ownerAccount = await accountWith([READ], s1);
    ownerS1 = await tokenOf(ownerAccount);
    managerS2Account = await accountWith([READ, MANAGE, INCIDENT_READ], s2);
    managerS2 = await tokenOf(managerS2Account);
    managerBlind = await tokenOf(await accountWith([READ, MANAGE], s1));
    const reader = await accountWith([INCIDENT_READ], s1);
    // The same account also manages actions on S2 (a second assignment).
    await grantPermissions(owner, reader, [READ, MANAGE], s2);
    incidentReaderS1 = await tokenOf(reader);
    nobodyAccount = await accountWith();
    nobody = await tokenOf(nobodyAccount);
  });

  afterAll(async () => {
    await owner?.end();
    await app?.close();
  });

  // ------------------------------------------------------------ access

  describe('access', () => {
    it('CC-1: a user of another tenant gets the answer of an unknown action', async () => {
      const action = await created();
      const unknown = `${BASE}/${uuidv7()}`;
      const assignment = {
        version: 1,
        ownerId: ownerAccount.userId,
        dueDate: action.dueDate,
        reason: 'Congé',
      };
      const cases: [EndpointCase, string][] = [
        [{ method: 'get', url: `${BASE}/${action.id}` }, unknown],
        [{ method: 'get', url: `${BASE}/${action.id}/history` }, `${unknown}/history`],
        [
          { method: 'patch', url: `${BASE}/${action.id}`, body: { version: 1, title: 'X' } },
          unknown,
        ],
        [
          { method: 'put', url: `${BASE}/${action.id}/assignment`, body: assignment },
          `${unknown}/assignment`,
        ],
        [
          {
            method: 'post',
            url: `${BASE}/${action.id}/transitions`,
            body: { action: 'start', version: 1 },
          },
          `${unknown}/transitions`,
        ],
      ];
      for (const [endpoint, unknownUrl] of cases) {
        await expectInvisibleAcrossTenants(app, endpoint, unknownUrl, tokenB);
      }
      await expectListExcludes(app, `${BASE}?pageSize=100`, tokenB, [action.id]);
      // A site of A, for B: an unknown site (creation, candidates); none in its sites.
      await http(tokenB).post('/capa', standalone()).expect(404);
      await http(tokenB).get(`/capa/owner-candidates?siteId=${id.S1}`).expect(404);
      const sitesB = (await http(tokenB).get('/capa/creation-sites').expect(200)).body as {
        id: string;
      }[];
      expect(sitesB.map((site) => site.id)).toEqual([id.SB]);
      // Nor may B name an account of A as the owner of its own action.
      const ownB = await http(tokenB)
        .post('/capa', standalone({ siteId: id.SB }))
        .expect(400);
      expect(ownB.body.details).toMatchObject({ reason: 'owner_unavailable' });
    });

    it('CC-2: every CAPA route needs its permission', async () => {
      const action = await created();
      const url = `${BASE}/${action.id}`;
      for (const endpoint of [
        { method: 'get', url: BASE },
        { method: 'get', url: `${BASE}/creation-sites` },
        { method: 'get', url: `${BASE}/owner-candidates?siteId=${id.S1}` },
        { method: 'get', url },
        { method: 'get', url: `${url}/history` },
        { method: 'post', url: BASE, body: standalone() },
        { method: 'patch', url, body: { version: action.version, title: 'X' } },
        {
          method: 'put',
          url: `${url}/assignment`,
          body: {
            version: action.version,
            ownerId: ownerAccount.userId,
            dueDate: action.dueDate,
            reason: 'Congé',
          },
        },
        {
          method: 'post',
          url: `${url}/transitions`,
          body: { action: 'start', version: action.version },
        },
      ] as EndpointCase[]) {
        await expectPermissionRequired(app, endpoint, nobody);
      }
      // Reading the actions of a site is not managing them (same site, no capa:manage).
      for (const endpoint of [
        { method: 'get', url: `${BASE}/creation-sites` },
        { method: 'post', url: BASE, body: standalone() },
      ] as EndpointCase[]) {
        await expectPermissionRequired(app, endpoint, ownerS1);
      }
      await http(ownerS1)
        .patch(`/capa/${action.id}`, { version: action.version, title: 'X' })
        .expect(403);
    });

    it('scope: a holder of S2 neither sees nor changes an action of S1', async () => {
      const inS1 = await created();
      const inS2 = await created({ siteId: id.S2, ownerId: managerS2Account.userId }, managerS2);
      const unknown = `${BASE}/${uuidv7()}`;
      for (const [endpoint, unknownUrl] of [
        [{ method: 'get', url: `${BASE}/${inS1.id}` }, unknown],
        [{ method: 'get', url: `${BASE}/${inS1.id}/history` }, `${unknown}/history`],
        [{ method: 'patch', url: `${BASE}/${inS1.id}`, body: { version: 1, title: 'X' } }, unknown],
        [
          {
            method: 'put',
            url: `${BASE}/${inS1.id}/assignment`,
            body: {
              version: 1,
              ownerId: ownerAccount.userId,
              dueDate: inS1.dueDate,
              reason: 'Congé',
            },
          },
          `${unknown}/assignment`,
        ],
        [
          {
            method: 'post',
            url: `${BASE}/${inS1.id}/transitions`,
            body: { action: 'start', version: 1 },
          },
          `${unknown}/transitions`,
        ],
      ] as [EndpointCase, string][]) {
        await expectInvisibleOutsideScope(app, endpoint, unknownUrl, managerS2);
      }
      const all = (await http(tokenA).get('/capa?pageSize=100').expect(200)).body as {
        items: { id: string; siteId: string }[];
      };
      await expectListLimitedToScope(app, `${BASE}?pageSize=100`, managerS2, {
        visibleIds: all.items.filter((item) => item.siteId === id.S2).map((item) => item.id),
        hiddenIds: [inS1.id],
      });
      expect(all.items.map((item) => item.id)).toEqual(expect.arrayContaining([inS2.id]));
      // Creating on S1, or listing its candidates: an unknown site.
      await http(managerS2).post('/capa', standalone()).expect(404);
      await http(managerS2).get(`/capa/owner-candidates?siteId=${id.S1}`).expect(404);
      const sites = (await http(managerS2).get('/capa/creation-sites').expect(200)).body as {
        id: string;
      }[];
      expect(sites.map((site) => site.id)).toEqual([id.S2]);
    });

    it('source: an incident the caller does not see is the answer of an unknown incident', async () => {
      const fields = withoutSite();
      const from = (incidentId: string) => ({
        ...fields,
        source: { type: 'INCIDENT', id: incidentId },
      });
      const unknown = (await http(managerS1).post('/capa', from(uuidv7())).expect(404))
        .body as Record<string, unknown>;
      const strip = (body: Record<string, unknown>) => ({ ...body, requestId: undefined });
      const expectUnknown = async (token: string, incidentId: string) => {
        const response = await http(token).post('/capa', from(incidentId)).expect(404);
        expect(strip(response.body)).toEqual(strip(unknown));
      };
      // Of another tenant; of a site outside the caller's incident scope; a draft, even
      // the caller's own tenant administrator's; read by nobody here.
      await expectUnknown(managerS1, (await incident({ siteId: id.SB, token: tokenB })).id);
      await expectUnknown(managerS1, (await incident({ siteId: id.S2 })).id);
      await expectUnknown(managerS1, (await incident({ draft: true })).id);
      await expectUnknown(tokenA, (await incident({ draft: true })).id);
      await expectUnknown(managerBlind, (await incident()).id);
      // Seen, but its site is not one where the caller manages actions.
      await http(incidentReaderS1)
        .post('/capa', { ...from((await incident()).id), ownerId: managerS2Account.userId })
        .expect(403);
    });
  });

  // ------------------------------------------------------------ creation

  describe('creation', () => {
    it('numbers the action on the server, open, owned, due on a day of the site', async () => {
      const action = await created({ description: 'Joint fissuré constaté au contrôle.' });
      expect(action).toMatchObject({
        status: 'OPEN',
        type: 'CORRECTIVE',
        priority: 'HIGH',
        siteId: id.S1,
        owner: { id: ownerAccount.userId },
        dueDate: dayFromToday(clock, 7),
        overdue: false,
        source: null,
        canManage: true,
        // The manager may cancel it (P2-07); only its owner starts it.
        availableActions: ['cancel'],
      });
      expect(action.number).toMatch(/^ACT-\d{4}$/);
      const audit = await sqlA<{ action: string; metadata: Record<string, unknown> }>(
        'SELECT action, metadata FROM audit_events WHERE resource_id = $1',
        [action.id],
      );
      expect(audit).toEqual([
        expect.objectContaining({
          action: 'capa.created',
          metadata: expect.objectContaining({ number: action.number, dueDate: action.dueDate }),
        }),
      ]);
    });

    it('from an incident: takes its site, keeps its number, listed under it', async () => {
      const source = await incident();
      const fields = withoutSite();
      const action = (
        await http(managerS1)
          .post('/capa', { ...fields, source: { type: 'INCIDENT', id: source.id } })
          .expect(201)
      ).body as ActionBody;
      expect(action).toMatchObject({
        siteId: id.S1,
        source: { type: 'INCIDENT', id: source.id, reference: source.number },
      });
      const listed = (
        await http(ownerS1).get(`/capa?sourceType=INCIDENT&sourceId=${source.id}`).expect(200)
      ).body as { items: { id: string }[]; total: number };
      expect(listed.items.map((item) => item.id)).toEqual([action.id]);
      // Both a site and a source, or neither: refused.
      await http(managerS1)
        .post('/capa', { ...standalone(), source: { type: 'INCIDENT', id: source.id } })
        .expect(400);
    });

    it('refuses a closed or rejected incident as a source', async () => {
      const source = await incident();
      const reviewed = (
        await http(tokenA)
          .post(`/incidents/${source.id}/transitions`, {
            action: 'reject',
            version: source.version,
            reason: 'Doublon',
          })
          .expect(200)
      ).body as IncidentBody;
      const fields = withoutSite();
      const refused = await http(managerS1)
        .post('/capa', { ...fields, source: { type: 'INCIDENT', id: reviewed.id } })
        .expect(409);
      expect(refused.body.details).toMatchObject({ reason: 'source_closed' });
    });

    it('the owner is an active account that reads the actions of the site', async () => {
      const candidates = (
        await http(managerS1).get(`/capa/owner-candidates?siteId=${id.S1}`).expect(200)
      ).body as { id: string }[];
      const ids = candidates.map((user) => user.id);
      expect(ids).toEqual(expect.arrayContaining([ownerAccount.userId, adminA.userId]));
      expect(ids).not.toContain(nobodyAccount.userId);
      expect(ids).not.toContain(managerS2Account.userId);
      for (const ownerId of [nobodyAccount.userId, managerS2Account.userId, uuidv7()]) {
        const refused = await http(managerS1).post('/capa', standalone({ ownerId })).expect(400);
        expect(refused.body.details).toMatchObject({ reason: 'owner_unavailable' });
      }
    });

    it('refuses a due date over on the clocks of the site; today is accepted', async () => {
      const refused = await http(managerS1)
        .post('/capa', standalone({ dueDate: dayFromToday(clock, -1) }))
        .expect(400);
      expect(refused.body.details).toMatchObject({ reason: 'due_date_past' });
      await created({ dueDate: dayFromToday(clock, 0) });
    });

    it('a retried creation with the same identifier gives the same action', async () => {
      const clientId = uuidv7();
      const first = await created({ id: clientId });
      const again = await created({ id: clientId });
      expect(again).toMatchObject({ id: clientId, number: first.number });
      const [row] = await sqlA<{ count: string }>(
        'SELECT count(*) FROM capa_actions WHERE id = $1',
        [clientId],
      );
      expect(row?.count).toBe('1');
      // Someone else reusing it: refused.
      await http(managerS2)
        .post(
          '/capa',
          standalone({ id: clientId, siteId: id.S2, ownerId: managerS2Account.userId }),
        )
        .expect(409);
    });
  });

  // ------------------------------------------------------------ follow-up

  describe('follow-up', () => {
    it('describes the action with its version; the priority is audited before and after', async () => {
      const action = await created();
      const changed = (
        await http(managerS1)
          .patch(`/capa/${action.id}`, { version: action.version, priority: 'CRITICAL' })
          .expect(200)
      ).body as ActionBody;
      expect(changed).toMatchObject({ priority: 'CRITICAL', version: action.version + 1 });
      const stale = await http(managerS1)
        .patch(`/capa/${action.id}`, { version: action.version, title: 'Autre' })
        .expect(409);
      expect(stale.body.details).toMatchObject({ reason: 'stale_version' });
      const [event] = await sqlA<{ metadata: Record<string, unknown> }>(
        "SELECT metadata FROM audit_events WHERE resource_id = $1 AND action = 'capa.updated'",
        [action.id],
      );
      expect(event?.metadata).toMatchObject({
        fields: ['priority'],
        priority: { before: 'HIGH', after: 'CRITICAL' },
      });
    });

    it('changes the owner or the due date only with a reason, audited before and after', async () => {
      const action = await created();
      const other = await accountWith([READ], { type: 'site', id: id.S1 });
      const body = {
        version: action.version,
        ownerId: other.userId,
        dueDate: dayFromToday(clock, 14),
      };
      await http(managerS1).put(`/capa/${action.id}/assignment`, body).expect(400);
      const reassigned = (
        await http(managerS1)
          .put(`/capa/${action.id}/assignment`, { ...body, reason: 'Départ en congé' })
          .expect(200)
      ).body as ActionBody;
      expect(reassigned).toMatchObject({ owner: { id: other.userId }, dueDate: body.dueDate });
      const [event] = await sqlA<{
        reason: string;
        from_status: string;
        to_status: string;
        metadata: Record<string, unknown>;
      }>(
        "SELECT reason, from_status, to_status, metadata FROM audit_events WHERE resource_id = $1 AND action = 'capa.reassigned'",
        [action.id],
      );
      expect(event).toMatchObject({
        reason: 'Départ en congé',
        from_status: 'OPEN',
        to_status: 'OPEN',
        metadata: {
          before: { ownerId: ownerAccount.userId, dueDate: action.dueDate },
          after: { ownerId: other.userId, dueDate: body.dueDate },
        },
      });
      const history = (await http(ownerS1).get(`/capa/${action.id}/history`).expect(200)).body as {
        action: string;
        reason: string | null;
      }[];
      expect(history.map((entry) => entry.action)).toEqual(['capa.created', 'capa.reassigned']);
      // A new owner must also read the site's actions; a past date is refused.
      for (const [change, reason] of [
        [{ ownerId: nobodyAccount.userId }, 'owner_unavailable'],
        [{ dueDate: dayFromToday(clock, -1) }, 'due_date_past'],
      ] as const) {
        const refused = await http(managerS1)
          .put(`/capa/${action.id}/assignment`, {
            ...body,
            version: reassigned.version,
            reason: 'Essai',
            ...change,
          })
          .expect(400);
        expect(refused.body.details).toMatchObject({ reason });
      }
    });

    it('only its owner starts the action', async () => {
      const action = await created();
      const byManager = await http(managerS1)
        .post(`/capa/${action.id}/transitions`, { action: 'start', version: action.version })
        .expect(403);
      expect(byManager.body.details).toMatchObject({ reason: 'owner_only' });
      const seen = (await http(ownerS1).get(`/capa/${action.id}`).expect(200)).body as ActionBody;
      expect(seen).toMatchObject({ availableActions: ['start'], canManage: false });
      const started = (
        await http(ownerS1)
          .post(`/capa/${action.id}/transitions`, { action: 'start', version: action.version })
          .expect(200)
      ).body as ActionBody;
      // Started, the owner may complete it (P2-07).
      expect(started).toMatchObject({ status: 'IN_PROGRESS', availableActions: ['complete'] });
      const again = await http(ownerS1)
        .post(`/capa/${action.id}/transitions`, { action: 'start', version: started.version })
        .expect(409);
      expect(again.body.details).toMatchObject({ reason: 'transition_not_allowed' });
      const mine = (await http(ownerS1).get('/capa?mine=true&pageSize=100').expect(200)).body as {
        items: { id: string; owner: { id: string } }[];
      };
      expect(mine.items.map((item) => item.id)).toContain(action.id);
      expect(mine.items.every((item) => item.owner.id === ownerAccount.userId)).toBe(true);
    });

    it('is late from midnight after its due date, on the clocks of its site', async () => {
      const action = await created({ dueDate: dayFromToday(clock, 0) });
      // A session is opened at each step: moving the clock expires the earlier tokens.
      const lateIds = async (token: string) =>
        (
          (await http(token).get('/capa?overdue=true&pageSize=100').expect(200)).body as {
            items: { id: string; overdue: boolean }[];
          }
        ).items.map((item) => item.id);
      const midnight = zonedLocalToUtc(`${dayFromToday(clock, 1)}T00:00`, ZONE);
      if (!midnight) throw new Error('No midnight in the zone');
      const before = (midnight.getTime() - clock.now().getTime()) / 1000;
      try {
        clock.advance(before - 60); // 23:59, site time
        let token = await tokenOf(managerS1Account);
        expect((await lateIds(token)).includes(action.id)).toBe(false);
        expect(
          ((await http(token).get(`/capa/${action.id}`).expect(200)).body as ActionBody).overdue,
        ).toBe(false);
        clock.advance(120); // 00:01 the next day
        token = await tokenOf(managerS1Account);
        expect((await lateIds(token)).includes(action.id)).toBe(true);
        expect(
          ((await http(token).get(`/capa/${action.id}`).expect(200)).body as ActionBody).overdue,
        ).toBe(true);
      } finally {
        clock.advance(-(before + 60));
      }
    });
  });

  // ------------------------------------------------------------ database

  describe('database', () => {
    it('never deletes an action, nor changes its identity, site or source, nor goes back', async () => {
      const action = await created();
      expect(
        await sqlState(() => sqlA('DELETE FROM capa_actions WHERE id = $1', [action.id])),
      ).toBe('42501');
      expect(
        await sqlState(() =>
          sqlA('UPDATE capa_actions SET site_id = $2 WHERE id = $1', [action.id, id.S2]),
        ),
      ).toBe('42501');
      expect(
        await sqlState(() =>
          sqlA(
            "UPDATE capa_actions SET source_type = 'INCIDENT', source_id = $2, source_reference = 'INC-9' WHERE id = $1",
            [action.id, uuidv7()],
          ),
        ),
      ).toBe('42501');
      await sqlA(
        "UPDATE capa_actions SET status = 'IN_PROGRESS', started_at = now() WHERE id = $1",
        [action.id],
      );
      expect(
        await sqlState(() =>
          sqlA("UPDATE capa_actions SET status = 'OPEN', started_at = NULL WHERE id = $1", [
            action.id,
          ]),
        ),
      ).toBe('42501');
    });
  });
});
