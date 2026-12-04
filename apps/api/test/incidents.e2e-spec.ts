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
  expectListExcludes,
  expectListLimitedToScope,
  expectPermissionRequired,
} from './support/endpoint-contract.js';
import { asTenant, sqlState } from './support/tenants.js';

const ZONE = 'Africa/Brazzaville';
const SITE = { countryCode: 'CG', timeZone: ZONE, currencyCode: 'XAF' };
const READ = PERMISSIONS.INCIDENT_READ;
const REPORT = PERMISSIONS.INCIDENT_REPORT;
const BASE = '/api/v1/incidents';

/** A time already past on the site's clocks, at minute precision. */
const pastLocal = (hoursAgo = 2) =>
  utcToZonedLocal(new Date(Date.now() - hoursAgo * 3_600_000), ZONE);

interface IncidentBody {
  id: string;
  number: string;
  status: string;
  version: number;
  occurredAt: string | null;
  occurredAtLocal: string | null;
  submittedAt: string | null;
  missingFields: string[];
  availableActions: string[];
}

/**
 * Organisation of tenant A:   C1 ── S1, S2      C2 ── S3
 * Tenant B has its own company CB and site SB.
 */
describe('incident reporting (lot P2-02)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let adminA: Account;
  let adminB: Account;
  let tokenA: string;
  let tokenB: string;
  type Place = 'C1' | 'C2' | 'S1' | 'S2' | 'S3' | 'CB' | 'SB';
  const id = {} as Record<Place, string>;
  /** Classification values of tenant A (and one of B). */
  const value = {} as Record<
    'accident' | 'nearMiss' | 'minor' | 'spillS2' | 'withdrawn' | 'ofB',
    string
  >;
  let reporterS1: string;
  let otherReporterS1: string;

  const server = () => request(app.getHttpServer());
  const api = (token: string) => {
    const auth = { Authorization: `Bearer ${token}` };
    return {
      get: (url: string) => server().get(`${BASE}${url}`).set(auth),
      post: (url: string, body: object = {}) => server().post(`${BASE}${url}`).set(auth).send(body),
      patch: (url: string, body: object) => server().patch(`${BASE}${url}`).set(auth).send(body),
    };
  };
  const http = (token: string) => ({
    post: (url: string, body: object = {}) =>
      server().post(`/api/v1${url}`).set('Authorization', `Bearer ${token}`).send(body),
  });

  async function tokenOf(account: Account): Promise<string> {
    app.get(RateLimiter).reset();
    return (await openSession(app, account)).accessToken;
  }

  let userCounter = 0;
  async function accountWith(
    permissions: readonly PermissionKey[],
    scope?: { type: 'company' | 'site' | 'department'; id: string },
  ): Promise<Account> {
    userCounter += 1;
    return addUser(owner, adminA, `incident-user${String(userCounter)}`, { permissions, scope });
  }
  const userWith = async (...args: Parameters<typeof accountWith>) =>
    tokenOf(await accountWith(...args));

  /** Every field a submission requires, valid on S1. */
  const complete = () => ({
    occurredAtLocal: pastLocal(),
    eventTypeId: value.nearMiss,
    severityId: value.minor,
    title: 'Chute de plain-pied',
    description: 'Un opérateur a glissé sur une flaque près de la pompe P-12.',
  });

  async function draft(token: string, body: object = {}): Promise<IncidentBody> {
    return (
      await api(token)
        .post('', { siteId: id.S1, ...body })
        .expect(201)
    ).body as IncidentBody;
  }

  async function submitted(token: string, siteId = id.S1): Promise<IncidentBody> {
    const created = await draft(token, { ...complete(), siteId });
    return (
      await api(token)
        .post(`/${created.id}/transitions`, { action: 'submit', version: created.version })
        .expect(200)
    ).body as IncidentBody;
  }

  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, adminA.tenantId, async () => (await owner.query<T>(sql, values)).rows);

  const auditOf = (incidentId: string) =>
    sqlA<{
      action: string;
      actor_user_id: string | null;
      from_status: string | null;
      to_status: string | null;
      metadata: Record<string, unknown>;
    }>(
      `SELECT action, actor_user_id, from_status, to_status, metadata
         FROM audit_events WHERE resource_id = $1 ORDER BY occurred_at, id`,
      [incidentId],
    );

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'inc-alpha', { administrator: true });
    adminB = await seedAccount(owner, 'inc-bravo', { administrator: true });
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
    id.C2 = await company(tokenA, 'C2');
    id.S1 = await site(tokenA, id.C1, 'S1');
    id.S2 = await site(tokenA, id.C1, 'S2');
    id.S3 = await site(tokenA, id.C2, 'S3');
    id.CB = await company(tokenB, 'CB');
    id.SB = await site(tokenB, id.CB, 'SB');

    const classification = async (
      token: string,
      kind: 'EVENT_TYPE' | 'SEVERITY',
      code: string,
      siteId?: string,
    ) =>
      (
        await http(token)
          .post('/incident-classification/values', {
            kind,
            code,
            rank: 1,
            labels: { fr: code, en: code },
            ...(siteId ? { siteId } : {}),
          })
          .expect(201)
      ).body.id as string;
    value.accident = await classification(tokenA, 'EVENT_TYPE', 'ACCIDENT');
    value.nearMiss = await classification(tokenA, 'EVENT_TYPE', 'NEAR_MISS');
    value.minor = await classification(tokenA, 'SEVERITY', 'MINOR');
    value.spillS2 = await classification(tokenA, 'EVENT_TYPE', 'SPILL', id.S2);
    value.withdrawn = await classification(tokenA, 'EVENT_TYPE', 'WITHDRAWN');
    await http(tokenA)
      .post(`/incident-classification/values/${value.withdrawn}/deactivate`)
      .expect(200);
    value.ofB = await classification(tokenB, 'EVENT_TYPE', 'NEAR_MISS');

    reporterS1 = await userWith([READ, REPORT], { type: 'site', id: id.S1 });
    otherReporterS1 = await userWith([READ, REPORT], { type: 'site', id: id.S1 });
  });

  afterAll(async () => {
    await owner?.end();
    await app?.close();
  });

  // ------------------------------------------------------------- the draft

  describe('a draft', () => {
    it('starts with its site alone; the server draws its number and audits it', async () => {
      const created = await draft(reporterS1);
      expect(created).toMatchObject({
        number: expect.stringMatching(/^INC-\d{4}$/),
        status: 'DRAFT',
        version: 1,
        occurredAt: null,
        submittedAt: null,
        missingFields: ['occurredAtLocal', 'eventTypeId', 'severityId', 'title', 'description'],
        availableActions: ['submit'],
      });
      const audit = await auditOf(created.id);
      expect(audit).toEqual([
        expect.objectContaining({
          action: 'incident.created',
          metadata: { number: created.number, siteId: id.S1 },
        }),
      ]);
    });

    it('refuses a number, a status or a reporter sent by the client', async () => {
      for (const field of [
        { number: 'INC-9999' },
        { status: 'SUBMITTED' },
        { reportedBy: uuidv7() },
      ]) {
        await api(reporterS1)
          .post('', { siteId: id.S1, ...field })
          .expect(400);
      }
    });

    it('takes a client identifier: a retry gives the same draft, another use is refused', async () => {
      const clientId = uuidv7();
      const first = await draft(reporterS1, { id: clientId });
      const again = await draft(reporterS1, { id: clientId });
      expect(again).toMatchObject({ id: clientId, number: first.number });
      const elsewhere = await api(reporterS1).post('', { id: clientId, siteId: id.S2 }).expect(409);
      expect(elsewhere.body.details).toEqual({ reason: 'id_taken' });
      const byOther = await api(otherReporterS1)
        .post('', { id: clientId, siteId: id.S1 })
        .expect(409);
      expect(byOther.body.details).toEqual({ reason: 'id_taken' });
    });

    it('reads the time on the site clocks, stores it in UTC, and refuses the future', async () => {
      const created = await draft(reporterS1);
      const updated = await api(reporterS1)
        .patch(`/${created.id}`, { version: 1, occurredAtLocal: '2026-12-01T10:30' })
        .expect(200);
      // Brazzaville is UTC+01:00.
      expect(updated.body).toMatchObject({
        occurredAt: '2026-12-01T09:30:00.000Z',
        occurredAtLocal: '2026-12-01T10:30',
        version: 2,
      });
      const future = utcToZonedLocal(new Date(Date.now() + 2 * 3_600_000), ZONE);
      const refused = await api(reporterS1)
        .patch(`/${created.id}`, { version: 2, occurredAtLocal: future })
        .expect(400);
      expect(refused.body.details).toEqual({ reason: 'occurred_in_future' });
      const [row] = await sqlA<{ occurred_at: Date }>(
        'SELECT occurred_at FROM incidents WHERE id = $1',
        [created.id],
      );
      expect(row?.occurred_at.toISOString()).toBe('2026-12-01T09:30:00.000Z');
    });

    it('accepts only a classification that applies, active, on its site', async () => {
      const created = await draft(reporterS1);
      for (const [field, valueId] of [
        ['eventTypeId', value.spillS2], // a value of another site
        ['eventTypeId', value.withdrawn], // deactivated
        ['eventTypeId', value.minor], // a severity given as an event type
        ['severityId', value.nearMiss], // and the reverse
        ['eventTypeId', value.ofB], // a value of another tenant
        ['eventTypeId', uuidv7()],
      ] as const) {
        const response = await api(reporterS1)
          .patch(`/${created.id}`, { version: 1, [field]: valueId })
          .expect(400);
        expect(response.body.details).toEqual({ reason: 'classification_not_applicable', field });
      }
      await api(reporterS1)
        .patch(`/${created.id}`, {
          version: 1,
          eventTypeId: value.accident,
          severityId: value.minor,
        })
        .expect(200);
    });

    it('is visible to its author alone, not even to a tenant administrator', async () => {
      const created = await draft(reporterS1, { title: 'Brouillon privé' });
      for (const token of [otherReporterS1, tokenA]) {
        await api(token).get(`/${created.id}`).expect(404);
        await api(token).patch(`/${created.id}`, { version: 1, title: 'Intrus' }).expect(404);
        await api(token)
          .post(`/${created.id}/transitions`, { action: 'submit', version: 1 })
          .expect(404);
        await expectListExcludes(app, `${BASE}?pageSize=100`, token, [created.id]);
      }
      const mine = await api(reporterS1).get('?mine=true&status=DRAFT&pageSize=100').expect(200);
      expect(mine.body.items.map((item: { id: string }) => item.id)).toContain(created.id);
    });

    it('detects a concurrent change (version)', async () => {
      const created = await draft(reporterS1);
      await api(reporterS1).patch(`/${created.id}`, { version: 1, title: 'Un' }).expect(200);
      const late = await api(reporterS1)
        .patch(`/${created.id}`, { version: 1, title: 'Deux' })
        .expect(409);
      expect(late.body.details).toEqual({ reason: 'stale_version' });
    });
  });

  // ------------------------------------------------------- the state machine

  describe('the transition', () => {
    it('submits a complete draft: status, time and audit in one transaction', async () => {
      const created = await draft(reporterS1, complete());
      expect(created.missingFields).toEqual([]);
      const response = await api(reporterS1)
        .post(`/${created.id}/transitions`, { action: 'submit', version: created.version })
        .expect(200);
      expect(response.body).toMatchObject({
        status: 'SUBMITTED',
        version: created.version + 1,
        submittedAt: expect.any(String),
        availableActions: [],
      });
      const audit = await auditOf(created.id);
      expect(audit.at(-1)).toEqual({
        action: 'incident.submitted',
        actor_user_id: expect.any(String),
        from_status: 'DRAFT',
        to_status: 'SUBMITTED',
        metadata: { action: 'submit', number: created.number, siteId: id.S1 },
      });
    });

    it('refuses an incomplete draft and says which fields are missing', async () => {
      const created = await draft(reporterS1, { title: 'Sans description' });
      const response = await api(reporterS1)
        .post(`/${created.id}/transitions`, { action: 'submit', version: 1 })
        .expect(409);
      expect(response.body.details).toEqual({
        reason: 'incomplete',
        fields: ['occurredAtLocal', 'eventTypeId', 'severityId', 'description'],
      });
      expect((await api(reporterS1).get(`/${created.id}`).expect(200)).body.status).toBe('DRAFT');
    });

    it('refuses a transition the table does not list (409), and changes nothing', async () => {
      const done = await submitted(reporterS1);
      const again = await api(reporterS1)
        .post(`/${done.id}/transitions`, { action: 'submit', version: done.version })
        .expect(409);
      expect(again.body.details).toEqual({ reason: 'transition_not_allowed' });
      // An action listed from another status only: refused the same way.
      const closing = await api(tokenA)
        .post(`/${done.id}/transitions`, { action: 'close', version: done.version })
        .expect(409);
      expect(closing.body.details).toEqual({ reason: 'transition_not_allowed' });
      // An action the state machine does not know is not even accepted as input.
      await api(reporterS1)
        .post(`/${done.id}/transitions`, { action: 'delete', version: done.version })
        .expect(400);
      const audit = await auditOf(done.id);
      expect(audit.filter((event) => event.action === 'incident.submitted')).toHaveLength(1);
    });

    it('refuses a listed transition without its permission (403)', async () => {
      const account = await accountWith([READ, REPORT], { type: 'site', id: id.S1 });
      const token = await tokenOf(account);
      const created = await draft(token, complete());
      // The reporter loses incident:report; the draft stays theirs and readable.
      await sqlA(
        `DELETE FROM role_permissions WHERE permission = $1 AND role_id IN
           (SELECT role_id FROM role_assignments WHERE user_id = $2)`,
        [REPORT, account.userId],
      );
      const viewed = await api(token).get(`/${created.id}`).expect(200);
      expect(viewed.body.availableActions).toEqual([]);
      const response = await api(token)
        .post(`/${created.id}/transitions`, { action: 'submit', version: created.version })
        .expect(403);
      expect(response.body.details).toEqual({ reason: 'transition_forbidden' });
      expect((await api(token).get(`/${created.id}`).expect(200)).body.status).toBe('DRAFT');
    });

    it('refuses a submission whose classification no longer applies', async () => {
      const temporary = (
        await http(tokenA)
          .post('/incident-classification/values', {
            kind: 'EVENT_TYPE',
            code: 'TEMPORARY',
            rank: 9,
            labels: { fr: 'Temporaire', en: 'Temporary' },
          })
          .expect(201)
      ).body.id as string;
      const created = await draft(reporterS1, { ...complete(), eventTypeId: temporary });
      await http(tokenA)
        .post(`/incident-classification/values/${temporary}/deactivate`)
        .expect(200);
      const response = await api(reporterS1)
        .post(`/${created.id}/transitions`, { action: 'submit', version: created.version })
        .expect(409);
      expect(response.body.details).toEqual({
        reason: 'classification_not_applicable',
        field: 'eventTypeId',
      });
    });

    it('changes the status only through the transition: a status in a change is refused', async () => {
      const created = await draft(reporterS1, complete());
      await api(reporterS1)
        .patch(`/${created.id}`, { version: created.version, status: 'SUBMITTED' })
        .expect(400);
      await api(reporterS1)
        .patch(`/${created.id}`, {
          version: created.version,
          submittedAt: new Date().toISOString(),
        })
        .expect(400);
      expect((await api(reporterS1).get(`/${created.id}`).expect(200)).body.status).toBe('DRAFT');
    });

    it('freezes the declaration once submitted, for the reporter and in the database', async () => {
      const done = await submitted(reporterS1);
      const refused = await api(reporterS1)
        .patch(`/${done.id}`, { version: done.version, title: 'Corrigé' })
        .expect(409);
      expect(refused.body.details).toEqual({ reason: 'not_editable' });
      for (const statement of [
        `UPDATE incidents SET title = 'Corrigé' WHERE id = $1`,
        `UPDATE incidents SET status = 'DRAFT', submitted_at = NULL WHERE id = $1`,
        `DELETE FROM incidents WHERE id = $1`,
      ]) {
        expect(await sqlState(() => sqlA(statement, [done.id]))).toBe('42501');
      }
    });
  });

  // ------------------------------------------------------------- CC-1 / CC-2

  describe('isolation and permissions', () => {
    let inS1: IncidentBody;
    let inS2: IncidentBody;
    let inS3: IncidentBody;

    beforeAll(async () => {
      inS1 = await submitted(reporterS1);
      inS2 = await submitted(tokenA, id.S2);
      inS3 = await submitted(tokenA, id.S3);
    });

    const routes = (incident: IncidentBody): EndpointCase[] => [
      { method: 'get', url: `${BASE}/${incident.id}` },
      {
        method: 'patch',
        url: `${BASE}/${incident.id}`,
        body: { version: incident.version, title: 'X' },
      },
      {
        method: 'post',
        url: `${BASE}/${incident.id}/transitions`,
        body: { action: 'submit', version: incident.version },
      },
    ];

    it('CC-2: every route needs its permission', async () => {
      const nobody = await userWith([]);
      const readerOnly = await userWith([READ]);
      await expectPermissionRequired(app, { method: 'get', url: BASE }, nobody);
      for (const url of [
        `${BASE}/reporting-sites`,
        `${BASE}/reporting-sites/${id.S1}/classification`,
      ]) {
        await expectPermissionRequired(app, { method: 'get', url }, readerOnly);
      }
      await expectPermissionRequired(
        app,
        { method: 'post', url: BASE, body: { siteId: id.S1 } },
        readerOnly,
      );
      for (const route of routes(inS1)) {
        await expectPermissionRequired(app, route, route.method === 'patch' ? readerOnly : nobody);
      }
    });

    it('CC-1: a user of another tenant gets the answer of an unknown incident', async () => {
      for (const route of routes(inS1)) {
        await expectInvisibleAcrossTenants(
          app,
          route,
          route.url.replace(inS1.id, uuidv7()),
          tokenB,
        );
      }
      await expectListExcludes(app, `${BASE}?pageSize=100`, tokenB, [inS1.id, inS2.id, inS3.id]);
      // The sites of A are not offered to B, nor their classification.
      const sitesOfB = await api(tokenB).get('/reporting-sites').expect(200);
      expect(sitesOfB.body.map((site: { id: string }) => site.id)).toEqual([id.SB]);
      await expectInvisibleAcrossTenants(
        app,
        { method: 'get', url: `${BASE}/reporting-sites/${id.S1}/classification` },
        `${BASE}/reporting-sites/${uuidv7()}/classification`,
        tokenB,
      );
      // Neither a site of A for a new draft, nor a classification of A on a site of B.
      await api(tokenB).post('', { siteId: id.S1 }).expect(404);
      const onB = await api(tokenB)
        .post('', { siteId: id.SB, eventTypeId: value.nearMiss })
        .expect(400);
      expect(onB.body.details).toEqual({
        reason: 'classification_not_applicable',
        field: 'eventTypeId',
      });
    });

    it('scope: a reader of S1 sees the submitted incidents of S1, nothing of S2', async () => {
      const readerS1 = await userWith([READ], { type: 'site', id: id.S1 });
      const all = (await api(tokenA).get('?status=SUBMITTED&pageSize=100').expect(200)).body
        .items as { id: string; siteId: string }[];
      await expectListLimitedToScope(app, `${BASE}?status=SUBMITTED&pageSize=100`, readerS1, {
        visibleIds: all.filter((item) => item.siteId === id.S1).map((item) => item.id),
        hiddenIds: [inS2.id, inS3.id],
      });
      await expectInvisibleOutsideScope(
        app,
        { method: 'get', url: `${BASE}/${inS2.id}` },
        `${BASE}/${uuidv7()}`,
        readerS1,
      );
      await api(readerS1).get(`/${inS1.id}`).expect(200);
    });

    it('scope: a reporter of S1 reports on S1 only', async () => {
      const sites = await api(reporterS1).get('/reporting-sites').expect(200);
      expect(sites.body).toEqual([
        { id: id.S1, name: 'Site S1', companyName: 'Company C1', timeZone: ZONE },
      ]);
      const options = await api(reporterS1)
        .get(`/reporting-sites/${id.S1}/classification`)
        .expect(200);
      const offered = options.body.map((item: { id: string }) => item.id);
      expect(offered).toEqual(
        expect.arrayContaining([value.nearMiss, value.accident, value.minor]),
      );
      expect(offered).not.toContain(value.spillS2);
      expect(offered).not.toContain(value.withdrawn);
      await expectInvisibleOutsideScope(
        app,
        { method: 'get', url: `${BASE}/reporting-sites/${id.S2}/classification` },
        `${BASE}/reporting-sites/${uuidv7()}/classification`,
        reporterS1,
      );
      await api(reporterS1).post('', { siteId: id.S2 }).expect(404);
      await api(reporterS1).post('', { siteId: id.S3 }).expect(404);
      const created = await draft(reporterS1);
      await api(reporterS1)
        .patch(`/${created.id}`, { version: created.version, siteId: id.S2 })
        .expect(404);
      await expectInvisibleOutsideScope(
        app,
        { method: 'get', url: `${BASE}/${inS2.id}` },
        `${BASE}/${uuidv7()}`,
        reporterS1,
      );
    });

    it('scope: a reader of company C1 sees S1 and S2, not S3', async () => {
      const readerC1 = await userWith([READ], { type: 'company', id: id.C1 });
      const all = (await api(tokenA).get('?status=SUBMITTED&pageSize=100').expect(200)).body
        .items as { id: string; siteId: string }[];
      await expectListLimitedToScope(app, `${BASE}?status=SUBMITTED&pageSize=100`, readerC1, {
        visibleIds: all.filter((item) => item.siteId !== id.S3).map((item) => item.id),
        hiddenIds: [inS3.id],
      });
      expect(all.map((item) => item.siteId)).toEqual(expect.arrayContaining([id.S1, id.S2]));
    });
  });
});
