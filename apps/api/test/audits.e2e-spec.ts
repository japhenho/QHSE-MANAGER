import { type ChecklistDefinition, PERMISSIONS, type PermissionKey, todayIn } from '@qhse/shared';
import type pg from 'pg';
import request from 'supertest';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { uuidv7 } from '../src/tenancy/index.js';
import { createTestApp, type TestApp } from './create-test-app.js';
import { type Account, addUser, FakeClock, openSession, seedAccount } from './support/auth.js';
import { createOwnerClient, resetDatabase } from './support/db.js';
import {
  type EndpointCase,
  expectInvisibleAcrossTenants,
  expectInvisibleOutsideScope,
  expectListExcludes,
  expectListLimitedToScope,
  expectPermissionRequired,
} from './support/endpoint-contract.js';
import { pdfText } from './support/pdf-text.js';
import { asTenant, sqlState } from './support/tenants.js';

const ZONE = 'Africa/Brazzaville';
const SITE = { countryCode: 'CG', timeZone: ZONE, currencyCode: 'XAF' };
const P = PERMISSIONS;
const BASE = '/api/v1/audits';

const labels = (text: string) => ({ fr: `DÉMO ${text}`, en: `DEMO ${text}` });

/** A grid of two sections. */
function definition(): ChecklistDefinition {
  const point = (text: string) => ({
    id: uuidv7(),
    labels: labels(text),
    response: { type: 'CONFORMITY' as const },
    required: true,
    photoRequired: false,
  });
  return {
    sections: [
      { id: uuidv7(), labels: labels('Direction'), points: [point('Politique affichée')] },
      {
        id: uuidv7(),
        labels: labels('Terrain'),
        points: [point('Registre des EPI'), point('Plan d’urgence')],
      },
    ],
  };
}

interface Template {
  id: string;
  number: string;
  definition: ChecklistDefinition;
}

interface FindingBody {
  id: string;
  reference: string;
  classification: string;
  pointId: string | null;
  section: number | null;
  point: number | null;
  description: string;
  requirement: string | null;
  version: number;
  withdrawnAt: string | null;
  actionable: boolean;
}

interface AuditBody {
  id: string;
  number: string;
  status: string;
  title: string;
  site: { id: string };
  lead: { id: string; email: string };
  members: { id: string; email: string }[];
  plannedDate: string;
  findings: Record<string, number>;
  version: number;
  conclusion: string | null;
  checklist: { versionId: string; versionNumber: number; definition: ChecklistDefinition } | null;
  findingList: FindingBody[];
  blockers: { kind: string }[];
  availableActions: string[];
  canRecord: boolean;
  canConclude: boolean;
  canEdit: boolean;
}

/**
 * Internal audits: planning with an independent team, execution on a frozen grid,
 * findings, conclusion, closure, sources of corrective actions, report (lot P3-09).
 * Tenant A: C1 ── S1, S2; tenant B: CB ── SB.
 */
describe('Audits (lot P3-09)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let clock: FakeClock;
  let adminA: Account;
  let tokenA: string;
  let tokenB: string;
  const id = {} as Record<'C1' | 'S1' | 'S2' | 'CB' | 'SB', string>;
  let templates: string;
  /** Plans the audits of S1. */
  let manager: string;
  /** Audits on S1; works on S2 (person record). */
  let leadAccount: Account;
  let lead: string;
  /** Audits on S1; no person record. */
  let memberAccount: Account;
  let member: string;
  /** Audits on S1 but works there (person record on S1). */
  let localAccount: Account;
  let local: string;
  /** Reads the audits of S1. */
  let readerAccount: Account;
  let reader: string;
  /** Plans and audits on S2. */
  let holderS2Account: Account;
  let holderS2: string;
  /** Manages the actions of S1 and reads its audits. */
  let capaManagerAccount: Account;
  let capaManager: string;
  let nobody: string;
  let tenantTemplate: Template;
  let templateOfS2: Template;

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
    return addUser(owner, adminA, `audit-user${String(counter)}`, { permissions, scope });
  }
  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, adminA.tenantId, async () => (await owner.query<T>(sql, values)).rows);

  const day = (days: number) => {
    const today = new Date(`${todayIn(ZONE, clock.now())}T00:00:00Z`);
    return new Date(today.getTime() + days * 86_400_000).toISOString().slice(0, 10);
  };

  async function publishedTemplate(siteId?: string): Promise<Template> {
    const content = definition();
    const created = (
      await http(templates)
        .post('/checklists', {
          title: labels('Grille d’audit'),
          definition: content,
          ...(siteId ? { siteId } : {}),
        })
        .expect(201)
    ).body as { id: string; number: string; versions: { id: string }[] };
    const draft = created.versions[0];
    if (!draft) throw new Error('draft');
    const read = (await http(templates).get(`/checklists/${created.id}/versions/${draft.id}`))
      .body as { version: number };
    await http(templates)
      .post(`/checklists/${created.id}/versions/${draft.id}/transitions`, {
        action: 'publish',
        version: read.version,
      })
      .expect(200);
    return { id: created.id, number: created.number, definition: content };
  }

  /** A person record of an account, working on a site. */
  async function personOf(account: Account, siteId: string): Promise<void> {
    counter += 1;
    await http(tokenA)
      .post('/people', {
        siteId,
        employerId: id.C1,
        lastName: `DÉMO Auditeur ${String(counter)}`,
        firstName: 'Test',
        userId: account.userId,
      })
      .expect(201);
  }

  async function setRule(allowed: boolean): Promise<void> {
    const site = (await http(tokenA).get(`/sites/${id.S1}`).expect(200)).body as {
      version: number;
    };
    await http(tokenA)
      .patch(`/sites/${id.S1}`, { version: site.version, auditOwnSiteAllowed: allowed })
      .expect(200);
  }

  const plan = (overrides: Record<string, unknown> = {}) => ({
    siteId: id.S1,
    templateId: tenantTemplate.id,
    title: 'DÉMO Audit sécurité',
    scope: 'DÉMO Ateliers et magasin',
    plannedDate: day(1),
    leadAuditorId: leadAccount.userId,
    memberIds: [memberAccount.userId],
    ...overrides,
  });
  async function planned(
    overrides: Record<string, unknown> = {},
    token = manager,
  ): Promise<AuditBody> {
    return (await http(token).post('/audits', plan(overrides)).expect(201)).body as AuditBody;
  }
  const auditOf = async (token: string, auditId: string) =>
    (await http(token).get(`/audits/${auditId}`).expect(200)).body as AuditBody;
  async function move(
    token: string,
    audit: AuditBody,
    action: string,
    reason?: string,
  ): Promise<AuditBody> {
    return (
      await http(token)
        .post(`/audits/${audit.id}/transitions`, {
          action,
          version: audit.version,
          ...(reason ? { reason } : {}),
        })
        .expect(200)
    ).body as AuditBody;
  }
  const record = (token: string, auditId: string, body: Record<string, unknown>) =>
    http(token).post(`/audits/${auditId}/findings`, {
      classification: 'MINOR_NONCONFORMITY',
      description: 'DÉMO Registre incomplet',
      ...body,
    });
  const pointOf = (audit: AuditBody, section: number, point: number) => {
    const found = audit.checklist?.definition.sections[section]?.points[point];
    if (!found) throw new Error('point');
    return found.id;
  };
  async function conclude(audit: AuditBody, text: string | null = 'DÉMO Satisfaisant') {
    return (
      await http(lead)
        .put(`/audits/${audit.id}/conclusion`, { version: audit.version, conclusion: text })
        .expect(200)
    ).body as AuditBody;
  }

  /** Started, three findings (major on a point, observation, strength), concluded, completed. */
  async function completedAudit(): Promise<AuditBody> {
    const started = await move(lead, await planned(), 'start');
    await record(member, started.id, {
      classification: 'MAJOR_NONCONFORMITY',
      pointId: pointOf(started, 1, 0),
      description: 'DÉMO Registre des EPI absent',
      requirement: 'DÉMO Procédure EPI §3',
    }).expect(201);
    await record(lead, started.id, { classification: 'OBSERVATION' }).expect(201);
    await record(lead, started.id, {
      classification: 'STRENGTH',
      description: 'DÉMO Affichage clair',
    }).expect(201);
    const concluded = await conclude(await auditOf(lead, started.id));
    return move(lead, concluded, 'complete');
  }

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'audit-alpha', { administrator: true });
    const adminB = await seedAccount(owner, 'audit-bravo', { administrator: true });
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

    const s1 = { type: 'site', id: id.S1 } as const;
    const s2 = { type: 'site', id: id.S2 } as const;
    const auditor = [P.AUDIT_READ, P.AUDIT_PERFORM];
    templates = await tokenOf(await accountWith([P.CHECKLIST_READ, P.CHECKLIST_MANAGE]));
    manager = await tokenOf(await accountWith([P.AUDIT_READ, P.AUDIT_MANAGE], s1));
    leadAccount = await accountWith(auditor, s1);
    lead = await tokenOf(leadAccount);
    memberAccount = await accountWith(auditor, s1);
    member = await tokenOf(memberAccount);
    localAccount = await accountWith(auditor, s1);
    local = await tokenOf(localAccount);
    readerAccount = await accountWith([P.AUDIT_READ], s1);
    reader = await tokenOf(readerAccount);
    holderS2Account = await accountWith([P.AUDIT_READ, P.AUDIT_MANAGE, P.AUDIT_PERFORM], s2);
    holderS2 = await tokenOf(holderS2Account);
    capaManagerAccount = await accountWith([P.CAPA_READ, P.CAPA_MANAGE, P.AUDIT_READ], s1);
    capaManager = await tokenOf(capaManagerAccount);
    nobody = await tokenOf(await accountWith([]));
    await personOf(leadAccount, id.S2);
    await personOf(localAccount, id.S1);

    tenantTemplate = await publishedTemplate();
    templateOfS2 = await publishedTemplate(id.S2);
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  // ------------------------------------------------------------ planning

  describe('planning', () => {
    it('offers the published grids and the auditors of the site, independent or not', async () => {
      const sites = (await http(manager).get('/audits/planning-sites').expect(200)).body as {
        id: string;
      }[];
      expect(sites.map((site) => site.id)).toEqual([id.S1]);
      const options = (
        await http(manager).get(`/audits/planning-options?siteId=${id.S1}`).expect(200)
      ).body as {
        templates: { id: string; points: number }[];
        auditors: { id: string; independent: boolean }[];
        auditOwnSiteAllowed: boolean;
      };
      expect(options.templates.map((template) => template.id)).toEqual([tenantTemplate.id]);
      expect(options.templates[0]?.points).toBe(3);
      expect(options.auditOwnSiteAllowed).toBe(false);
      const auditors = new Map(options.auditors.map((a) => [a.id, a.independent]));
      expect(auditors.get(leadAccount.userId)).toBe(true);
      expect(auditors.get(memberAccount.userId)).toBe(true);
      expect(auditors.get(localAccount.userId)).toBe(false);
      // A reader of the audits does not audit.
      expect(auditors.has(readerAccount.userId)).toBe(false);
    });

    it('a manager plans an audit with its team, numbered by the server, traced', async () => {
      const audit = await planned();
      expect(audit).toMatchObject({
        number: expect.stringMatching(/^AUD-\d{4}$/),
        status: 'PLANNED',
        title: 'DÉMO Audit sécurité',
        lead: { id: leadAccount.userId },
        members: [{ id: memberAccount.userId }],
        plannedDate: day(1),
        checklist: { versionNumber: 1 },
        canEdit: true,
        canRecord: false,
      });
      const [event] = await sqlA<{ actor_user_id: string; metadata: { number: string } }>(
        `SELECT actor_user_id, metadata FROM audit_events
          WHERE action = 'audit.created' AND resource_id = $1`,
        [audit.id],
      );
      expect(event?.metadata.number).toBe(audit.number);
    });

    it('refuses a past day, a grid of another site and an auditor who does not audit here', async () => {
      const past = await http(manager)
        .post('/audits', plan({ plannedDate: day(-1) }))
        .expect(400);
      expect(reasonOf(past.body)).toBe('date_in_past');
      const grid = await http(manager)
        .post('/audits', plan({ templateId: templateOfS2.id }))
        .expect(409);
      expect(reasonOf(grid.body)).toBe('template_unavailable');
      const ineligible = await http(manager)
        .post('/audits', plan({ memberIds: [readerAccount.userId] }))
        .expect(400);
      expect(ineligible.body.details).toEqual({
        reason: 'auditor_not_eligible',
        userIds: [readerAccount.userId],
      });
    });

    it('a planned audit changes its plan and team with its version, audited; not once started', async () => {
      const audit = await planned();
      const changed = (
        await http(manager)
          .patch(`/audits/${audit.id}`, {
            version: audit.version,
            title: 'DÉMO Audit environnement',
            plannedDate: day(5),
            leadAuditorId: memberAccount.userId,
            memberIds: [leadAccount.userId],
          })
          .expect(200)
      ).body as AuditBody;
      expect(changed).toMatchObject({
        title: 'DÉMO Audit environnement',
        plannedDate: day(5),
        lead: { id: memberAccount.userId },
        members: [{ id: leadAccount.userId }],
      });
      const stale = await http(manager)
        .patch(`/audits/${audit.id}`, { version: audit.version, title: 'x' })
        .expect(409);
      expect(reasonOf(stale.body)).toBe('stale_version');
      const [event] = await sqlA<{ metadata: { before: { title: string } } }>(
        `SELECT metadata FROM audit_events WHERE action = 'audit.updated' AND resource_id = $1`,
        [audit.id],
      );
      expect(event?.metadata.before.title).toBe('DÉMO Audit sécurité');
      const started = await move(member, changed, 'start');
      const late = await http(manager)
        .patch(`/audits/${audit.id}`, { version: started.version, title: 'x' })
        .expect(409);
      expect(reasonOf(late.body)).toBe('not_editable');
    });
  });

  // ------------------------------------------------------------ separation of duties

  describe('separation of duties (exit criterion)', () => {
    it('an auditor does not audit their own site, unless the site allows it', async () => {
      // Planning: refused with the auditors concerned.
      const refused = await http(manager)
        .post('/audits', plan({ memberIds: [localAccount.userId] }))
        .expect(409);
      expect(refused.body.details).toEqual({
        reason: 'auditor_not_independent',
        userIds: [localAccount.userId],
      });
      const asLead = await http(manager)
        .post('/audits', plan({ leadAuditorId: localAccount.userId, memberIds: [] }))
        .expect(409);
      expect(reasonOf(asLead.body)).toBe('auditor_not_independent');

      // The site allows it: accepted, and started.
      await setRule(true);
      const allowed = await planned({ memberIds: [localAccount.userId] });
      const options = (
        await http(manager).get(`/audits/planning-options?siteId=${id.S1}`).expect(200)
      ).body as { auditors: { id: string; independent: boolean }[]; auditOwnSiteAllowed: boolean };
      expect(options.auditOwnSiteAllowed).toBe(true);
      expect(options.auditors.every((auditor) => auditor.independent)).toBe(true);
      const otherAllowed = await planned({ memberIds: [localAccount.userId] });

      // The rule is set back: the audit planned meanwhile no longer starts.
      await setRule(false);
      const late = await http(lead)
        .post(`/audits/${otherAllowed.id}/transitions`, {
          action: 'start',
          version: otherAllowed.version,
        })
        .expect(409);
      expect(late.body.details).toEqual({
        reason: 'auditor_not_independent',
        userIds: [localAccount.userId],
      });
      // Without the local member, it starts.
      const fixed = (
        await http(manager)
          .patch(`/audits/${otherAllowed.id}`, { version: otherAllowed.version, memberIds: [] })
          .expect(200)
      ).body as AuditBody;
      expect((await move(lead, fixed, 'start')).status).toBe('IN_PROGRESS');
      await move(manager, allowed, 'cancel', 'DÉMO Règle du site revue');
    });

    it('the database checks it too', async () => {
      const audit = await planned({ memberIds: [] });
      // A dependent member added directly.
      expect(
        await sqlState(() =>
          sqlA(
            `INSERT INTO audit_members (id, tenant_id, audit_id, user_id, added_by)
             VALUES ($1, $2, $3, $4, $4)`,
            [uuidv7(), adminA.tenantId, audit.id, localAccount.userId],
          ),
        ),
      ).toBe('23514');
      // A dependent lead.
      expect(
        await sqlState(() =>
          sqlA(`UPDATE audits SET lead_auditor_id = $2 WHERE id = $1`, [
            audit.id,
            localAccount.userId,
          ]),
        ),
      ).toBe('23514');
      // A person record moved to the audited site after the planning: no start.
      const [person] = await sqlA<{ id: string }>(`SELECT id FROM people WHERE user_id = $1`, [
        leadAccount.userId,
      ]);
      await sqlA(`UPDATE people SET site_id = $2 WHERE id = $1`, [person?.id, id.S1]);
      try {
        const refused = await http(lead)
          .post(`/audits/${audit.id}/transitions`, { action: 'start', version: audit.version })
          .expect(409);
        expect(reasonOf(refused.body)).toBe('auditor_not_independent');
        const [version] = await sqlA<{ id: string }>(
          `SELECT v.id FROM checklist_template_versions v WHERE v.template_id = $1`,
          [tenantTemplate.id],
        );
        expect(
          await sqlState(() =>
            sqlA(
              `UPDATE audits SET status = 'IN_PROGRESS', started_at = now(),
                      checklist_version_id = $2 WHERE id = $1`,
              [audit.id, version?.id],
            ),
          ),
        ).toBe('23514');
      } finally {
        await sqlA(`UPDATE people SET site_id = $2 WHERE id = $1`, [person?.id, id.S2]);
      }
      expect((await move(lead, audit, 'start')).status).toBe('IN_PROGRESS');
    });
  });

  // ------------------------------------------------------------ execution

  describe('execution', () => {
    it('only the lead starts the audit, which freezes the grid', async () => {
      const audit = await planned();
      const byMember = await http(member)
        .post(`/audits/${audit.id}/transitions`, { action: 'start', version: audit.version })
        .expect(403);
      expect(reasonOf(byMember.body)).toBe('not_lead_auditor');
      const started = await move(lead, audit, 'start');
      expect(started).toMatchObject({
        status: 'IN_PROGRESS',
        checklist: { versionNumber: 1 },
        canRecord: true,
        canConclude: true,
        blockers: [{ kind: 'conclusion' }],
        availableActions: [],
      });
      expect((await auditOf(member, audit.id)).canConclude).toBe(false);
      expect(
        await sqlState(() =>
          sqlA(`UPDATE audits SET checklist_version_id = NULL, started_at = NULL WHERE id = $1`, [
            audit.id,
          ]),
        ),
      ).not.toBeUndefined();
    });

    it('the team records, changes and withdraws findings; nobody else does', async () => {
      const started = await move(lead, await planned(), 'start');
      const onPoint = (
        await record(member, started.id, {
          classification: 'MINOR_NONCONFORMITY',
          pointId: pointOf(started, 1, 1),
          requirement: 'DÉMO ISO 45001 §8.2',
        }).expect(201)
      ).body as AuditBody;
      const [finding] = onPoint.findingList;
      expect(finding).toMatchObject({
        reference: `${started.number}-1`,
        classification: 'MINOR_NONCONFORMITY',
        section: 2,
        point: 2,
        requirement: 'DÉMO ISO 45001 §8.2',
        actionable: false,
      });
      if (!finding) throw new Error('finding');
      const unknown = await record(member, started.id, { pointId: uuidv7() }).expect(400);
      expect(reasonOf(unknown.body)).toBe('unknown_point');
      const outsider = await record(local, started.id, {}).expect(403);
      expect(reasonOf(outsider.body)).toBe('not_on_team');

      const changed = (
        await http(lead)
          .patch(`/audits/${started.id}/findings/${finding.id}`, {
            version: finding.version,
            classification: 'MAJOR_NONCONFORMITY',
            pointId: null,
          })
          .expect(200)
      ).body as AuditBody;
      expect(changed.findingList[0]).toMatchObject({
        classification: 'MAJOR_NONCONFORMITY',
        pointId: null,
        section: null,
      });
      expect(changed.findings.MAJOR_NONCONFORMITY).toBe(1);
      const withdrawn = (
        await http(member)
          .post(`/audits/${started.id}/findings/${finding.id}/withdraw`, {
            version: changed.findingList[0]?.version ?? 0,
          })
          .expect(200)
      ).body as AuditBody;
      expect(withdrawn.findingList[0]?.withdrawnAt).not.toBeNull();
      expect(withdrawn.findings.MAJOR_NONCONFORMITY).toBe(0);
      const again = await http(member)
        .post(`/audits/${started.id}/findings/${finding.id}/withdraw`, {
          version: withdrawn.findingList[0]?.version,
        })
        .expect(409);
      expect(reasonOf(again.body)).toBe('already_withdrawn');
      const history = (await http(reader).get(`/audits/${started.id}/history`).expect(200))
        .body as { action: string; findingReference: string | null }[];
      expect(
        history
          .filter((entry) => entry.findingReference === finding.reference)
          .map((e) => e.action),
      ).toEqual(['audit.finding_recorded', 'audit.finding_updated', 'audit.finding_withdrawn']);
    });

    it('a retried finding is recorded once', async () => {
      const started = await move(lead, await planned(), 'start');
      const clientId = uuidv7();
      await record(member, started.id, { id: clientId }).expect(201);
      const again = (await record(member, started.id, { id: clientId }).expect(201))
        .body as AuditBody;
      expect(again.findingList).toHaveLength(1);
    });

    it('is completed by the lead once concluded; findings and conclusion are frozen', async () => {
      const started = await move(lead, await planned(), 'start');
      const incomplete = await http(lead)
        .post(`/audits/${started.id}/transitions`, { action: 'complete', version: started.version })
        .expect(409);
      expect(incomplete.body.details).toEqual({
        reason: 'audit_incomplete',
        blockers: [{ kind: 'conclusion' }],
      });
      expect(
        await sqlState(() =>
          sqlA(`UPDATE audits SET status = 'COMPLETED', completed_at = now() WHERE id = $1`, [
            started.id,
          ]),
        ),
      ).toBe('23514');
      const byMember = await http(member)
        .put(`/audits/${started.id}/conclusion`, {
          version: started.version,
          conclusion: 'DÉMO x',
        })
        .expect(403);
      expect(reasonOf(byMember.body)).toBe('not_lead_auditor');
      const concluded = await conclude(started);
      expect(concluded.availableActions).toEqual(['complete']);
      const done = await move(lead, concluded, 'complete');
      expect(done).toMatchObject({
        status: 'COMPLETED',
        conclusion: 'DÉMO Satisfaisant',
        canRecord: false,
        canConclude: false,
      });
      const recorded = await record(member, done.id, {}).expect(409);
      expect(reasonOf(recorded.body)).toBe('not_recordable');
      const conclusion = await http(lead)
        .put(`/audits/${done.id}/conclusion`, { version: done.version, conclusion: 'x' })
        .expect(409);
      expect(reasonOf(conclusion.body)).toBe('not_recordable');
      const [event] = await sqlA<{ from_status: string; to_status: string; metadata: object }>(
        `SELECT from_status, to_status, metadata FROM audit_events
          WHERE action = 'audit.completed' AND resource_id = $1`,
        [done.id],
      );
      expect(event).toMatchObject({
        from_status: 'IN_PROGRESS',
        to_status: 'COMPLETED',
        metadata: { findings: 0 },
      });
    });

    it('a manager cancels a planned or started audit, with a reason', async () => {
      const audit = await planned();
      const missing = await http(manager)
        .post(`/audits/${audit.id}/transitions`, { action: 'cancel', version: audit.version })
        .expect(400);
      expect(reasonOf(missing.body)).toBe('reason_required');
      const cancelled = await move(manager, audit, 'cancel', 'DÉMO Arrêt technique');
      expect(cancelled.status).toBe('CANCELLED');
      const [event] = await sqlA<{ reason: string }>(
        `SELECT reason FROM audit_events WHERE action = 'audit.cancelled' AND resource_id = $1`,
        [audit.id],
      );
      expect(event?.reason).toBe('DÉMO Arrêt technique');
    });
  });

  // ------------------------------------------------------------ closure and actions

  describe('closure and corrective actions', () => {
    it('a closed audit is immutable; its findings stay sources of actions (exit criterion)', async () => {
      const done = await completedAudit();
      expect(done.findings).toEqual({
        MAJOR_NONCONFORMITY: 1,
        MINOR_NONCONFORMITY: 0,
        OBSERVATION: 1,
        STRENGTH: 1,
      });
      const [major, observation, strength] = done.findingList;
      if (!major || !observation || !strength) throw new Error('findings');
      expect([major.actionable, observation.actionable, strength.actionable]).toEqual([
        true,
        true,
        false,
      ]);
      const action = (source: string, title: string) =>
        http(capaManager).post('/capa', {
          source: { type: 'AUDIT_FINDING', id: source },
          type: 'CORRECTIVE',
          priority: 'HIGH',
          title,
          ownerId: capaManagerAccount.userId,
          dueDate: day(10),
        });
      const first = (await action(major.id, 'DÉMO Créer le registre').expect(201)).body as {
        siteId: string;
        source: { type: string; reference: string };
      };
      expect(first).toMatchObject({
        siteId: id.S1,
        source: { type: 'AUDIT_FINDING', reference: major.reference },
      });

      const closed = await move(manager, done, 'close');
      expect(closed).toMatchObject({ status: 'CLOSED', availableActions: [], canEdit: false });
      // Still a source once the audit is closed.
      await action(observation.id, 'DÉMO Revoir l’affichage').expect(201);
      const listed = (
        await http(capaManager).get(`/capa?sourceType=AUDIT_FINDING&sourceId=${major.id}`)
      ).body as { total: number };
      expect(listed.total).toBe(1);
      // A strength calls for no action.
      const refused = await action(strength.id, 'DÉMO Inutile').expect(409);
      expect(reasonOf(refused.body)).toBe('source_closed');

      // Nothing of the closed audit changes, through the API or the database.
      const edit = await http(manager)
        .patch(`/audits/${closed.id}`, { version: closed.version, title: 'x' })
        .expect(409);
      expect(reasonOf(edit.body)).toBe('not_editable');
      const cancel = await http(manager)
        .post(`/audits/${closed.id}/transitions`, {
          action: 'cancel',
          version: closed.version,
          reason: 'x',
        })
        .expect(409);
      expect(reasonOf(cancel.body)).toBe('transition_not_allowed');
      for (const sql of [
        `UPDATE audits SET title = 'x' WHERE id = $1`,
        `UPDATE audits SET conclusion = 'x' WHERE id = $1`,
        `UPDATE audit_findings SET description = 'x' WHERE audit_id = $1`,
        `DELETE FROM audit_findings WHERE audit_id = $1`,
        `DELETE FROM audits WHERE id = $1`,
      ]) {
        expect(await sqlState(() => sqlA(sql, [closed.id]))).toBe('42501');
      }
    });

    it('a finding still being audited, or withdrawn, takes no action', async () => {
      const started = await move(lead, await planned(), 'start');
      const [finding] = (
        (await record(member, started.id, { classification: 'MAJOR_NONCONFORMITY' }).expect(201))
          .body as AuditBody
      ).findingList;
      if (!finding) throw new Error('finding');
      const body = {
        source: { type: 'AUDIT_FINDING', id: finding.id },
        type: 'CORRECTIVE',
        priority: 'LOW',
        title: 'DÉMO Trop tôt',
        ownerId: capaManagerAccount.userId,
        dueDate: day(10),
      };
      const early = await http(capaManager).post('/capa', body).expect(409);
      expect(reasonOf(early.body)).toBe('source_closed');
      // Outside the scope or another tenant: the answer of an unknown finding.
      const outsider = await tokenOf(
        await accountWith([P.CAPA_READ, P.CAPA_MANAGE, P.AUDIT_READ], {
          type: 'site',
          id: id.S2,
        }),
      );
      const foreign = await http(outsider)
        .post('/capa', { ...body, ownerId: holderS2Account.userId })
        .expect(404);
      const unknown = await http(outsider)
        .post('/capa', {
          ...body,
          ownerId: holderS2Account.userId,
          source: { type: 'AUDIT_FINDING', id: uuidv7() },
        })
        .expect(404);
      expect({ ...foreign.body, requestId: undefined }).toEqual({
        ...unknown.body,
        requestId: undefined,
      });
      await http(tokenB).post('/capa', body).expect(404);
    });

    it('prints the audit report in the language asked, audited', async () => {
      const done = await completedAudit();
      const res = await server()
        .get(`${BASE}/${done.id}/pdf?locale=fr`)
        .set({ Authorization: `Bearer ${reader}` })
        .buffer(true)
        .parse((response, callback) => {
          const chunks: Buffer[] = [];
          response.on('data', (chunk: Buffer) => chunks.push(chunk));
          response.on('end', () => callback(null, Buffer.concat(chunks)));
        })
        .expect(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['content-disposition']).toBe(
        `attachment; filename="audit-${done.number}.pdf"`,
      );
      const { text } = await pdfText(res.body as Buffer);
      expect(text).toContain('Rapport d’audit');
      expect(text).toContain(done.number);
      expect(text).toContain('Statut : Terminé');
      expect(text).toContain('Écart majeur : 1');
      expect(text).toContain('DÉMO Registre des EPI absent');
      expect(text).toContain('DÉMO Satisfaisant');
      const [event] = await sqlA<{ actor_user_id: string }>(
        `SELECT actor_user_id FROM audit_events WHERE action = 'audit.pdf_generated' AND resource_id = $1`,
        [done.id],
      );
      expect(event?.actor_user_id).toBe(readerAccount.userId);
      await http(holderS2).get(`/audits/${done.id}/pdf`).expect(404);
    });
  });

  // ------------------------------------------------------------ lists

  describe('lists', () => {
    it('the annual programme, the caller’s audits, by status and search', async () => {
      const later = await planned({ plannedDate: day(400), title: 'DÉMO Audit lointain' });
      const year = Number(later.plannedDate.slice(0, 4));
      const programme = (
        await http(reader)
          .get(`/audits?year=${String(year)}&pageSize=100`)
          .expect(200)
      ).body as { items: { id: string; plannedDate: string }[] };
      expect(programme.items.map((item) => item.id)).toContain(later.id);
      expect(programme.items.every((item) => item.plannedDate.startsWith(String(year)))).toBe(true);
      const mine = (await http(member).get('/audits?mine=true&pageSize=100').expect(200)).body as {
        items: { id: string }[];
      };
      expect(mine.items.map((item) => item.id)).toContain(later.id);
      const others = (await http(local).get('/audits?mine=true&pageSize=100').expect(200)).body as {
        items: { id: string }[];
      };
      expect(others.items.map((item) => item.id)).not.toContain(later.id);
      const found = (await http(reader).get(`/audits?search=lointain&status=PLANNED`).expect(200))
        .body as { items: { id: string }[] };
      expect(found.items.map((item) => item.id)).toEqual([later.id]);
    });
  });

  // ------------------------------------------------------------ isolation and permissions

  describe('isolation and permissions', () => {
    let onS1: AuditBody;
    let onS2: AuditBody;
    let findingS1: FindingBody;

    beforeAll(async () => {
      onS1 = await move(lead, await planned(), 'start');
      onS1 = (await record(member, onS1.id, {}).expect(201)).body as AuditBody;
      const [finding] = onS1.findingList;
      if (!finding) throw new Error('finding');
      findingS1 = finding;
      const plannedS2 = await planned(
        {
          siteId: id.S2,
          templateId: templateOfS2.id,
          leadAuditorId: holderS2Account.userId,
          memberIds: [],
        },
        holderS2,
      );
      onS2 = await move(holderS2, plannedS2, 'start');
    });

    const routes = (audit: AuditBody, finding: FindingBody): EndpointCase[] => [
      { method: 'get', url: `${BASE}/${audit.id}` },
      { method: 'get', url: `${BASE}/${audit.id}/history` },
      { method: 'get', url: `${BASE}/${audit.id}/pdf` },
      {
        method: 'patch',
        url: `${BASE}/${audit.id}`,
        body: { version: audit.version, title: 'x' },
      },
      {
        method: 'post',
        url: `${BASE}/${audit.id}/transitions`,
        body: { action: 'cancel', version: audit.version, reason: 'x' },
      },
      {
        method: 'put',
        url: `${BASE}/${audit.id}/conclusion`,
        body: { version: audit.version, conclusion: 'x' },
      },
      {
        method: 'post',
        url: `${BASE}/${audit.id}/findings`,
        body: { classification: 'OBSERVATION', description: 'x' },
      },
      {
        method: 'patch',
        url: `${BASE}/${audit.id}/findings/${finding.id}`,
        body: { version: finding.version, description: 'x' },
      },
      {
        method: 'post',
        url: `${BASE}/${audit.id}/findings/${finding.id}/withdraw`,
        body: { version: finding.version },
      },
    ];

    it('CC-2: audit routes need audit:read, audit:manage or audit:perform', async () => {
      const create = { method: 'post' as const, url: BASE, body: plan() };
      const all: EndpointCase[] = [
        { method: 'get', url: BASE },
        { method: 'get', url: `${BASE}/planning-sites` },
        { method: 'get', url: `${BASE}/planning-options?siteId=${id.S1}` },
        create,
        ...routes(onS1, findingS1),
      ];
      for (const route of all) await expectPermissionRequired(app, route, nobody);
      // Reading allows neither planning nor recording.
      const writes: EndpointCase[] = [
        { method: 'get', url: `${BASE}/planning-sites` },
        { method: 'get', url: `${BASE}/planning-options?siteId=${id.S1}` },
        create,
        ...routes(onS1, findingS1).filter(
          (route) =>
            route.method === 'patch' || route.method === 'put' || route.url.includes('/findings'),
        ),
      ];
      for (const route of writes) await expectPermissionRequired(app, route, reader);
    });

    it('CC-1: a user of another tenant gets the answer of an unknown audit', async () => {
      for (const route of routes(onS1, findingS1)) {
        await expectInvisibleAcrossTenants(
          app,
          route,
          route.url.replace(onS1.id, uuidv7()),
          tokenB,
        );
      }
      await expectListExcludes(app, BASE, tokenB, [onS1.id, onS2.id]);
      await http(tokenB).get(`/audits/planning-options?siteId=${id.S1}`).expect(404);
      await http(tokenB).post('/audits', plan()).expect(404);
      // A finding of another audit is unknown under this one.
      await http(holderS2)
        .patch(`/audits/${onS2.id}/findings/${findingS1.id}`, {
          version: findingS1.version,
          description: 'x',
        })
        .expect(404);
    });

    it('scope: a holder of S2 neither sees nor changes an audit of S1', async () => {
      for (const route of routes(onS1, findingS1)) {
        await expectInvisibleOutsideScope(
          app,
          route,
          route.url.replace(onS1.id, uuidv7()),
          holderS2,
        );
      }
      await http(holderS2).get(`/audits/planning-options?siteId=${id.S1}`).expect(404);
      await expectListLimitedToScope(app, `${BASE}?pageSize=100&search=${onS2.number}`, holderS2, {
        visibleIds: [onS2.id],
        hiddenIds: [onS1.id],
      });
      await expectListExcludes(app, `${BASE}?pageSize=100`, reader, [onS2.id]);
    });
  });
});
