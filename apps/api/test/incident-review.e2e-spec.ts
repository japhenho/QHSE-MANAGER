import { PERMISSIONS, type PermissionKey, utcToZonedLocal } from '@qhse/shared';
import type pg from 'pg';
import request from 'supertest';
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
  expectPermissionRequired,
} from './support/endpoint-contract.js';
import { asTenant, sqlState } from './support/tenants.js';

const ZONE = 'Africa/Brazzaville';
const SITE = { countryCode: 'CG', timeZone: ZONE, currencyCode: 'XAF' };
const { INCIDENT_READ: READ, INCIDENT_REPORT: REPORT } = PERMISSIONS;
const { INCIDENT_QUALIFY: QUALIFY, INCIDENT_CLOSE: CLOSE } = PERMISSIONS;
const BASE = '/api/v1/incidents';

interface IncidentBody {
  id: string;
  number: string;
  status: string;
  version: number;
  severity: { id: string } | null;
  qualification: {
    eventType: { id: string };
    actualSeverity: { id: string };
    potentialSeverity: { id: string };
    qualifiedBy: { id: string; email: string };
  } | null;
  availableActions: string[];
  canQualify: boolean;
}

interface HistoryEntry {
  action: string;
  actorEmail: string | null;
  fromStatus: string | null;
  toStatus: string | null;
  reason: string | null;
}

/**
 * Review of a submitted incident (lot P2-03).
 * Tenant A: C1 ── S1, S2; tenant B: CB ── SB.
 */
describe('incident review, qualification and closure (lot P2-03)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let adminA: Account;
  let tokenA: string;
  let tokenB: string;
  const id = {} as Record<'C1' | 'S1' | 'S2' | 'CB' | 'SB', string>;
  const value = {} as Record<
    'nearMiss' | 'accident' | 'minor' | 'major' | 'spillS2' | 'withdrawn',
    string
  >;
  let reporter: string;
  let reporterAccount: Account;
  let qualifier: string;
  let closer: string;

  const server = () => request(app.getHttpServer());
  const api = (token: string) => {
    const auth = { Authorization: `Bearer ${token}` };
    return {
      get: (url: string) => server().get(`${BASE}${url}`).set(auth),
      post: (url: string, body: object = {}) => server().post(`${BASE}${url}`).set(auth).send(body),
      put: (url: string, body: object) => server().put(`${BASE}${url}`).set(auth).send(body),
      patch: (url: string, body: object) => server().patch(`${BASE}${url}`).set(auth).send(body),
    };
  };
  const http = (token: string) => ({
    post: (url: string, body: object = {}) =>
      server().post(`/api/v1${url}`).set('Authorization', `Bearer ${token}`).send(body),
    patch: (url: string, body: object) =>
      server().patch(`/api/v1${url}`).set('Authorization', `Bearer ${token}`).send(body),
    get: (url: string) => server().get(`/api/v1${url}`).set('Authorization', `Bearer ${token}`),
  });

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
    return addUser(owner, adminA, `review-user${String(counter)}`, { permissions, scope });
  }
  const userWith = async (...args: Parameters<typeof accountWith>) =>
    tokenOf(await accountWith(...args));

  async function submitted(token = reporter, siteId = id.S1): Promise<IncidentBody> {
    const created = (
      await api(token)
        .post('', {
          siteId,
          occurredAtLocal: utcToZonedLocal(new Date(Date.now() - 3_600_000), ZONE),
          eventTypeId: value.nearMiss,
          severityId: value.minor,
          title: 'Chute de plain-pied',
          description: 'Un opérateur a glissé près de la pompe P-12.',
        })
        .expect(201)
    ).body as IncidentBody;
    return (
      await api(token)
        .post(`/${created.id}/transitions`, { action: 'submit', version: created.version })
        .expect(200)
    ).body as IncidentBody;
  }

  async function act(
    token: string,
    incident: IncidentBody,
    action: string,
    reason?: string,
  ): Promise<IncidentBody> {
    return (
      await api(token)
        .post(`/${incident.id}/transitions`, {
          action,
          version: incident.version,
          ...(reason === undefined ? {} : { reason }),
        })
        .expect(200)
    ).body as IncidentBody;
  }

  const qualification = (incident: IncidentBody, overrides: object = {}) => ({
    version: incident.version,
    eventTypeId: value.accident,
    actualSeverityId: value.minor,
    potentialSeverityId: value.major,
    ...overrides,
  });

  async function qualified(incident: IncidentBody, token = qualifier): Promise<IncidentBody> {
    return (
      await api(token).put(`/${incident.id}/qualification`, qualification(incident)).expect(200)
    ).body as IncidentBody;
  }

  /** Submitted, under review, qualified, closure proposed. */
  async function pendingClosure(token = reporter, siteId = id.S1): Promise<IncidentBody> {
    const reviewed = await act(tokenA, await submitted(token, siteId), 'review');
    return act(tokenA, await qualified(reviewed, tokenA), 'propose_closure');
  }

  /** Opened by the administrator, written and submitted by the reporter as lead, approved. */
  async function approvedInvestigation(incidentId: string): Promise<void> {
    const opened = (
      await http(tokenA)
        .post('/investigations', { incidentId, leadId: reporterAccount.userId })
        .expect(201)
    ).body as { id: string; version: number };
    const written = (
      await http(reporter)
        .patch(`/investigations/${opened.id}`, {
          version: opened.version,
          timeline: [{ atLocal: '2026-11-30T08:15', text: 'Glissade près de la pompe P-12.' }],
          immediateCauses: ['Sol mouillé'],
          rootCauses: ['Fuite de la garniture non signalée'],
          conclusions: 'Réparer la garniture.',
        })
        .expect(200)
    ).body as { version: number };
    const submitted = (
      await http(reporter)
        .post(`/investigations/${opened.id}/transitions`, {
          action: 'submit',
          version: written.version,
        })
        .expect(200)
    ).body as { version: number };
    await http(tokenA)
      .post(`/investigations/${opened.id}/transitions`, {
        action: 'approve',
        version: submitted.version,
      })
      .expect(200);
  }

  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, adminA.tenantId, async () => (await owner.query<T>(sql, values)).rows);

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'review-alpha', { administrator: true });
    const adminB = await seedAccount(owner, 'review-bravo', { administrator: true });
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

    const classify = async (
      kind: 'EVENT_TYPE' | 'SEVERITY',
      code: string,
      rank = 1,
      siteId?: string,
    ) =>
      (
        await http(tokenA)
          .post('/incident-classification/values', {
            kind,
            code,
            rank,
            labels: { fr: code, en: code },
            ...(siteId ? { siteId } : {}),
          })
          .expect(201)
      ).body.id as string;
    value.nearMiss = await classify('EVENT_TYPE', 'NEAR_MISS');
    value.accident = await classify('EVENT_TYPE', 'ACCIDENT', 2);
    value.minor = await classify('SEVERITY', 'MINOR');
    value.major = await classify('SEVERITY', 'MAJOR', 4);
    value.spillS2 = await classify('EVENT_TYPE', 'SPILL', 3, id.S2);
    value.withdrawn = await classify('SEVERITY', 'WITHDRAWN', 5);
    await http(tokenA)
      .post(`/incident-classification/values/${value.withdrawn}/deactivate`)
      .expect(200);

    reporterAccount = await accountWith([READ, REPORT], { type: 'site', id: id.S1 });
    reporter = await tokenOf(reporterAccount);
    qualifier = await userWith([READ, QUALIFY], { type: 'site', id: id.S1 });
    closer = await userWith([READ, CLOSE], { type: 'site', id: id.S1 });
  });

  afterAll(async () => {
    await owner?.end();
    await app?.close();
  });

  // ------------------------------------------------------------ the journey

  describe('the journey of an incident', () => {
    it('is taken up, qualified, investigated and closed, each step audited with its actor', async () => {
      const reported = await submitted();
      expect(reported.availableActions).toEqual([]);
      const qualifierView = (await api(qualifier).get(`/${reported.id}`).expect(200))
        .body as IncidentBody;
      expect(qualifierView.availableActions).toEqual(['review', 'reject']);
      expect(qualifierView.canQualify).toBe(false);

      const reviewed = await act(qualifier, reported, 'review');
      expect(reviewed).toMatchObject({ status: 'UNDER_REVIEW', canQualify: true });
      const qualifiedOnce = await qualified(reviewed);
      expect(qualifiedOnce.qualification).toMatchObject({
        eventType: { id: value.accident },
        actualSeverity: { id: value.minor },
        potentialSeverity: { id: value.major },
      });
      // What was declared stays as declared.
      expect(qualifiedOnce.severity?.id).toBe(value.minor);
      const investigating = await act(qualifier, qualifiedOnce, 'investigate');
      const requalified = (
        await api(qualifier)
          .put(
            `/${investigating.id}/qualification`,
            qualification(investigating, { actualSeverityId: value.major }),
          )
          .expect(200)
      ).body as IncidentBody;
      // Under investigation, closure waits for the approved investigation (lot P2-05).
      const early = await api(qualifier)
        .post(`/${requalified.id}/transitions`, {
          action: 'propose_closure',
          version: requalified.version,
        })
        .expect(409);
      expect(early.body.details).toEqual({ reason: 'investigation_not_approved' });
      await approvedInvestigation(requalified.id);
      const proposed = await act(qualifier, requalified, 'propose_closure');
      expect(proposed).toMatchObject({ status: 'PENDING_CLOSURE', canQualify: false });
      expect((await api(closer).get(`/${proposed.id}`).expect(200)).body.availableActions).toEqual([
        'send_back',
        'close',
      ]);
      const closed = await act(closer, proposed, 'close');
      expect(closed).toMatchObject({ status: 'CLOSED', availableActions: [] });

      const history = (await api(reporter).get(`/${closed.id}/history`).expect(200))
        .body as HistoryEntry[];
      expect(history.map((entry) => [entry.action, entry.fromStatus, entry.toStatus])).toEqual([
        ['incident.created', null, null],
        ['incident.submitted', 'DRAFT', 'SUBMITTED'],
        ['incident.review_started', 'SUBMITTED', 'UNDER_REVIEW'],
        ['incident.qualified', null, null],
        ['incident.investigation_started', 'UNDER_REVIEW', 'INVESTIGATING'],
        ['incident.qualified', null, null],
        ['incident.closure_proposed', 'INVESTIGATING', 'PENDING_CLOSURE'],
        ['incident.closed', 'PENDING_CLOSURE', 'CLOSED'],
      ]);
      expect(history.every((entry) => entry.actorEmail !== null)).toBe(true);

      // The audit log holds the qualification before and after.
      const changes = await sqlA<{ metadata: Record<string, unknown> }>(
        `SELECT metadata FROM audit_events
          WHERE resource_id = $1 AND action = 'incident.qualified' ORDER BY occurred_at, id`,
        [closed.id],
      );
      expect(changes.map((row) => row.metadata)).toEqual([
        expect.objectContaining({
          before: null,
          after: {
            eventTypeId: value.accident,
            actualSeverityId: value.minor,
            potentialSeverityId: value.major,
          },
        }),
        expect.objectContaining({
          before: expect.objectContaining({ actualSeverityId: value.minor }),
          after: expect.objectContaining({ actualSeverityId: value.major }),
        }),
      ]);
    });

    it('shows the history from the audit log only: no field of the incident feeds it', async () => {
      const reported = await submitted();
      const before = (await api(reporter).get(`/${reported.id}/history`).expect(200))
        .body as HistoryEntry[];
      // A change made behind the application's back, without an audit entry, is not shown.
      await sqlA(
        `UPDATE incidents SET status = 'UNDER_REVIEW', version = version + 1 WHERE id = $1`,
        [reported.id],
      );
      const after = (await api(reporter).get(`/${reported.id}/history`).expect(200))
        .body as HistoryEntry[];
      expect(after).toEqual(before);
      const audited = await sqlA<{ count: number }>(
        `SELECT count(*)::int AS count FROM audit_events WHERE resource_id = $1`,
        [reported.id],
      );
      expect(after).toHaveLength(audited[0]?.count ?? -1);
    });

    it('refuses an investigation or a closure proposal before the qualification', async () => {
      const reviewed = await act(qualifier, await submitted(), 'review');
      for (const action of ['investigate', 'propose_closure']) {
        const response = await api(qualifier)
          .post(`/${reviewed.id}/transitions`, { action, version: reviewed.version })
          .expect(409);
        expect(response.body.details).toEqual({ reason: 'not_qualified' });
      }
      expect((await api(qualifier).get(`/${reviewed.id}`).expect(200)).body.status).toBe(
        'UNDER_REVIEW',
      );
    });

    it('sends a closure proposal back for review, with a reason', async () => {
      const proposed = await pendingClosure();
      const missing = await api(closer)
        .post(`/${proposed.id}/transitions`, { action: 'send_back', version: proposed.version })
        .expect(400);
      expect(missing.body.details).toEqual({ reason: 'reason_required' });
      const back = await act(closer, proposed, 'send_back', 'Mesures non vérifiées');
      expect(back.status).toBe('UNDER_REVIEW');
    });
  });

  // ------------------------------------------------------------ the qualification

  describe('the qualification', () => {
    it('takes only values that apply on the site, each of its kind', async () => {
      const reviewed = await act(qualifier, await submitted(), 'review');
      // The values offered to the qualifier are those of the incident's site.
      const offered = (
        await api(qualifier).get(`/${reviewed.id}/applicable-classification`).expect(200)
      ).body as { id: string }[];
      expect(offered.map((item) => item.id).sort()).toEqual(
        [value.nearMiss, value.accident, value.minor, value.major].sort(),
      );
      for (const [overrides, field] of [
        [{ eventTypeId: value.spillS2 }, 'eventTypeId'],
        [{ eventTypeId: value.minor }, 'eventTypeId'],
        [{ actualSeverityId: value.nearMiss }, 'actualSeverityId'],
        [{ potentialSeverityId: value.withdrawn }, 'potentialSeverityId'],
        [{ potentialSeverityId: uuidv7() }, 'potentialSeverityId'],
      ] as const) {
        const response = await api(qualifier)
          .put(`/${reviewed.id}/qualification`, qualification(reviewed, overrides))
          .expect(400);
        expect(response.body.details).toEqual({ reason: 'classification_not_applicable', field });
      }
      // On S2, the type of S2 applies.
      const onS2 = await act(tokenA, await submitted(tokenA, id.S2), 'review');
      await api(tokenA)
        .put(`/${onS2.id}/qualification`, qualification(onS2, { eventTypeId: value.spillS2 }))
        .expect(200);
    });

    it('changes only under review or investigation, with the version read', async () => {
      const reported = await submitted();
      const early = await api(tokenA)
        .put(`/${reported.id}/qualification`, qualification(reported))
        .expect(409);
      expect(early.body.details).toEqual({ reason: 'not_editable' });
      const reviewed = await act(qualifier, reported, 'review');
      const stale = await api(qualifier)
        .put(
          `/${reviewed.id}/qualification`,
          qualification(reviewed, { version: reported.version }),
        )
        .expect(409);
      expect(stale.body.details).toEqual({ reason: 'stale_version' });
      await api(qualifier)
        .put(`/${reviewed.id}/qualification`, { ...qualification(reviewed), status: 'CLOSED' })
        .expect(400);
    });

    it('the database refuses an incomplete qualification, or one outside the review', async () => {
      const reported = await submitted();
      const reviewed = await act(qualifier, await submitted(), 'review');
      const user = reporterAccount.userId;
      expect(
        await sqlState(() =>
          sqlA(`UPDATE incidents SET qualified_by = $2, qualified_at = now() WHERE id = $1`, [
            reviewed.id,
            user,
          ]),
        ),
      ).toBe('23514');
      expect(
        await sqlState(() =>
          sqlA(
            `UPDATE incidents SET qualified_event_type_id = $2, actual_severity_id = $3,
                    potential_severity_id = $3, qualified_by = $4, qualified_at = now()
              WHERE id = $1`,
            [reported.id, value.accident, value.minor, user],
          ),
        ),
      ).toBe('42501');
    });
  });

  // ------------------------------------------------------------ rejection, reopening

  describe('rejection and reopening', () => {
    it('need a non-empty reason, and reopening its dedicated permission', async () => {
      const reported = await submitted();
      for (const reason of [undefined, '   ']) {
        const response = await api(qualifier)
          .post(`/${reported.id}/transitions`, {
            action: 'reject',
            version: reported.version,
            ...(reason === undefined ? {} : { reason }),
          })
          .expect(400);
        expect(response.body.code).toBe(reason === undefined ? 'BAD_REQUEST' : 'VALIDATION_FAILED');
      }
      const rejected = await act(qualifier, reported, 'reject', 'Doublon de INC-0001');
      expect(rejected).toMatchObject({ status: 'REJECTED', availableActions: [] });

      const noReason = await api(tokenA)
        .post(`/${rejected.id}/transitions`, { action: 'reopen', version: rejected.version })
        .expect(400);
      expect(noReason.body.details).toEqual({ reason: 'reason_required' });
      const withoutPermission = await api(qualifier)
        .post(`/${rejected.id}/transitions`, {
          action: 'reopen',
          version: rejected.version,
          reason: 'Pas un doublon',
        })
        .expect(403);
      expect(withoutPermission.body.details).toEqual({ reason: 'transition_forbidden' });
      const reopened = await act(tokenA, rejected, 'reopen', 'Pas un doublon');
      expect(reopened.status).toBe('UNDER_REVIEW');

      const history = (await api(reporter).get(`/${reopened.id}/history`).expect(200))
        .body as HistoryEntry[];
      expect(history.slice(-2).map((entry) => [entry.action, entry.reason])).toEqual([
        ['incident.rejected', 'Doublon de INC-0001'],
        ['incident.reopened', 'Pas un doublon'],
      ]);
    });

    it('a closed incident is read-only: only reopening is possible', async () => {
      const closed = await act(closer, await pendingClosure(), 'close');
      for (const action of [
        'submit',
        'review',
        'reject',
        'investigate',
        'propose_closure',
        'send_back',
        'close',
      ]) {
        const response = await api(tokenA)
          .post(`/${closed.id}/transitions`, { action, version: closed.version, reason: 'x' })
          .expect(409);
        expect([action, response.body.details]).toEqual([
          action,
          { reason: 'transition_not_allowed' },
        ]);
      }
      const requalify = await api(tokenA)
        .put(`/${closed.id}/qualification`, qualification(closed))
        .expect(409);
      expect(requalify.body.details).toEqual({ reason: 'not_editable' });
      await api(reporter)
        .patch(`/${closed.id}`, { version: closed.version, title: 'X' })
        .expect(409);
      expect(
        await sqlState(() =>
          sqlA(`UPDATE incidents SET actual_severity_id = $2 WHERE id = $1`, [
            closed.id,
            value.major,
          ]),
        ),
      ).toBe('42501');
      expect((await api(tokenA).get(`/${closed.id}`).expect(200)).body.availableActions).toEqual([
        'reopen',
      ]);
    });
  });

  // ------------------------------------------------------------ separation of duties

  describe('separation of duties', () => {
    it('active rule (the default): the reporter may not close their own incident', async () => {
      const both = await accountWith([READ, REPORT, CLOSE], { type: 'site', id: id.S1 });
      const token = await tokenOf(both);
      const proposed = await pendingClosure(token);
      const view = (await api(token).get(`/${proposed.id}`).expect(200)).body as IncidentBody;
      expect(view.availableActions).toEqual(['send_back']);
      const refused = await api(token)
        .post(`/${proposed.id}/transitions`, { action: 'close', version: proposed.version })
        .expect(403);
      expect(refused.body.details).toEqual({ reason: 'separation_of_duties' });
      expect((await api(token).get(`/${proposed.id}`).expect(200)).body.status).toBe(
        'PENDING_CLOSURE',
      );
      await act(closer, proposed, 'close');
    });

    it('inactive rule: set for one site by a manager of the whole tenant, the reporter closes', async () => {
      // A manager of the site cannot relax the rule that controls them.
      const siteManager = await userWith(
        [PERMISSIONS.ORGANIZATION_MANAGE, PERMISSIONS.ORGANIZATION_READ],
        {
          type: 'site',
          id: id.S2,
        },
      );
      const siteS2 = (await http(tokenA).get(`/sites/${id.S2}`).expect(200)).body as {
        version: number;
        incidentSelfClosureAllowed: boolean;
      };
      expect(siteS2.incidentSelfClosureAllowed).toBe(false);
      const refused = await http(siteManager)
        .patch(`/sites/${id.S2}`, { version: siteS2.version, incidentSelfClosureAllowed: true })
        .expect(403);
      expect(refused.body.details).toEqual({ reason: 'outside_scope' });
      await http(siteManager)
        .patch(`/sites/${id.S2}`, { version: siteS2.version, name: 'Site S2 bis' })
        .expect(200);
      const relaxed = await http(tokenA)
        .patch(`/sites/${id.S2}`, { version: siteS2.version + 1, incidentSelfClosureAllowed: true })
        .expect(200);
      expect(relaxed.body.incidentSelfClosureAllowed).toBe(true);
      const audit = await sqlA<{ metadata: Record<string, unknown> }>(
        `SELECT metadata FROM audit_events WHERE resource_id = $1 AND action = 'site.updated'
          ORDER BY occurred_at DESC, id DESC LIMIT 1`,
        [id.S2],
      );
      expect(audit[0]?.metadata).toEqual({ changes: { incidentSelfClosureAllowed: true } });

      const both = await userWith([READ, REPORT, CLOSE], { type: 'company', id: id.C1 });
      const onS2 = await pendingClosure(both, id.S2);
      expect(onS2.availableActions).toEqual(['send_back', 'close']);
      expect((await act(both, onS2, 'close')).status).toBe('CLOSED');
      // S1 keeps the default rule.
      const onS1 = await pendingClosure(both, id.S1);
      await api(both)
        .post(`/${onS1.id}/transitions`, { action: 'close', version: onS1.version })
        .expect(403);
    });
  });

  // ------------------------------------------------------------ CC-1 / CC-2 / scope

  describe('isolation and permissions', () => {
    let underReview: IncidentBody;
    let onS2: IncidentBody;

    beforeAll(async () => {
      underReview = await act(tokenA, await submitted(), 'review');
      onS2 = await act(tokenA, await submitted(tokenA, id.S2), 'review');
    });

    const routes = (incident: IncidentBody): EndpointCase[] => [
      { method: 'get', url: `${BASE}/${incident.id}/history` },
      { method: 'get', url: `${BASE}/${incident.id}/applicable-classification` },
      { method: 'put', url: `${BASE}/${incident.id}/qualification`, body: qualification(incident) },
    ];

    it('CC-2: the history needs incident:read, the qualification incident:qualify', async () => {
      const nobody = await userWith([]);
      const readerOnly = await userWith([READ]);
      const [history, options, qualify] = routes(underReview) as [
        EndpointCase,
        EndpointCase,
        EndpointCase,
      ];
      await expectPermissionRequired(app, history, nobody);
      await expectPermissionRequired(app, options, nobody);
      await expectPermissionRequired(app, qualify, readerOnly);
      // Each transition needs its own permission on the site.
      const refused = await api(readerOnly)
        .post(`/${underReview.id}/transitions`, {
          action: 'reject',
          version: underReview.version,
          reason: 'x',
        })
        .expect(403);
      expect(refused.body.details).toEqual({ reason: 'transition_forbidden' });
    });

    it('CC-1: a user of another tenant gets the answer of an unknown incident', async () => {
      for (const route of routes(underReview)) {
        await expectInvisibleAcrossTenants(
          app,
          route,
          route.url.replace(underReview.id, uuidv7()),
          tokenB,
        );
      }
      await api(tokenB)
        .post(`/${underReview.id}/transitions`, { action: 'reject', version: 1, reason: 'x' })
        .expect(404);
    });

    it('scope: a qualifier of S1 neither sees nor qualifies an incident of S2', async () => {
      for (const route of routes(onS2)) {
        await expectInvisibleOutsideScope(
          app,
          route,
          route.url.replace(onS2.id, uuidv7()),
          qualifier,
        );
      }
      await api(qualifier)
        .post(`/${onS2.id}/transitions`, { action: 'reject', version: onS2.version, reason: 'x' })
        .expect(404);
      // Reading everywhere, qualifying on S1 only: S2 is read, never qualified.
      const account = await accountWith([READ]);
      await grantPermissions(owner, account, [QUALIFY], { type: 'site', id: id.S1 });
      const token = await tokenOf(account);
      const seen = (await api(token).get(`/${onS2.id}`).expect(200)).body as IncidentBody;
      expect(seen).toMatchObject({ canQualify: false, availableActions: [] });
      await api(token).put(`/${onS2.id}/qualification`, qualification(onS2)).expect(404);
      const refused = await api(token)
        .post(`/${onS2.id}/transitions`, { action: 'reject', version: onS2.version, reason: 'x' })
        .expect(403);
      expect(refused.body.details).toEqual({ reason: 'transition_forbidden' });
      expect((await api(token).get(`/${underReview.id}`).expect(200)).body.canQualify).toBe(true);
    });
  });
});
