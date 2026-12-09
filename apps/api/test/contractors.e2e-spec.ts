import {
  type ContractorHistoryEntry,
  type ContractorHoursView,
  type ContractorOption,
  type ContractorSummary,
  type ContractorView,
  type Paginated,
  PERMISSIONS,
  type PermissionKey,
  type WorkedHoursYearView,
} from '@qhse/shared';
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
import { SAMPLE_FILES } from './support/sample-files.js';
import { asTenant, sqlState } from './support/tenants.js';

const API = '/api/v1';
const {
  CONTRACTOR_READ: READ,
  CONTRACTOR_MANAGE: MANAGE,
  CONTRACTOR_QUALIFY: QUALIFY,
  WORKED_HOURS_READ: HOURS_READ,
  WORKED_HOURS_MANAGE: HOURS_MANAGE,
  PEOPLE_READ,
  PEOPLE_MANAGE,
} = PERMISSIONS;
const pdf = (tag: string) => Buffer.concat([SAMPLE_FILES.pdf(), Buffer.from(`%${tag}\n`)]);
/** A month of the past, on every site of the test. */
const PERIOD = '2025-03';

/**
 * Contractors (lot P3-12): register, documents and validity, prequalification, workers
 * attached, the permit condition (see permits.e2e-spec), the hours by contractor.
 * Tenant A: C1 ── S1, S2; tenant B: CB ── SB.
 */
describe('Contractors (lot P3-12)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let adminA: Account;
  let tokenA: string;
  let tokenB: string;
  const id = {} as Record<'C1' | 'S1' | 'S2' | 'CB' | 'SB', string>;
  /** Reads the register. */
  let reader: string;
  /** Manages the register: records and documents, not the decisions. */
  let manager: string;
  /** Reads and decides the prequalification. */
  let qualifier: string;
  /** Holds contractor:read on S1 only: the register is managed on the whole tenant. */
  let readerS1: string;
  /** Enters the hours of S1. */
  let clerkS1: string;
  let nobody: string;

  const server = () => request(app.getHttpServer());
  const http = (token: string) => {
    const auth = { Authorization: `Bearer ${token}` };
    return {
      get: (url: string) => server().get(`${API}${url}`).set(auth),
      post: (url: string, body: object = {}) => server().post(`${API}${url}`).set(auth).send(body),
      patch: (url: string, body: object) => server().patch(`${API}${url}`).set(auth).send(body),
      put: (url: string, body: object) => server().put(`${API}${url}`).set(auth).send(body),
    };
  };
  const upload = (
    token: string,
    url: string,
    content: Buffer,
    fields: { id?: string; validUntil?: string } = {},
  ) => {
    let req = server().post(`${API}${url}`).set('Authorization', `Bearer ${token}`);
    if (fields.id) req = req.field('id', fields.id);
    if (fields.validUntil) req = req.field('validUntil', fields.validUntil);
    return req.attach('file', content, { filename: 'attestation.pdf' });
  };
  const reasonOf = (body: unknown) => (body as { details?: { reason?: string } }).details?.reason;
  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, adminA.tenantId, async () => (await owner.query<T>(sql, values)).rows);

  async function tokenOf(account: Account): Promise<string> {
    app.get(RateLimiter).reset();
    return (await openSession(app, account)).accessToken;
  }
  let counter = 0;
  async function accountWith(
    permissions: readonly PermissionKey[],
    scope?: { type: 'company' | 'site'; id: string },
  ): Promise<string> {
    counter += 1;
    return tokenOf(
      await addUser(owner, adminA, `contractor-user${String(counter)}`, { permissions, scope }),
    );
  }

  const created = async (token: string, name: string) =>
    (
      await http(token)
        .post('/contractors', { name: `DÉMO ${name}` })
        .expect(201)
    ).body as ContractorView;
  const viewOf = async (token: string, contractorId: string) =>
    (await http(token).get(`/contractors/${contractorId}`).expect(200)).body as ContractorView;
  const move = (token: string, contractor: ContractorView, action: string, extra: object = {}) =>
    http(token).post(`/contractors/${contractor.id}/transitions`, {
      action,
      version: contractor.version,
      ...extra,
    });
  const withDocument = async (contractor: ContractorView, title: string, required = true) =>
    (
      await http(manager)
        .post(`/contractors/${contractor.id}/documents`, { title: `DÉMO ${title}`, required })
        .expect(201)
    ).body as ContractorView;
  const documentOf = (view: ContractorView, title: string) => {
    const found = view.documents.find((document) => document.title === `DÉMO ${title}`);
    if (!found) throw new Error(`no document ${title}`);
    return found;
  };
  const person = async (siteId: string, name: string, contractorId: string | null) =>
    (
      await http(tokenA)
        .post('/people', {
          siteId,
          employerId: id.C1,
          contractorId,
          lastName: `DÉMO ${name}`,
          firstName: 'DÉMO',
        })
        .expect(201)
    ).body as { id: string; version: number; contractor: { id: string; name: string } | null };

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'contractor-alpha', { administrator: true });
    const adminB = await seedAccount(owner, 'contractor-bravo', { administrator: true });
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
            timeZone: 'Africa/Brazzaville',
            currencyCode: 'XAF',
          })
          .expect(201)
      ).body.id as string;
    id.C1 = await company(tokenA, 'C1');
    id.S1 = await site(tokenA, id.C1, 'S1');
    id.S2 = await site(tokenA, id.C1, 'S2');
    id.CB = await company(tokenB, 'CB');
    id.SB = await site(tokenB, id.CB, 'SB');
    reader = await accountWith([READ]);
    manager = await accountWith([READ, MANAGE]);
    qualifier = await accountWith([READ, QUALIFY]);
    readerS1 = await accountWith([READ], { type: 'site', id: id.S1 });
    clerkS1 = await accountWith([HOURS_READ, HOURS_MANAGE], { type: 'site', id: id.S1 });
    nobody = await accountWith([]);
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  describe('register and prequalification', () => {
    it('a contractor is numbered by the server, starts pending and is flagged until qualified', async () => {
      const contractor = await created(manager, 'Levage Nord');
      expect(contractor).toMatchObject({
        number: expect.stringMatching(/^SST-\d{4}$/) as unknown,
        status: 'PENDING',
        cleared: false,
        flags: ['not_qualified'],
        documents: [],
        canManage: true,
        availableActions: [],
      });
      // Only a holder of contractor:qualify decides; reject needs a reason.
      expect((await viewOf(qualifier, contractor.id)).availableActions).toEqual([
        'qualify',
        'reject',
      ]);
      expect(reasonOf((await move(manager, contractor, 'qualify').expect(403)).body)).toBe(
        'transition_forbidden',
      );
      expect(reasonOf((await move(qualifier, contractor, 'reject').expect(400)).body)).toBe(
        'reason_required',
      );
      const renamed = (
        await http(manager)
          .patch(`/contractors/${contractor.id}`, {
            version: contractor.version,
            name: 'DÉMO Levage Nord SARL',
            activity: 'DÉMO Levage et manutention',
          })
          .expect(200)
      ).body as ContractorView;
      expect(renamed).toMatchObject({ name: 'DÉMO Levage Nord SARL', version: 2 });
      const stale = await http(manager)
        .patch(`/contractors/${contractor.id}`, { version: 1, name: 'DÉMO x' })
        .expect(409);
      expect(reasonOf(stale.body)).toBe('stale_version');
    });

    it('qualifying needs every required document valid today, which the database repeats', async () => {
      let contractor = await created(manager, 'Échafaudage Sud');
      contractor = await withDocument(contractor, 'Attestation d’assurance');
      contractor = await withDocument(contractor, 'Agrément', true);
      contractor = await withDocument(contractor, 'Plaquette', false);
      expect(contractor.flags).toEqual(['not_qualified', 'document_missing']);
      expect(contractor.documents.map((document) => document.state)).toEqual([
        'missing',
        'missing',
        'missing',
      ]);
      expect((await viewOf(qualifier, contractor.id)).availableActions).toEqual(['reject']);
      const refused = await move(qualifier, contractor, 'qualify').expect(409);
      expect(reasonOf(refused.body)).toBe('documents_incomplete');

      // An expired file counts for nothing; a later one replaces it.
      const insurance = documentOf(contractor, 'Attestation d’assurance');
      const files = `/contractors/${contractor.id}/documents/${insurance.id}/files`;
      contractor = (
        await upload(manager, files, pdf('expired'), { validUntil: '2020-12-31' }).expect(201)
      ).body as ContractorView;
      expect(documentOf(contractor, 'Attestation d’assurance').state).toBe('expired');
      expect(contractor.flags).toEqual(['not_qualified', 'document_missing', 'document_expired']);
      contractor = (
        await upload(manager, files, pdf('valid'), { validUntil: '2099-12-31' }).expect(201)
      ).body as ContractorView;
      const renewed = documentOf(contractor, 'Attestation d’assurance');
      expect(renewed).toMatchObject({
        state: 'valid',
        current: { validUntil: '2099-12-31' },
        earlier: [{ validUntil: '2020-12-31' }],
      });
      // A link to a file of the document, for a reader of the register.
      const fileId = renewed.current?.id ?? '';
      const link = (
        await http(reader)
          .post(
            `/contractors/${contractor.id}/documents/${insurance.id}/files/${fileId}/download-link`,
          )
          .expect(200)
      ).body as { url: string };
      expect(link.url).toContain('http');
      // Excluded from the stand-alone files.
      await http(tokenA).get(`/files/${fileId}`).expect(404);

      // The approval is still missing: the database refuses a qualification all the same.
      const today = (await viewOf(reader, contractor.id)).today;
      expect(
        await sqlState(() =>
          sqlA(
            `UPDATE contractors SET status = 'QUALIFIED', qualified_on = $2, version = version + 1
             WHERE id = $1`,
            [contractor.id, today],
          ),
        ),
      ).toBe('23514');

      // A document without end date is valid; the optional one never blocks.
      const approval = documentOf(contractor, 'Agrément');
      contractor = (
        await upload(
          manager,
          `/contractors/${contractor.id}/documents/${approval.id}/files`,
          pdf('approval'),
        ).expect(201)
      ).body as ContractorView;
      expect(contractor.flags).toEqual(['not_qualified']);
      contractor = await viewOf(qualifier, contractor.id);
      expect(contractor.availableActions).toEqual(['qualify', 'reject']);
      contractor = (await move(qualifier, contractor, 'qualify').expect(200))
        .body as ContractorView;
      expect(contractor).toMatchObject({
        status: 'QUALIFIED',
        qualifiedOn: today,
        cleared: true,
        flags: [],
      });

      // Suspended and reinstated, each with its reason; then the history tells it all.
      await move(qualifier, contractor, 'suspend').expect(400);
      contractor = (
        await move(qualifier, contractor, 'suspend', { reason: 'DÉMO Accident grave' }).expect(200)
      ).body as ContractorView;
      expect(contractor).toMatchObject({
        status: 'SUSPENDED',
        statusReason: 'DÉMO Accident grave',
        cleared: false,
        flags: ['not_qualified'],
      });
      contractor = (
        await move(qualifier, contractor, 'reinstate', {
          reason: 'DÉMO Plan d’actions validé',
        }).expect(200)
      ).body as ContractorView;
      expect(contractor.status).toBe('QUALIFIED');
      const history = (await http(reader).get(`/contractors/${contractor.id}/history`).expect(200))
        .body as ContractorHistoryEntry[];
      expect(history.map((entry) => entry.action)).toEqual([
        'contractor.created',
        'contractor.document_added',
        'contractor.document_added',
        'contractor.document_added',
        'contractor.document_file_added',
        'contractor.document_file_added',
        'contractor.document_download_link_issued',
        'contractor.document_file_added',
        'contractor.qualified',
        'contractor.suspended',
        'contractor.reinstated',
      ]);
    });

    it('a document withdrawn no longer counts, takes no file and never changes again', async () => {
      let contractor = await created(manager, 'Nettoyage Est');
      contractor = await withDocument(contractor, 'Ancienne attestation');
      const document = documentOf(contractor, 'Ancienne attestation');
      await http(manager)
        .post(`/contractors/${contractor.id}/documents/${document.id}/withdraw`, {
          version: document.version,
        })
        .expect(400);
      contractor = (
        await http(manager)
          .post(`/contractors/${contractor.id}/documents/${document.id}/withdraw`, {
            version: document.version,
            reason: 'DÉMO Plus exigée',
          })
          .expect(200)
      ).body as ContractorView;
      expect(documentOf(contractor, 'Ancienne attestation')).toMatchObject({
        withdrawalReason: 'DÉMO Plus exigée',
      });
      expect(contractor.flags).toEqual(['not_qualified']);
      const refused = await upload(
        manager,
        `/contractors/${contractor.id}/documents/${document.id}/files`,
        pdf('late'),
      ).expect(409);
      expect(reasonOf(refused.body)).toBe('document_withdrawn');
      expect(
        await sqlState(() =>
          sqlA(`UPDATE contractor_documents SET title = 'DÉMO x' WHERE id = $1`, [document.id]),
        ),
      ).toBe('42501');
      expect(
        await sqlState(() => sqlA(`DELETE FROM contractor_documents WHERE id = $1`, [document.id])),
      ).toBe('42501');
      expect(
        await sqlState(() => sqlA(`DELETE FROM contractors WHERE id = $1`, [contractor.id])),
      ).toBe('42501');
    });

    it('the register flags those to watch; a rejected contractor takes no worker', async () => {
      const flagged = (
        await http(reader).get('/contractors?standing=flagged&pageSize=100').expect(200)
      ).body as Paginated<ContractorSummary>;
      expect(flagged.items.every((item) => !item.cleared)).toBe(true);
      const cleared = (
        await http(reader).get('/contractors?standing=cleared&pageSize=100').expect(200)
      ).body as Paginated<ContractorSummary>;
      expect(cleared.items.map((item) => item.name)).toEqual(['DÉMO Échafaudage Sud']);
      const found = (await http(reader).get('/contractors?search=nettoyage').expect(200))
        .body as Paginated<ContractorSummary>;
      expect(found.items.map((item) => item.name)).toEqual(['DÉMO Nettoyage Est']);

      let rejected = await created(manager, 'Peinture Ouest');
      rejected = (
        await move(qualifier, rejected, 'reject', { reason: 'DÉMO Hors critères' }).expect(200)
      ).body as ContractorView;
      const refused = await http(tokenA)
        .post('/people', {
          siteId: id.S1,
          employerId: id.C1,
          contractorId: rejected.id,
          lastName: 'DÉMO Refusé',
          firstName: 'DÉMO',
        })
        .expect(409);
      expect(reasonOf(refused.body)).toBe('contractor_unavailable');
      const worker = await person(id.S1, 'Peintre', null);
      expect(
        await sqlState(() =>
          sqlA(`UPDATE people SET contractor_id = $2 WHERE id = $1`, [worker.id, rejected.id]),
        ),
      ).toBe('23514');
      // Reopened, it may receive workers again.
      rejected = (await move(manager, rejected, 'reopen').expect(200)).body as ContractorView;
      expect(rejected.status).toBe('PENDING');
      const attached = (
        await http(tokenA)
          .patch(`/people/${worker.id}`, { version: worker.version, contractorId: rejected.id })
          .expect(200)
      ).body as { contractor: { id: string } | null };
      expect(attached.contractor).toMatchObject({ id: rejected.id });
      const listed = (await http(tokenA).get(`/people?contractorId=${rejected.id}`).expect(200))
        .body as Paginated<{ id: string }>;
      expect(listed.items.map((item) => item.id)).toEqual([worker.id]);
    });

    it('options: the contractors for whoever attaches workers or enters hours, nothing otherwise', async () => {
      expect((await http(nobody).get('/contractors/options').expect(200)).body).toEqual([]);
      const forPeople = await accountWith([PEOPLE_READ, PEOPLE_MANAGE], {
        type: 'site',
        id: id.S1,
      });
      const options = (await http(forPeople).get('/contractors/options').expect(200))
        .body as ContractorOption[];
      expect(options.map((option) => option.name)).toContain('DÉMO Levage Nord SARL');
      expect(
        ((await http(clerkS1).get('/contractors/options').expect(200)).body as unknown[]).length,
      ).toBeGreaterThan(0);
      await server().get(`${API}/contractors/options`).expect(401);
    });
  });

  describe('hours by contractor (D-11)', () => {
    let alpha: ContractorView;
    let beta: ContractorView;
    const hoursOf = async (token: string, siteId = id.S1) =>
      (await http(token).get(`/worked-hours/contractors?siteId=${siteId}&year=2025`).expect(200))
        .body as ContractorHoursView;
    const enter = (token: string, body: object) =>
      http(token).put('/worked-hours/contractor-entries', {
        siteId: id.S1,
        period: PERIOD,
        version: null,
        ...body,
      });
    const aggregateOf = async (period = PERIOD) => {
      const year = (await http(tokenA).get('/worked-hours?year=2025').expect(200))
        .body as WorkedHoursYearView;
      return year.sites
        .find((item) => item.siteId === id.S1)
        ?.periods.find((item) => item.period === period)
        ?.entries.find((entry) => entry.category === 'CONTRACTORS')?.hours;
    };

    beforeAll(async () => {
      alpha = await created(manager, 'Heures Alpha');
      beta = await created(manager, 'Heures Bêta');
    });

    it('"not entered" is never zero; the aggregate of the month becomes the sum of its detail', async () => {
      // A month entered as an aggregate before any detail.
      await http(clerkS1)
        .put('/worked-hours/entries', {
          siteId: id.S1,
          period: PERIOD,
          category: 'CONTRACTORS',
          hours: 999,
          version: null,
        })
        .expect(200);
      let view = await hoursOf(clerkS1);
      expect(view.rows).toEqual([]);
      expect(view.aggregate.find((cell) => cell.period === PERIOD)?.hours).toBe(999);
      expect(view.canManage).toBe(true);
      expect(view.available.map((option) => option.id)).toEqual(
        expect.arrayContaining([alpha.id, beta.id]),
      );

      view = (await enter(clerkS1, { contractorId: alpha.id, hours: 1200 }).expect(200))
        .body as ContractorHoursView;
      view = (await enter(clerkS1, { contractorId: beta.id, hours: 0 }).expect(200))
        .body as ContractorHoursView;
      const rowOf = (contractorId: string) =>
        view.rows.find((row) => row.contractor.id === contractorId);
      expect(rowOf(alpha.id)?.total).toBe(1200);
      // Zero hours entered is zero; a month never entered stays empty.
      expect(rowOf(beta.id)?.periods.find((cell) => cell.period === PERIOD)?.hours).toBe(0);
      expect(rowOf(beta.id)?.periods.find((cell) => cell.period === '2025-04')?.hours).toBeNull();
      expect(view.detailedPeriods).toEqual([PERIOD]);
      expect(await aggregateOf()).toBe(1200);
      expect(await aggregateOf('2025-04')).toBeUndefined();

      // A correction sends the version read; the aggregate follows.
      const cell = rowOf(alpha.id)?.periods.find((item) => item.period === PERIOD);
      await enter(clerkS1, { contractorId: alpha.id, hours: 1500, version: null }).expect(409);
      view = (
        await enter(clerkS1, {
          contractorId: alpha.id,
          hours: 1500,
          version: cell?.version,
        }).expect(200)
      ).body as ContractorHoursView;
      expect(await aggregateOf()).toBe(1500);

      // The aggregate of a detailed month is no longer entered directly, nor imported.
      const year = (await http(clerkS1).get('/worked-hours?year=2025').expect(200))
        .body as WorkedHoursYearView;
      const entry = year.sites
        .find((item) => item.siteId === id.S1)
        ?.periods.find((item) => item.period === PERIOD)
        ?.entries.find((item) => item.category === 'CONTRACTORS');
      const direct = await http(clerkS1)
        .put('/worked-hours/entries', {
          siteId: id.S1,
          period: PERIOD,
          category: 'CONTRACTORS',
          hours: 10,
          version: entry?.version,
        })
        .expect(409);
      expect(reasonOf(direct.body)).toBe('contractor_detail_entered');
      const imported = await http(clerkS1)
        .post('/worked-hours/import', {
          content: `site;period;category;hours\nS1;${PERIOD};CONTRACTORS;10\n`,
        })
        .expect(422);
      expect(
        (imported.body as { details: { errors: { line: number; reason: string }[] } }).details
          .errors,
      ).toEqual([{ line: 2, reason: 'contractor_detail' }]);

      // The database holds the sum too.
      expect(
        await sqlState(() =>
          sqlA(
            `UPDATE worked_hours SET hours = 10, version = version + 1
             WHERE site_id = $1 AND period = $2 AND category = 'CONTRACTORS'`,
            [id.S1, PERIOD],
          ),
        ),
      ).toBe('23514');
      expect(
        await sqlState(() =>
          sqlA(`DELETE FROM contractor_worked_hours WHERE contractor_id = $1`, [alpha.id]),
        ),
      ).toBe('42501');

      // Audited with the contractor, the aggregate with its source.
      const audit = await sqlA<{ action: string; metadata: Record<string, unknown> }>(
        `SELECT action, metadata FROM audit_events
         WHERE action LIKE 'worked_hours.%' ORDER BY occurred_at, id`,
      );
      expect(audit.map((event) => event.action)).toEqual([
        'worked_hours.recorded',
        'worked_hours.contractor_recorded',
        'worked_hours.recorded',
        'worked_hours.contractor_recorded',
        'worked_hours.contractor_recorded',
        'worked_hours.recorded',
      ]);
      expect(audit[2]?.metadata).toMatchObject({ source: 'contractor_detail' });
    });

    it('a month still to come, a contractor rejected, and the scope of the site', async () => {
      const future = await enter(clerkS1, {
        contractorId: alpha.id,
        hours: 10,
        period: '2099-01',
      }).expect(409);
      expect(reasonOf(future.body)).toBe('future_period');
      let rejected = await created(manager, 'Heures Rejeté');
      rejected = (
        await move(qualifier, rejected, 'reject', { reason: 'DÉMO Hors critères' }).expect(200)
      ).body as ContractorView;
      const refused = await enter(clerkS1, { contractorId: rejected.id, hours: 10 }).expect(409);
      expect(reasonOf(refused.body)).toBe('contractor_unavailable');
      // Unknown contractor: the same answer, nothing to learn.
      expect(
        reasonOf((await enter(clerkS1, { contractorId: uuidv7(), hours: 10 }).expect(409)).body),
      ).toBe('contractor_unavailable');

      // S2 is outside the clerk's scope: the answer of an unknown site.
      await http(clerkS1).get(`/worked-hours/contractors?siteId=${id.S2}&year=2025`).expect(404);
      await enter(clerkS1, { siteId: id.S2, contractorId: alpha.id, hours: 10 }).expect(404);
      const readerOnly = await accountWith([HOURS_READ], { type: 'site', id: id.S1 });
      expect((await hoursOf(readerOnly)).canManage).toBe(false);
      await enter(readerOnly, { contractorId: alpha.id, hours: 10 }).expect(403);
    });
  });

  describe('isolation and permissions', () => {
    let target: ContractorView;
    let documentId: string;
    let fileId: string;

    beforeAll(async () => {
      target = await withDocument(await created(manager, 'Cible'), 'Attestation');
      documentId = documentOf(target, 'Attestation').id;
      target = (
        await upload(
          manager,
          `/contractors/${target.id}/documents/${documentId}/files`,
          pdf('target'),
        ).expect(201)
      ).body as ContractorView;
      fileId = documentOf(target, 'Attestation').current?.id ?? '';
    });

    const routesOn = (): EndpointCase[] => {
      const c = `${API}/contractors/${target.id}`;
      const d = `${c}/documents/${documentId}`;
      return [
        { method: 'get', url: c },
        { method: 'patch', url: c, body: { version: target.version, name: 'DÉMO x' } },
        {
          method: 'post',
          url: `${c}/transitions`,
          body: { action: 'reject', version: 1, reason: 'x' },
        },
        { method: 'get', url: `${c}/history` },
        { method: 'post', url: `${c}/documents`, body: { title: 'DÉMO x', required: true } },
        { method: 'patch', url: d, body: { version: 1, title: 'DÉMO x' } },
        { method: 'post', url: `${d}/withdraw`, body: { version: 1, reason: 'x' } },
        { method: 'post', url: `${d}/files/${fileId}/download-link` },
      ];
    };
    const unknown = (url: string) =>
      url.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, () => uuidv7());

    it('CC-2: contractor routes need contractor permissions on the whole tenant', async () => {
      const lists: EndpointCase[] = [
        { method: 'get', url: `${API}/contractors` },
        { method: 'post', url: `${API}/contractors`, body: { name: 'DÉMO x' } },
        { method: 'get', url: `${API}/worked-hours/contractors?siteId=${id.S1}&year=2025` },
        {
          method: 'put',
          url: `${API}/worked-hours/contractor-entries`,
          body: {
            siteId: id.S1,
            period: PERIOD,
            contractorId: target.id,
            hours: 1,
            version: null,
          },
        },
      ];
      for (const route of [...routesOn(), ...lists]) {
        await expectPermissionRequired(app, route, nobody);
      }
      const files = `${API}/contractors/${target.id}/documents/${documentId}/files`;
      await server().post(files).attach('file', pdf('anonymous'), 'a.pdf').expect(401);
      await upload(nobody, files.slice(API.length), pdf('nobody')).expect(403);
      // A reader changes nothing.
      await upload(reader, files.slice(API.length), pdf('reader')).expect(403);
      await http(reader).post('/contractors', { name: 'DÉMO x' }).expect(403);
      await http(reader)
        .patch(`/contractors/${target.id}`, { version: target.version, name: 'DÉMO x' })
        .expect(403);
      // A manager does not decide the prequalification.
      expect(
        reasonOf((await move(manager, target, 'reject', { reason: 'DÉMO x' }).expect(403)).body),
      ).toBe('transition_forbidden');
    });

    it('scope: the register is managed on the whole tenant only; a site role opens nothing', async () => {
      await http(readerS1).get('/contractors').expect(403);
      await http(readerS1).get(`/contractors/${target.id}`).expect(403);
      await http(readerS1).get(`/contractors/${target.id}/history`).expect(403);
      // The names of the contractors, for a holder of contractor:read anywhere.
      expect(
        ((await http(readerS1).get('/contractors/options').expect(200)).body as unknown[]).length,
      ).toBeGreaterThan(0);
      const managerS1 = await accountWith([READ, MANAGE], { type: 'site', id: id.S1 });
      await http(managerS1).post('/contractors', { name: 'DÉMO x' }).expect(403);
    });

    it('CC-1: a user of another tenant gets the answer of an unknown contractor', async () => {
      for (const route of routesOn()) {
        await expectInvisibleAcrossTenants(app, route, unknown(route.url), tokenB);
      }
      await expectListExcludes(app, `${API}/contractors`, tokenB, [target.id]);
      expect((await http(tokenB).get('/contractors/options').expect(200)).body).toEqual([]);
      const files = `/contractors/${target.id}/documents/${documentId}/files`;
      const hidden = await upload(tokenB, files, pdf('hidden')).expect(404);
      const missing = await upload(tokenB, unknown(files), pdf('hidden')).expect(404);
      expect({ ...hidden.body, requestId: undefined }).toEqual({
        ...missing.body,
        requestId: undefined,
      });
      // Tenant A's contractors are unknown in tenant B: no worker, no hours.
      const refused = await http(tokenB)
        .post('/people', {
          siteId: id.SB,
          employerId: id.CB,
          contractorId: target.id,
          lastName: 'DÉMO Bravo',
          firstName: 'DÉMO',
        })
        .expect(409);
      expect(reasonOf(refused.body)).toBe('contractor_unavailable');
      const hours = await http(tokenB)
        .put('/worked-hours/contractor-entries', {
          siteId: id.SB,
          period: PERIOD,
          contractorId: target.id,
          hours: 1,
          version: null,
        })
        .expect(409);
      expect(reasonOf(hours.body)).toBe('contractor_unavailable');
      // The hours of a site of tenant A are unknown in tenant B.
      await expectInvisibleOutsideScope(
        app,
        { method: 'get', url: `${API}/worked-hours/contractors?siteId=${id.S1}&year=2025` },
        `${API}/worked-hours/contractors?siteId=${uuidv7()}&year=2025`,
        tokenB,
      );
    });
  });
});
