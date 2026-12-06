import { PERMISSIONS, type PermissionKey, todayIn, utcToZonedLocal } from '@qhse/shared';
import type pg from 'pg';
import request from 'supertest';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { createTestApp, type TestApp } from './create-test-app.js';
import { type Account, addUser, openSession, seedAccount } from './support/auth.js';
import { createOwnerClient, resetDatabase } from './support/db.js';
import { SAMPLE_FILES } from './support/sample-files.js';
import { asTenant } from './support/tenants.js';

const ZONE = 'Africa/Douala';
const SITE = { countryCode: 'CM', timeZone: ZONE, currencyCode: 'XAF' };
const P = PERMISSIONS;

interface Versioned {
  id: string;
  status: string;
  version: number;
  availableActions: string[];
}
interface IncidentBody extends Versioned {
  number: string;
}
interface ActionBody extends Versioned {
  number: string;
  requirements: { evidence: boolean; verification: boolean };
}
interface AuditRow {
  action: string;
  actor_user_id: string | null;
  from_status: string | null;
  to_status: string | null;
  reason: string | null;
  occurred_at: Date;
}
interface HistoryEntry {
  action: string;
  actorEmail: string | null;
  fromStatus: string | null;
  toStatus: string | null;
  reason: string | null;
}

/**
 * Exit criterion of Phase 2 (lot P2-18): the chain incident → investigation → corrective
 * action → verification → closure, through the real login and the real HTTP routes.
 * Every step is done by the person whose role allows it; just before, someone whose role
 * does not allow it is refused, and just after, the audit log holds the transition (actor,
 * server time, statuses, reason). The finished chain is then replayed by a user of another
 * tenant and by a user of another site of the same tenant, both holding every permission:
 * they reach nothing.
 *
 * Tenant A: company C1 ── sites S1 (where the event happens) and S2. Tenant B: CB ── SB.
 */
describe('Phase 2 exit (lot P2-18)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let adminA: Account;
  const id = {} as Record<'C1' | 'S1' | 'S2' | 'CB' | 'SB', string>;
  const value = {} as Record<'accident' | 'major' | 'minor', string>;

  /** The people of the chain, all limited to site S1 except the lead (no role at all). */
  const people = {} as Record<
    'reporter' | 'qhse' | 'lead' | 'approver' | 'owner' | 'verifier' | 'closer' | 'reader',
    { account: Account; token: string }
  >;
  /** Every permission of the chain, on S2 only. */
  let outsiderS2: string;
  /** Administrator of tenant B: every permission on all of B. */
  let adminB: string;

  /** What the chain produced, replayed at the end. */
  const chain = {} as { incident: IncidentBody; investigationId: string; action: ActionBody };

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
  async function person(
    permissions?: readonly PermissionKey[],
    scope?: { type: 'site'; id: string },
  ): Promise<{ account: Account; token: string }> {
    counter += 1;
    const account = await addUser(owner, adminA, `chain-${String(counter)}`, {
      permissions,
      scope,
    });
    return { account, token: await tokenOf(account) };
  }

  const transition = (
    token: string,
    path: string,
    record: Versioned,
    action: string,
    reason?: string,
  ) =>
    http(token).post(`${path}/${record.id}/transitions`, {
      action,
      version: record.version,
      ...(reason === undefined ? {} : { reason }),
    });

  /** Expects a refusal: its status, its stable code, and its reason when it has one. */
  async function refused(
    call: Promise<request.Response>,
    status: number,
    reason?: string,
  ): Promise<void> {
    const response = await call;
    const body = response.body as { code?: string; details?: { reason?: string } };
    expect({ status: response.status, reason: body.details?.reason }).toEqual({
      status,
      reason,
    });
  }

  /** The newest audit event of a record, read in the database as it was written. */
  async function lastAudit(resourceId: string): Promise<AuditRow> {
    const rows = await asTenant(owner, adminA.tenantId, async () => {
      return (
        await owner.query<AuditRow>(
          `SELECT action, actor_user_id, from_status, to_status, reason, occurred_at
             FROM audit_events WHERE resource_id = $1
            ORDER BY occurred_at DESC, id DESC LIMIT 1`,
          [resourceId],
        )
      ).rows;
    });
    const [row] = rows;
    if (!row) throw new Error(`no audit event for ${resourceId}`);
    return row;
  }

  /**
   * Expects the newest audit event of a record to be exactly this transition, by this
   * person, with a server time inside the step.
   */
  async function expectAudited(
    resourceId: string,
    expected: {
      action: string;
      by: Account;
      from: string | null;
      to: string | null;
      reason?: string;
    },
    stepStartedAt: Date,
  ): Promise<void> {
    const row = await lastAudit(resourceId);
    expect({
      action: row.action,
      actor: row.actor_user_id,
      from: row.from_status,
      to: row.to_status,
      reason: row.reason,
    }).toEqual({
      action: expected.action,
      actor: expected.by.userId,
      from: expected.from,
      to: expected.to,
      reason: expected.reason ?? null,
    });
    // Server time: set by the database during the step, never by the client.
    expect(row.occurred_at.getTime()).toBeGreaterThanOrEqual(stepStartedAt.getTime() - 1_000);
    expect(row.occurred_at.getTime()).toBeLessThanOrEqual(Date.now() + 1_000);
  }

  const dueIn = (days: number) => {
    const today = new Date(`${todayIn(ZONE, new Date())}T00:00:00Z`);
    return new Date(today.getTime() + days * 86_400_000).toISOString().slice(0, 10);
  };

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'exit2-alpha', { administrator: true });
    const accountB = await seedAccount(owner, 'exit2-bravo', { administrator: true });
    app = await createTestApp();
    const tokenA = await tokenOf(adminA);
    adminB = await tokenOf(accountB);

    const company = async (token: string, code: string) =>
      (
        await http(token)
          .post('/companies', { code, name: `DÉMO ${code}` })
          .expect(201)
      ).body.id as string;
    const site = async (token: string, companyId: string, code: string) =>
      (
        await http(token)
          .post('/sites', { companyId, code, name: `DÉMO ${code}`, ...SITE })
          .expect(201)
      ).body.id as string;
    id.C1 = await company(tokenA, 'C1');
    id.S1 = await site(tokenA, id.C1, 'S1');
    id.S2 = await site(tokenA, id.C1, 'S2');
    id.CB = await company(adminB, 'CB');
    id.SB = await site(adminB, id.CB, 'SB');

    const classify = async (kind: 'EVENT_TYPE' | 'SEVERITY', code: string, rank: number) =>
      (
        await http(tokenA)
          .post('/incident-classification/values', {
            kind,
            code,
            rank,
            labels: { fr: `DÉMO ${code}`, en: `DEMO ${code}` },
          })
          .expect(201)
      ).body.id as string;
    value.accident = await classify('EVENT_TYPE', 'ACCIDENT', 1);
    value.minor = await classify('SEVERITY', 'MINOR', 1);
    value.major = await classify('SEVERITY', 'MAJOR', 2);

    const s1 = { type: 'site', id: id.S1 } as const;
    people.reporter = await person([P.INCIDENT_READ, P.INCIDENT_REPORT], s1);
    people.qhse = await person(
      [P.INCIDENT_READ, P.INCIDENT_QUALIFY, P.INVESTIGATION_MANAGE, P.CAPA_READ, P.CAPA_MANAGE],
      s1,
    );
    people.lead = await person();
    people.approver = await person([P.INCIDENT_READ, P.INVESTIGATION_APPROVE], s1);
    // The owner may also verify actions, but never their own.
    people.owner = await person([P.CAPA_READ, P.CAPA_VERIFY], s1);
    people.verifier = await person([P.CAPA_READ, P.CAPA_VERIFY], s1);
    people.closer = await person(
      [P.INCIDENT_READ, P.INCIDENT_CLOSE, P.CAPA_READ, P.CAPA_CLOSE],
      s1,
    );
    people.reader = await person([P.INCIDENT_READ, P.CAPA_READ], s1);
    outsiderS2 = (
      await person(
        [
          P.INCIDENT_READ,
          P.INCIDENT_REPORT,
          P.INCIDENT_QUALIFY,
          P.INCIDENT_CLOSE,
          P.INVESTIGATION_MANAGE,
          P.INVESTIGATION_APPROVE,
          P.CAPA_READ,
          P.CAPA_MANAGE,
          P.CAPA_VERIFY,
          P.CAPA_CLOSE,
        ],
        { type: 'site', id: id.S2 },
      )
    ).token;
  });

  afterAll(async () => {
    await owner?.end();
    await app?.close();
  });

  it('runs incident → investigation → critical action → evidence → verification → closures', async () => {
    const { reporter, qhse, lead, approver, owner: actionOwner, verifier, closer, reader } = people;
    let started: Date;

    // 1. Declaration: a reader cannot declare; the reporter drafts, then submits.
    await refused(http(reader.token).post('/incidents', { siteId: id.S1, title: 'Interdit' }), 403);
    started = new Date();
    let incident = (
      await http(reporter.token)
        .post('/incidents', {
          siteId: id.S1,
          occurredAtLocal: utcToZonedLocal(new Date(Date.now() - 2 * 3_600_000), ZONE),
          eventTypeId: value.accident,
          severityId: value.major,
          title: 'DÉMO Chute d’un opérateur depuis une passerelle',
          description: 'DÉMO Glissade sur une passerelle mouillée, entorse à la cheville.',
        })
        .expect(201)
    ).body as IncidentBody;
    expect(incident.number).toMatch(/^INC-\d{4}$/);
    await expectAudited(
      incident.id,
      { action: 'incident.created', by: reporter.account, from: null, to: null },
      started,
    );
    // A draft is visible to its author alone: to anyone else it does not exist.
    await refused(transition(qhse.token, '/incidents', incident, 'submit'), 404);
    started = new Date();
    incident = (await transition(reporter.token, '/incidents', incident, 'submit').expect(200))
      .body as IncidentBody;
    expect(incident.status).toBe('SUBMITTED');
    await expectAudited(
      incident.id,
      { action: 'incident.submitted', by: reporter.account, from: 'DRAFT', to: 'SUBMITTED' },
      started,
    );

    // 2. Qualification: the reporter has no qualify role; the QHSE manager reviews,
    //    qualifies and opens the investigation stage.
    await refused(
      transition(reporter.token, '/incidents', incident, 'review'),
      403,
      'transition_forbidden',
    );
    started = new Date();
    incident = (await transition(qhse.token, '/incidents', incident, 'review').expect(200))
      .body as IncidentBody;
    await expectAudited(
      incident.id,
      {
        action: 'incident.review_started',
        by: qhse.account,
        from: 'SUBMITTED',
        to: 'UNDER_REVIEW',
      },
      started,
    );
    const qualification = {
      version: incident.version,
      eventTypeId: value.accident,
      actualSeverityId: value.minor,
      potentialSeverityId: value.major,
    };
    await refused(
      http(reporter.token).put(`/incidents/${incident.id}/qualification`, qualification),
      403,
    );
    incident = (
      await http(qhse.token)
        .put(`/incidents/${incident.id}/qualification`, qualification)
        .expect(200)
    ).body as IncidentBody;
    await refused(
      transition(reporter.token, '/incidents', incident, 'investigate'),
      403,
      'transition_forbidden',
    );
    started = new Date();
    incident = (await transition(qhse.token, '/incidents', incident, 'investigate').expect(200))
      .body as IncidentBody;
    expect(incident.status).toBe('INVESTIGATING');
    await expectAudited(
      incident.id,
      {
        action: 'incident.investigation_started',
        by: qhse.account,
        from: 'UNDER_REVIEW',
        to: 'INVESTIGATING',
      },
      started,
    );

    // 3. Investigation: only investigation:manage opens it; only the team writes it; only
    //    the lead submits it; only an approver outside the team approves it.
    const opening = { incidentId: incident.id, leadId: lead.account.userId };
    await refused(http(reporter.token).post('/investigations', opening), 403);
    let investigation = (await http(qhse.token).post('/investigations', opening).expect(201))
      .body as Versioned;
    const content = {
      version: investigation.version,
      timeline: [{ atLocal: '2026-12-01T07:10', text: 'DÉMO Passerelle lavée sans balisage.' }],
      immediateCauses: ['DÉMO Sol mouillé non balisé'],
      rootCauses: ['DÉMO Procédure de lavage sans consigne de balisage'],
      conclusions: 'DÉMO Ajouter le balisage à la procédure de lavage.',
    };
    await refused(http(approver.token).patch(`/investigations/${investigation.id}`, content), 403);
    investigation = (
      await http(lead.token).patch(`/investigations/${investigation.id}`, content).expect(200)
    ).body as Versioned;
    await refused(
      transition(qhse.token, '/investigations', investigation, 'submit'),
      403,
      'lead_only',
    );
    started = new Date();
    investigation = (
      await transition(lead.token, '/investigations', investigation, 'submit').expect(200)
    ).body as Versioned;
    await expectAudited(
      investigation.id,
      { action: 'investigation.submitted', by: lead.account, from: 'IN_PROGRESS', to: 'SUBMITTED' },
      started,
    );
    await refused(
      transition(lead.token, '/investigations', investigation, 'approve'),
      403,
      'transition_forbidden',
    );
    started = new Date();
    investigation = (
      await transition(approver.token, '/investigations', investigation, 'approve').expect(200)
    ).body as Versioned;
    expect(investigation.status).toBe('APPROVED');
    await expectAudited(
      investigation.id,
      { action: 'investigation.approved', by: approver.account, from: 'SUBMITTED', to: 'APPROVED' },
      started,
    );

    // 4. Critical corrective action from the incident: only capa:manage creates it; it
    //    needs evidence and a verification by someone else than its owner.
    const actionFields = {
      type: 'CORRECTIVE',
      priority: 'CRITICAL',
      title: 'DÉMO Ajouter le balisage à la procédure de lavage',
      ownerId: actionOwner.account.userId,
      dueDate: dueIn(14),
      source: { type: 'INCIDENT', id: incident.id },
    };
    await refused(http(reporter.token).post('/capa', actionFields), 403);
    started = new Date();
    let action = (await http(qhse.token).post('/capa', actionFields).expect(201))
      .body as ActionBody;
    expect(action.requirements).toEqual({ evidence: true, verification: true });
    await expectAudited(
      action.id,
      { action: 'capa.created', by: qhse.account, from: null, to: null },
      started,
    );
    await refused(transition(verifier.token, '/capa', action, 'start'), 403, 'owner_only');
    started = new Date();
    action = (await transition(actionOwner.token, '/capa', action, 'start').expect(200))
      .body as ActionBody;
    await expectAudited(
      action.id,
      { action: 'capa.started', by: actionOwner.account, from: 'OPEN', to: 'IN_PROGRESS' },
      started,
    );

    // 5. Evidence: completion is refused without it; a reader cannot add it; the owner does.
    const done = 'DÉMO Procédure mise à jour et diffusée';
    await refused(
      transition(actionOwner.token, '/capa', action, 'complete', done),
      409,
      'evidence_required',
    );
    const evidence = (token: string) =>
      server()
        .post(`/api/v1/capa/${action.id}/evidence`)
        .set('Authorization', `Bearer ${token}`)
        .attach('file', SAMPLE_FILES.pdf(), { filename: 'procedure-lavage.pdf' });
    await refused(evidence(reader.token), 403);
    started = new Date();
    await evidence(actionOwner.token).expect(201);
    await expectAudited(
      action.id,
      { action: 'capa.evidence_added', by: actionOwner.account, from: null, to: null },
      started,
    );
    action = (await http(actionOwner.token).get(`/capa/${action.id}`).expect(200))
      .body as ActionBody;
    started = new Date();
    action = (await transition(actionOwner.token, '/capa', action, 'complete', done).expect(200))
      .body as ActionBody;
    await expectAudited(
      action.id,
      {
        action: 'capa.completed',
        by: actionOwner.account,
        from: 'IN_PROGRESS',
        to: 'COMPLETED',
        reason: done,
      },
      started,
    );

    // 6. Verification by ANOTHER person: closure before it is refused; the owner may not
    //    verify their own action; a reader may not verify; the verifier does.
    await refused(transition(closer.token, '/capa', action, 'close'), 409, 'verification_required');
    const effective = 'DÉMO Balisage constaté sur trois lavages successifs';
    await refused(
      transition(actionOwner.token, '/capa', action, 'verify_effective', effective),
      403,
      'verifier_is_owner',
    );
    await refused(
      transition(reader.token, '/capa', action, 'verify_effective', effective),
      403,
      'transition_forbidden',
    );
    started = new Date();
    action = (
      await transition(verifier.token, '/capa', action, 'verify_effective', effective).expect(200)
    ).body as ActionBody;
    expect(action.status).toBe('VERIFIED');
    await expectAudited(
      action.id,
      {
        action: 'capa.verified_effective',
        by: verifier.account,
        from: 'COMPLETED',
        to: 'VERIFIED',
        reason: effective,
      },
      started,
    );

    // 7. Closure of the action: the verifier has no close role; the closer closes.
    await refused(
      transition(verifier.token, '/capa', action, 'close'),
      403,
      'transition_forbidden',
    );
    started = new Date();
    action = (await transition(closer.token, '/capa', action, 'close').expect(200))
      .body as ActionBody;
    expect(action.status).toBe('CLOSED');
    await expectAudited(
      action.id,
      { action: 'capa.closed', by: closer.account, from: 'VERIFIED', to: 'CLOSED' },
      started,
    );

    // 8. Closure of the incident: proposed by the QHSE manager, refused to whoever lacks
    //    the close role, closed by the closer (not the reporter).
    incident = (await http(qhse.token).get(`/incidents/${incident.id}`).expect(200))
      .body as IncidentBody;
    await refused(
      transition(reporter.token, '/incidents', incident, 'propose_closure'),
      403,
      'transition_forbidden',
    );
    started = new Date();
    incident = (await transition(qhse.token, '/incidents', incident, 'propose_closure').expect(200))
      .body as IncidentBody;
    await expectAudited(
      incident.id,
      {
        action: 'incident.closure_proposed',
        by: qhse.account,
        from: 'INVESTIGATING',
        to: 'PENDING_CLOSURE',
      },
      started,
    );
    await refused(
      transition(qhse.token, '/incidents', incident, 'close'),
      403,
      'transition_forbidden',
    );
    started = new Date();
    incident = (await transition(closer.token, '/incidents', incident, 'close').expect(200))
      .body as IncidentBody;
    expect(incident.status).toBe('CLOSED');
    await expectAudited(
      incident.id,
      { action: 'incident.closed', by: closer.account, from: 'PENDING_CLOSURE', to: 'CLOSED' },
      started,
    );

    // 9. The histories shown to users are read from the same audit log.
    const history = async (path: string) =>
      ((await http(closer.token).get(path).expect(200)).body as HistoryEntry[]).map(
        (entry) => `${entry.action} ${entry.fromStatus ?? '-'}>${entry.toStatus ?? '-'}`,
      );
    expect(await history(`/incidents/${incident.id}/history`)).toEqual(
      expect.arrayContaining([
        'incident.submitted DRAFT>SUBMITTED',
        'incident.investigation_started UNDER_REVIEW>INVESTIGATING',
        'incident.closed PENDING_CLOSURE>CLOSED',
      ]),
    );
    expect(await history(`/capa/${action.id}/history`)).toEqual(
      expect.arrayContaining([
        'capa.verified_effective COMPLETED>VERIFIED',
        'capa.closed VERIFIED>CLOSED',
      ]),
    );

    chain.incident = incident;
    chain.investigationId = investigation.id;
    chain.action = action;
  });

  /** Every route of the chain, on the records it produced, replayed by `token`. */
  function replay(token: string) {
    const { incident, investigationId, action } = chain;
    const api = http(token);
    const version = { version: 99 };
    return [
      ['GET incident', api.get(`/incidents/${incident.id}`)],
      ['GET incident history', api.get(`/incidents/${incident.id}/history`)],
      ['GET incident pdf', api.get(`/incidents/${incident.id}/pdf`)],
      [
        'PUT qualification',
        api.put(`/incidents/${incident.id}/qualification`, {
          ...version,
          eventTypeId: value.accident,
          actualSeverityId: value.minor,
          potentialSeverityId: value.major,
        }),
      ],
      [
        'reopen incident',
        api.post(`/incidents/${incident.id}/transitions`, {
          action: 'reopen',
          ...version,
          reason: 'DÉMO rejeu',
        }),
      ],
      ['GET investigation', api.get(`/investigations/${investigationId}`)],
      ['GET investigation history', api.get(`/investigations/${investigationId}/history`)],
      [
        'return investigation',
        api.post(`/investigations/${investigationId}/transitions`, {
          action: 'return',
          ...version,
          reason: 'DÉMO rejeu',
        }),
      ],
      ['GET action', api.get(`/capa/${action.id}`)],
      ['GET action history', api.get(`/capa/${action.id}/history`)],
      ['GET action evidence', api.get(`/capa/${action.id}/evidence`)],
      [
        'reopen action',
        api.post(`/capa/${action.id}/transitions`, {
          action: 'reopen',
          ...version,
          reason: 'DÉMO rejeu',
        }),
      ],
      [
        'new action from the incident',
        api.post('/capa', {
          type: 'CORRECTIVE',
          priority: 'LOW',
          title: 'x',
          ownerId: people.owner.account.userId,
          dueDate: dueIn(3),
          source: { type: 'INCIDENT', id: incident.id },
        }),
      ],
    ] as const;
  }

  async function expectNothingReached(token: string): Promise<void> {
    for (const [label, call] of replay(token)) {
      const response = await call;
      expect([label, response.status, (response.body as { code?: string }).code]).toEqual([
        label,
        404,
        'NOT_FOUND',
      ]);
    }
    const lists = await Promise.all(
      ['/incidents', '/investigations', '/capa'].map(async (url) =>
        JSON.stringify((await http(token).get(url).expect(200)).body),
      ),
    );
    for (const record of [chain.incident.id, chain.investigationId, chain.action.id]) {
      expect(lists.some((list) => list.includes(record))).toBe(false);
    }
  }

  it('replayed by a user of another tenant holding every permission, reaches nothing', async () => {
    expect(chain.incident).toBeDefined();
    await expectNothingReached(adminB);
  });

  it('replayed by a user of another site of the same tenant holding every permission, reaches nothing', async () => {
    expect(chain.incident).toBeDefined();
    await expectNothingReached(outsiderS2);
  });

  it('left nothing changed by the refused attempts and the replays', async () => {
    const rows = await asTenant(owner, adminA.tenantId, async () => {
      return (
        await owner.query<{ status: string }>(
          `SELECT status::text FROM incidents WHERE id = $1
           UNION ALL SELECT status::text FROM investigations WHERE id = $2
           UNION ALL SELECT status::text FROM capa_actions WHERE id = $3`,
          [chain.incident.id, chain.investigationId, chain.action.id],
        )
      ).rows;
    });
    expect(rows.map((row) => row.status)).toEqual(['CLOSED', 'APPROVED', 'CLOSED']);
    const actions = await asTenant(owner, adminA.tenantId, async () => {
      return (await owner.query<{ count: string }>(`SELECT count(*) FROM capa_actions`)).rows;
    });
    expect(actions[0]?.count).toBe('1');
  });
});
