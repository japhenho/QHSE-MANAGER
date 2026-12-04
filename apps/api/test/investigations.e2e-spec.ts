import { PERMISSIONS, type PermissionKey, utcToZonedLocal } from '@qhse/shared';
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
  expectPermissionRequired,
} from './support/endpoint-contract.js';
import { asTenant, sqlState } from './support/tenants.js';

const ZONE = 'Africa/Brazzaville';
const SITE = { countryCode: 'CG', timeZone: ZONE, currencyCode: 'XAF' };
const { INCIDENT_READ: READ, INCIDENT_REPORT: REPORT, INCIDENT_QUALIFY: QUALIFY } = PERMISSIONS;
const { INVESTIGATION_MANAGE: MANAGE, INVESTIGATION_APPROVE: APPROVE } = PERMISSIONS;
const BASE = '/api/v1/investigations';

interface IncidentBody {
  id: string;
  number: string;
  status: string;
  version: number;
  availableActions: string[];
  investigation: { id: string; number: string; status: string } | null;
  canOpenInvestigation: boolean;
}

interface InvestigationBody {
  id: string;
  number: string;
  status: string;
  version: number;
  incident: { id: string; number: string; status: string };
  lead: { id: string; email: string };
  members: { id: string; email: string }[];
  timeline: { at: string; atLocal: string; text: string }[];
  immediateCauses: string[];
  rootCauses: string[];
  conclusions: string | null;
  approvedBy: { id: string } | null;
  availableActions: string[];
  canEdit: boolean;
  canManageTeam: boolean;
  missingFields: string[];
}

const CONTENT = {
  timeline: [
    { atLocal: '2026-11-30T09:40', text: 'Alarme de niveau bas sur la cuve T-3.' },
    { atLocal: '2026-11-30T08:15', text: 'Début du dépotage.' },
  ],
  immediateCauses: ['Vanne de purge restée ouverte'],
  rootCauses: ['Liste de contrôle du dépotage incomplète'],
  conclusions: 'Mettre à jour la liste de contrôle et former les opérateurs.',
};

/**
 * Investigations (lot P2-05).
 * Tenant A: C1 ── S1, S2; tenant B: CB ── SB.
 */
describe('investigations (lot P2-05)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let adminA: Account;
  let tokenA: string;
  let tokenB: string;
  const id = {} as Record<'C1' | 'S1' | 'S2' | 'CB' | 'SB', string>;
  const value = {} as Record<'event' | 'severity' | 'eventB' | 'severityB', string>;
  /** Manages investigations and qualifies incidents on S1. */
  let manager: string;
  /** Approves investigations and reads incidents on S1. */
  let approver: string;
  let approverAccount: Account;
  /** Without any role: on a team, they see the investigation, nothing else. */
  let leadAccount: Account;
  let lead: string;
  /** Reports incidents on S2 only: on a team of S1, they work outside their scope. */
  let memberAccount: Account;
  let member: string;
  /** Reads incidents on S1, on no team. */
  let readerS1: string;
  /** Manages investigations on S2 only. */
  let managerS2: string;
  /** Without any role. */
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
    return addUser(owner, adminA, `inv-user${String(counter)}`, { permissions, scope });
  }

  /** An incident of tenant A, submitted, qualified and under investigation. */
  async function investigatingIncident(siteId = id.S1, token = tokenA): Promise<IncidentBody> {
    const api = http(token);
    let incident = (
      await api
        .post('/incidents', {
          siteId,
          occurredAtLocal: utcToZonedLocal(new Date(Date.now() - 3_600_000), ZONE),
          eventTypeId: siteId === id.SB ? value.eventB : value.event,
          severityId: siteId === id.SB ? value.severityB : value.severity,
          title: 'Fuite au dépotage',
          description: 'Hydrocarbure répandu sur la dalle de dépotage.',
        })
        .expect(201)
    ).body as IncidentBody;
    const act = async (action: string) => {
      incident = (
        await api
          .post(`/incidents/${incident.id}/transitions`, { action, version: incident.version })
          .expect(200)
      ).body as IncidentBody;
    };
    await act('submit');
    await act('review');
    incident = (
      await api
        .put(`/incidents/${incident.id}/qualification`, {
          version: incident.version,
          eventTypeId: siteId === id.SB ? value.eventB : value.event,
          actualSeverityId: siteId === id.SB ? value.severityB : value.severity,
          potentialSeverityId: siteId === id.SB ? value.severityB : value.severity,
        })
        .expect(200)
    ).body as IncidentBody;
    await act('investigate');
    return incident;
  }

  async function opened(
    options: { leadId?: string; memberIds?: string[]; siteId?: string; token?: string } = {},
  ): Promise<InvestigationBody> {
    const incident = await investigatingIncident(options.siteId, options.token);
    return (
      await http(options.token ?? manager)
        .post('/investigations', {
          incidentId: incident.id,
          leadId: options.leadId ?? leadAccount.userId,
          memberIds: options.memberIds ?? [memberAccount.userId],
        })
        .expect(201)
    ).body as InvestigationBody;
  }

  async function act(
    token: string,
    investigation: InvestigationBody,
    action: string,
    reason?: string,
  ): Promise<InvestigationBody> {
    return (
      await http(token)
        .post(`/investigations/${investigation.id}/transitions`, {
          action,
          version: investigation.version,
          ...(reason === undefined ? {} : { reason }),
        })
        .expect(200)
    ).body as InvestigationBody;
  }

  async function filled(investigation: InvestigationBody, token = lead) {
    return (
      await http(token)
        .patch(`/investigations/${investigation.id}`, {
          version: investigation.version,
          ...CONTENT,
        })
        .expect(200)
    ).body as InvestigationBody;
  }

  /** Opened, filled by the team and submitted by its lead. */
  async function submittedInvestigation(
    options: Parameters<typeof opened>[0] = {},
  ): Promise<InvestigationBody> {
    return act(lead, await filled(await opened(options)), 'submit');
  }

  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, adminA.tenantId, async () => (await owner.query<T>(sql, values)).rows);

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'inv-alpha', { administrator: true });
    const adminB = await seedAccount(owner, 'inv-bravo', { administrator: true });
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
    manager = await tokenOf(await accountWith([READ, QUALIFY, MANAGE], s1));
    approverAccount = await accountWith([READ, APPROVE], s1);
    approver = await tokenOf(approverAccount);
    leadAccount = await accountWith();
    lead = await tokenOf(leadAccount);
    memberAccount = await accountWith([READ, REPORT], s2);
    member = await tokenOf(memberAccount);
    readerS1 = await tokenOf(await accountWith([READ], s1));
    managerS2 = await tokenOf(await accountWith([READ, MANAGE], s2));
    nobody = await tokenOf(await accountWith());
  });

  afterAll(async () => {
    await owner?.end();
    await app?.close();
  });

  // ------------------------------------------------------------ access

  describe('access', () => {
    it('CC-1: a user of another tenant gets the answer of an unknown investigation', async () => {
      const investigation = await opened();
      const unknown = `${BASE}/${uuidv7()}`;
      const cases: [EndpointCase, string][] = [
        [{ method: 'get', url: `${BASE}/${investigation.id}` }, unknown],
        [{ method: 'get', url: `${BASE}/${investigation.id}/history` }, `${unknown}/history`],
        [
          { method: 'patch', url: `${BASE}/${investigation.id}`, body: { version: 1, ...CONTENT } },
          unknown,
        ],
        [
          {
            method: 'put',
            url: `${BASE}/${investigation.id}/team`,
            body: { version: 1, leadId: leadAccount.userId },
          },
          `${unknown}/team`,
        ],
        [
          {
            method: 'post',
            url: `${BASE}/${investigation.id}/transitions`,
            body: { action: 'submit', version: 1 },
          },
          `${unknown}/transitions`,
        ],
      ];
      for (const [endpoint, unknownUrl] of cases) {
        await expectInvisibleAcrossTenants(app, endpoint, unknownUrl, tokenB);
      }
      // Opening on, or listing candidates for, an incident of A: an unknown incident.
      const incidentId = investigation.incident.id;
      await http(tokenB)
        .post('/investigations', { incidentId, leadId: leadAccount.userId })
        .expect(404);
      await http(tokenB)
        .get(`/investigations/team-candidates?incidentId=${incidentId}`)
        .expect(404);
      const listB = await http(tokenB).get('/investigations?pageSize=100').expect(200);
      expect(listB.body.items.map((item: { id: string }) => item.id)).not.toContain(
        investigation.id,
      );
      // Nor does B, opening its own, see accounts of A among the candidates.
      const incidentB = await investigatingIncident(id.SB, tokenB);
      const candidates = (
        await http(tokenB)
          .get(`/investigations/team-candidates?incidentId=${incidentB.id}`)
          .expect(200)
      ).body as { email: string }[];
      expect(candidates.map((user) => user.email)).toEqual(['admin@inv-bravo.example.test']);
    });

    it('CC-2: opening and composing need investigation:manage; the rest a session and a place on the investigation', async () => {
      const investigation = await opened();
      const incidentId = investigation.incident.id;
      for (const endpoint of [
        {
          method: 'post',
          url: BASE,
          body: { incidentId, leadId: leadAccount.userId },
        },
        {
          method: 'put',
          url: `${BASE}/${investigation.id}/team`,
          body: { version: investigation.version, leadId: leadAccount.userId },
        },
        { method: 'get', url: `${BASE}/team-candidates?incidentId=${incidentId}` },
      ] satisfies EndpointCase[]) {
        await expectPermissionRequired(app, endpoint, nobody);
      }
      // Open to any session, but a caller who neither sees the site nor is on the team
      // gets the answer of an unknown investigation, and an empty list.
      for (const endpoint of [
        { method: 'get', url: `${BASE}/${investigation.id}` },
        { method: 'get', url: `${BASE}/${investigation.id}/history` },
        {
          method: 'patch',
          url: `${BASE}/${investigation.id}`,
          body: { version: investigation.version, ...CONTENT },
        },
        {
          method: 'post',
          url: `${BASE}/${investigation.id}/transitions`,
          body: { action: 'approve', version: investigation.version },
        },
      ] satisfies EndpointCase[]) {
        const anonymous = await server()[endpoint.method](endpoint.url).send(endpoint.body);
        expect([endpoint.url, anonymous.status]).toEqual([endpoint.url, 401]);
        const call = server()[endpoint.method](endpoint.url);
        const stranger = await call.set('Authorization', `Bearer ${nobody}`).send(endpoint.body);
        expect([endpoint.url, stranger.status, stranger.body.code]).toEqual([
          endpoint.url,
          404,
          'NOT_FOUND',
        ]);
      }
      expect((await http(nobody).get('/investigations').expect(200)).body.total).toBe(0);
      // A reader of the site sees it, but neither writes nor approves it.
      await http(readerS1).get(`/investigations/${investigation.id}`).expect(200);
      const write = await http(readerS1)
        .patch(`/investigations/${investigation.id}`, {
          version: investigation.version,
          ...CONTENT,
        })
        .expect(403);
      expect(write.body.code).toBe('FORBIDDEN');
    });

    it('scope: a manager of S2 neither sees nor opens an investigation of S1', async () => {
      const investigation = await opened();
      await expectInvisibleOutsideScope(
        app,
        { method: 'get', url: `${BASE}/${investigation.id}` },
        `${BASE}/${uuidv7()}`,
        managerS2,
      );
      const incident = await investigatingIncident();
      await http(managerS2)
        .post('/investigations', { incidentId: incident.id, leadId: leadAccount.userId })
        .expect(404);
      await http(managerS2)
        .get(`/investigations/team-candidates?incidentId=${incident.id}`)
        .expect(404);
      const list = (await http(managerS2).get('/investigations?pageSize=100').expect(200)).body;
      expect(list.items.map((item: { id: string }) => item.id)).not.toContain(investigation.id);
      // Nor does the incident of S1 tell them anything.
      await http(managerS2).get(`/incidents/${incident.id}`).expect(404);
    });

    it('the team works outside its scope while the investigation lasts, and no longer', async () => {
      const investigation = await opened();
      // The member reports on S2 only; the lead holds no role at all.
      for (const [token, incidentAnswer] of [
        [lead, 403],
        [member, 404],
      ] as const) {
        const view = (await http(token).get(`/investigations/${investigation.id}`).expect(200))
          .body as InvestigationBody;
        expect(view).toMatchObject({ canEdit: true, canManageTeam: false });
        expect(view.incident.number).toMatch(/^INC-/);
        const mine = (await http(token).get('/investigations?mine=true').expect(200)).body;
        expect(mine.items.map((item: { id: string }) => item.id)).toContain(investigation.id);
        // The incident itself stays out of their scope: the lead reads no incident at all
        // (403), the member reads those of S2 only (404).
        await http(token).get(`/incidents/${investigation.incident.id}`).expect(incidentAnswer);
      }
      const approved = await act(
        approver,
        await act(lead, await filled(investigation), 'submit'),
        'approve',
      );
      expect(approved.status).toBe('APPROVED');
      for (const token of [lead, member]) {
        await http(token).get(`/investigations/${investigation.id}`).expect(404);
        const mine = (await http(token).get('/investigations?mine=true&pageSize=100').expect(200))
          .body as { items: { id: string }[] };
        expect(mine.items.map((item) => item.id)).not.toContain(investigation.id);
      }
      // Whoever reads incidents on the site still sees it.
      await http(readerS1).get(`/investigations/${investigation.id}`).expect(200);
    });

    it('a member removed from the team loses access at once', async () => {
      const investigation = await opened();
      const changed = (
        await http(manager)
          .put(`/investigations/${investigation.id}/team`, {
            version: investigation.version,
            leadId: leadAccount.userId,
            memberIds: [],
          })
          .expect(200)
      ).body as InvestigationBody;
      expect(changed.members).toEqual([]);
      await http(member).get(`/investigations/${investigation.id}`).expect(404);
      await http(member)
        .patch(`/investigations/${investigation.id}`, { version: changed.version, ...CONTENT })
        .expect(404);
    });
  });

  // ------------------------------------------------------------ the journey

  describe('the journey of an investigation', () => {
    it('is opened on the incident, written by its team, submitted, approved; the incident then moves on', async () => {
      const incident = await investigatingIncident();
      const before = (await http(manager).get(`/incidents/${incident.id}`).expect(200))
        .body as IncidentBody;
      expect(before).toMatchObject({ investigation: null, canOpenInvestigation: true });
      // Under investigation, closure waits for the approved investigation.
      expect(before.availableActions).not.toContain('propose_closure');
      const early = await http(manager)
        .post(`/incidents/${incident.id}/transitions`, {
          action: 'propose_closure',
          version: before.version,
        })
        .expect(409);
      expect(early.body.details).toEqual({ reason: 'investigation_not_approved' });

      const candidates = (
        await http(manager)
          .get(`/investigations/team-candidates?incidentId=${incident.id}`)
          .expect(200)
      ).body as { id: string }[];
      expect(candidates.map((user) => user.id)).toEqual(
        expect.arrayContaining([leadAccount.userId, memberAccount.userId]),
      );

      const investigation = (
        await http(manager)
          .post('/investigations', {
            incidentId: incident.id,
            leadId: leadAccount.userId,
            memberIds: [memberAccount.userId],
          })
          .expect(201)
      ).body as InvestigationBody;
      expect(investigation).toMatchObject({
        number: expect.stringMatching(/^ENQ-\d{4}$/),
        status: 'IN_PROGRESS',
        lead: { id: leadAccount.userId },
        members: [{ id: memberAccount.userId }],
        canManageTeam: true,
        canEdit: false,
        availableActions: [],
        missingFields: ['timeline', 'immediateCauses', 'rootCauses', 'conclusions'],
      });
      const withRef = (await http(readerS1).get(`/incidents/${incident.id}`).expect(200))
        .body as IncidentBody;
      expect(withRef).toMatchObject({
        investigation: {
          id: investigation.id,
          number: investigation.number,
          status: 'IN_PROGRESS',
        },
        canOpenInvestigation: false,
      });

      // Incomplete: the lead cannot submit it yet.
      const incomplete = await http(lead)
        .post(`/investigations/${investigation.id}/transitions`, {
          action: 'submit',
          version: investigation.version,
        })
        .expect(409);
      expect(incomplete.body.details).toEqual({
        reason: 'incomplete',
        fields: ['timeline', 'immediateCauses', 'rootCauses', 'conclusions'],
      });

      // The member writes the content; facts are kept in time order, on the site's clock.
      const written = await filled(investigation, member);
      expect(written.timeline).toEqual([
        { at: '2026-11-30T07:15:00.000Z', atLocal: '2026-11-30T08:15', text: 'Début du dépotage.' },
        {
          at: '2026-11-30T08:40:00.000Z',
          atLocal: '2026-11-30T09:40',
          text: 'Alarme de niveau bas sur la cuve T-3.',
        },
      ]);
      expect(written.missingFields).toEqual([]);
      // A stale version is refused.
      const stale = await http(lead)
        .patch(`/investigations/${investigation.id}`, {
          version: investigation.version,
          conclusions: 'Autre',
        })
        .expect(409);
      expect(stale.body.details).toEqual({ reason: 'stale_version' });

      // Only the lead submits.
      const byMember = await http(member)
        .post(`/investigations/${investigation.id}/transitions`, {
          action: 'submit',
          version: written.version,
        })
        .expect(403);
      expect(byMember.body.details).toEqual({ reason: 'lead_only' });
      const submitted = await act(lead, written, 'submit');
      expect(submitted).toMatchObject({ status: 'SUBMITTED', canEdit: false });

      const approverView = (
        await http(approver).get(`/investigations/${investigation.id}`).expect(200)
      ).body as InvestigationBody;
      expect(approverView.availableActions).toEqual(['approve', 'return']);
      const approved = await act(approver, submitted, 'approve');
      expect(approved).toMatchObject({
        status: 'APPROVED',
        approvedBy: { id: approverAccount.userId },
        availableActions: ['return'],
      });

      const ready = (await http(manager).get(`/incidents/${incident.id}`).expect(200))
        .body as IncidentBody;
      expect(ready.investigation?.status).toBe('APPROVED');
      expect(ready.availableActions).toContain('propose_closure');
      const proposed = (
        await http(manager)
          .post(`/incidents/${incident.id}/transitions`, {
            action: 'propose_closure',
            version: ready.version,
          })
          .expect(200)
      ).body as IncidentBody;
      expect(proposed.status).toBe('PENDING_CLOSURE');

      // The incident moved on: the approved investigation is no longer returned.
      const late = await http(approver)
        .post(`/investigations/${investigation.id}/transitions`, {
          action: 'return',
          version: approved.version,
          reason: 'Causes à revoir',
        })
        .expect(403);
      expect(late.body.details).toEqual({ reason: 'incident_moved_on' });

      const history = (
        await http(readerS1).get(`/investigations/${investigation.id}/history`).expect(200)
      ).body as {
        action: string;
        fromStatus: string | null;
        toStatus: string | null;
        actorEmail: string;
      }[];
      expect(history.map((entry) => [entry.action, entry.fromStatus, entry.toStatus])).toEqual([
        ['investigation.opened', null, null],
        ['investigation.updated', null, null],
        ['investigation.submitted', 'IN_PROGRESS', 'SUBMITTED'],
        ['investigation.approved', 'SUBMITTED', 'APPROVED'],
      ]);
      expect(history.every((entry) => entry.actorEmail !== null)).toBe(true);
    });

    it('one investigation per incident, on an incident under investigation, with active accounts', async () => {
      const investigation = await opened();
      const incidentId = investigation.incident.id;
      const again = await http(manager)
        .post('/investigations', { incidentId, leadId: leadAccount.userId })
        .expect(409);
      expect(again.body.details).toEqual({ reason: 'investigation_exists' });
      // The client's retry under the same identifier gives it back.
      const retried = await http(manager)
        .post('/investigations', { id: investigation.id, incidentId, leadId: leadAccount.userId })
        .expect(201);
      expect(retried.body.id).toBe(investigation.id);

      const incident = (
        await http(tokenA).post('/incidents', { siteId: id.S1, title: 'Brouillon' }).expect(201)
      ).body as IncidentBody;
      // A draft is nobody else's business: unknown.
      await http(manager)
        .post('/investigations', { incidentId: incident.id, leadId: leadAccount.userId })
        .expect(404);
      const reviewed = await investigatingIncident();
      const back = (
        await http(manager)
          .post(`/incidents/${reviewed.id}/transitions`, {
            action: 'propose_closure',
            version: reviewed.version,
          })
          .expect(409)
      ).body;
      expect(back.details).toEqual({ reason: 'investigation_not_approved' });

      const fresh = await investigatingIncident();
      const unknownUser = uuidv7();
      const unavailable = await http(manager)
        .post('/investigations', {
          incidentId: fresh.id,
          leadId: leadAccount.userId,
          memberIds: [unknownUser],
        })
        .expect(400);
      expect(unavailable.body.details).toEqual({
        reason: 'user_unavailable',
        userIds: [unknownUser],
      });
      const invalid = await http(manager)
        .post('/investigations', {
          incidentId: fresh.id,
          leadId: leadAccount.userId,
          memberIds: [leadAccount.userId],
        })
        .expect(400);
      expect(invalid.body.code).toBe('VALIDATION_FAILED');
    });

    it('opens only while the incident is under investigation', async () => {
      const incident = await investigatingIncident();
      const moved = (
        await http(tokenA)
          .post(`/incidents/${incident.id}/transitions`, {
            action: 'propose_closure',
            version: incident.version,
          })
          .expect(409)
      ).body;
      expect(moved.details.reason).toBe('investigation_not_approved');
      // Under review (no investigation started): nothing to open.
      const reviewed = (
        await http(tokenA)
          .post('/incidents', {
            siteId: id.S1,
            occurredAtLocal: utcToZonedLocal(new Date(Date.now() - 3_600_000), ZONE),
            eventTypeId: value.event,
            severityId: value.severity,
            title: 'Sans enquête',
            description: 'x',
          })
          .expect(201)
      ).body as IncidentBody;
      const submitted = (
        await http(tokenA)
          .post(`/incidents/${reviewed.id}/transitions`, { action: 'submit', version: 1 })
          .expect(200)
      ).body as IncidentBody;
      const refused = await http(manager)
        .post('/investigations', { incidentId: submitted.id, leadId: leadAccount.userId })
        .expect(409);
      expect(refused.body.details).toEqual({ reason: 'incident_not_investigating' });
    });
  });

  // ------------------------------------------------------------ separation and immutability

  describe('separation of duties and immutability', () => {
    it('the team does not approve its own investigation, unless the site allows it', async () => {
      // The approver sits on the team as a member, then is removed: still refused.
      const investigation = await opened({ memberIds: [approverAccount.userId] });
      const removed = (
        await http(manager)
          .put(`/investigations/${investigation.id}/team`, {
            version: investigation.version,
            leadId: leadAccount.userId,
            memberIds: [],
          })
          .expect(200)
      ).body as InvestigationBody;
      const submitted = await act(lead, await filled(removed), 'submit');
      const view = (await http(approver).get(`/investigations/${submitted.id}`).expect(200))
        .body as InvestigationBody;
      expect(view.availableActions).toEqual(['return']);
      const refused = await http(approver)
        .post(`/investigations/${submitted.id}/transitions`, {
          action: 'approve',
          version: submitted.version,
        })
        .expect(403);
      expect(refused.body.details).toEqual({ reason: 'separation_of_duties' });

      // Only a manager of the whole tenant relaxes the rule.
      const site = (await http(tokenA).get(`/sites/${id.S1}`).expect(200)).body as {
        version: number;
        investigationSelfApprovalAllowed: boolean;
      };
      expect(site.investigationSelfApprovalAllowed).toBe(false);
      const siteManager = await tokenOf(
        await accountWith([PERMISSIONS.ORGANIZATION_READ, PERMISSIONS.ORGANIZATION_MANAGE], {
          type: 'site',
          id: id.S1,
        }),
      );
      const notTenantWide = await http(siteManager)
        .patch(`/sites/${id.S1}`, { version: site.version, investigationSelfApprovalAllowed: true })
        .expect(403);
      expect(notTenantWide.body.details).toEqual({ reason: 'outside_scope' });
      const relaxed = (
        await http(tokenA)
          .patch(`/sites/${id.S1}`, {
            version: site.version,
            investigationSelfApprovalAllowed: true,
          })
          .expect(200)
      ).body as { version: number; investigationSelfApprovalAllowed: boolean };
      expect(relaxed.investigationSelfApprovalAllowed).toBe(true);
      try {
        const approved = await act(approver, submitted, 'approve');
        expect(approved.status).toBe('APPROVED');
      } finally {
        await http(tokenA)
          .patch(`/sites/${id.S1}`, {
            version: relaxed.version,
            investigationSelfApprovalAllowed: false,
          })
          .expect(200);
      }
    });

    it('a return needs a reason and gives the investigation back to its team', async () => {
      const submitted = await submittedInvestigation();
      const silent = await http(approver)
        .post(`/investigations/${submitted.id}/transitions`, {
          action: 'return',
          version: submitted.version,
        })
        .expect(400);
      expect(silent.body.details).toEqual({ reason: 'reason_required' });
      const returned = await act(approver, submitted, 'return', 'Causes profondes à approfondir');
      expect(returned).toMatchObject({ status: 'IN_PROGRESS', approvedBy: null });
      const view = (await http(lead).get(`/investigations/${submitted.id}`).expect(200))
        .body as InvestigationBody;
      expect(view.canEdit).toBe(true);
      // Approved, then returned while the incident is still under investigation.
      const approved = await act(approver, await act(lead, view, 'submit'), 'approve');
      const reopened = await act(approver, approved, 'return', 'Nouveau témoignage');
      expect(reopened.status).toBe('IN_PROGRESS');
      const history = (
        await http(readerS1).get(`/investigations/${submitted.id}/history`).expect(200)
      ).body as { action: string; reason: string | null }[];
      expect(
        history.filter((entry) => entry.action === 'investigation.returned').map((e) => e.reason),
      ).toEqual(['Causes profondes à approfondir', 'Nouveau témoignage']);
    });

    it('an approved investigation changes no more, by the API or in the database', async () => {
      const approved = await act(approver, await submittedInvestigation(), 'approve');
      const write = await http(readerS1).get(`/investigations/${approved.id}`).expect(200);
      expect(write.body).toMatchObject({ canEdit: false, canManageTeam: false });
      const team = await http(manager)
        .put(`/investigations/${approved.id}/team`, {
          version: approved.version,
          leadId: memberAccount.userId,
        })
        .expect(409);
      expect(team.body.details).toEqual({ reason: 'not_editable' });
      for (const action of ['submit', 'approve']) {
        const refused = await http(approver)
          .post(`/investigations/${approved.id}/transitions`, {
            action,
            version: approved.version,
          })
          .expect(409);
        expect(refused.body.details).toEqual({ reason: 'transition_not_allowed' });
      }
      expect(
        await sqlState(() =>
          sqlA(`UPDATE investigations SET conclusions = 'Réécrit' WHERE id = $1`, [approved.id]),
        ),
      ).toBe('42501');
      expect(
        await sqlState(() =>
          sqlA(`UPDATE investigations SET root_causes = '[]' WHERE id = $1`, [approved.id]),
        ),
      ).toBe('42501');
      expect(
        await sqlState(() => sqlA(`DELETE FROM investigations WHERE id = $1`, [approved.id])),
      ).toBe('42501');
      expect(
        await sqlState(() =>
          sqlA(
            `INSERT INTO investigation_members (id, tenant_id, investigation_id, user_id, added_by)
             VALUES ($1, $2, $3, $4, $4)`,
            [uuidv7(), adminA.tenantId, approved.id, adminA.userId],
          ),
        ),
      ).toBe('42501');
    });

    it('the database holds the incident under investigation until its investigation is approved', async () => {
      const investigation = await opened();
      expect(
        await sqlState(() =>
          sqlA(`UPDATE incidents SET status = 'PENDING_CLOSURE' WHERE id = $1`, [
            investigation.incident.id,
          ]),
        ),
      ).toBe('42501');
      // A content change outside progress is refused there too.
      const submitted = await act(lead, await filled(investigation), 'submit');
      expect(
        await sqlState(() =>
          sqlA(`UPDATE investigations SET lead_id = $2 WHERE id = $1`, [
            submitted.id,
            memberAccount.userId,
          ]),
        ),
      ).toBe('42501');
    });

    it('audits the opening and every change of the team in the same unit of work', async () => {
      const investigation = await opened();
      await http(manager)
        .put(`/investigations/${investigation.id}/team`, {
          version: investigation.version,
          leadId: memberAccount.userId,
          memberIds: [leadAccount.userId],
        })
        .expect(200);
      const events = await sqlA<{ action: string; metadata: Record<string, unknown> }>(
        `SELECT action, metadata FROM audit_events
          WHERE resource_type = 'investigation' AND resource_id = $1 ORDER BY occurred_at, id`,
        [investigation.id],
      );
      expect(events).toEqual([
        {
          action: 'investigation.opened',
          metadata: expect.objectContaining({
            number: investigation.number,
            incidentId: investigation.incident.id,
            leadId: leadAccount.userId,
            memberIds: [memberAccount.userId],
          }),
        },
        {
          action: 'investigation.team_changed',
          metadata: expect.objectContaining({
            before: { leadId: leadAccount.userId, memberIds: [memberAccount.userId] },
            after: { leadId: memberAccount.userId, memberIds: [leadAccount.userId] },
          }),
        },
      ]);
      // The former member stays known, removed: never deleted.
      const rows = await sqlA<{ user_id: string; removed: boolean }>(
        `SELECT user_id, removed_at IS NOT NULL AS removed FROM investigation_members
          WHERE investigation_id = $1 ORDER BY added_at, id`,
        [investigation.id],
      );
      expect(rows).toEqual([
        { user_id: memberAccount.userId, removed: true },
        { user_id: leadAccount.userId, removed: false },
      ]);
    });
  });
});
