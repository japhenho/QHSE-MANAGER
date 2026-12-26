import { createHash } from 'node:crypto';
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
import { SAMPLE_FILES } from './support/sample-files.js';
import { asTenant, sqlState } from './support/tenants.js';

const ZONE = 'Africa/Brazzaville';
const SITE = { countryCode: 'CG', timeZone: ZONE, currencyCode: 'XAF' };
const P = PERMISSIONS;
const BASE = '/api/v1/inspections';

const labels = (text: string) => ({ fr: `DÉMO ${text}`, en: `DEMO ${text}` });

/** A conformity point, a bounded number asking for a photo, an optional text. */
function definition(): ChecklistDefinition {
  return {
    sections: [
      {
        id: uuidv7(),
        labels: labels('Accès'),
        points: [
          {
            id: uuidv7(),
            labels: labels('Balisage en place'),
            response: { type: 'CONFORMITY' },
            required: true,
            photoRequired: false,
          },
          {
            id: uuidv7(),
            labels: labels('Pression extincteur'),
            response: { type: 'NUMBER', unit: 'bar', min: 2, max: 10 },
            required: true,
            photoRequired: true,
          },
        ],
      },
      {
        id: uuidv7(),
        labels: labels('Observations'),
        points: [
          {
            id: uuidv7(),
            labels: labels('Remarque'),
            response: { type: 'TEXT' },
            required: false,
            photoRequired: false,
          },
        ],
      },
    ],
  };
}

interface Template {
  id: string;
  number: string;
  versionId: string;
  definition: ChecklistDefinition;
}

interface InspectionBody {
  id: string;
  number: string;
  status: string;
  site: { id: string };
  template: { id: string; number: string };
  inspector: { id: string; email: string };
  plannedDate: string;
  overdue: boolean;
  findings: number;
  version: number;
  checklist: { versionId: string; versionNumber: number; definition: ChecklistDefinition } | null;
  answers: { pointId: string; answer: unknown; comment: string | null; version: number }[];
  blockers: { kind: string; section: number; point: number }[];
  findingList: { id: string; reference: string; pointId: string; comment: string | null }[];
  availableActions: string[];
  canAnswer: boolean;
  canEdit: boolean;
}

interface AnswerBody {
  pointId: string;
  answer: { type: string; value: unknown };
  comment: string | null;
  outOfRange: boolean;
  version: number;
}

interface PhotoBody {
  id: string;
  pointId: string;
  archivedAt: string | null;
  canRemove: boolean;
  file: { id: string };
}

/** A point of a definition by position (0-based). */
function pointOf(content: ChecklistDefinition, section: number, point: number): string {
  const found = content.sections[section]?.points[point];
  if (!found) throw new Error('point');
  return found.id;
}

/**
 * Inspections: planning, execution on a frozen version, completion, findings (lot P2-11).
 * Tenant A: C1 ── S1, S2; tenant B: CB ── SB.
 */
describe('Inspections (lot P2-11)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let clock: FakeClock;
  let adminA: Account;
  let tokenA: string;
  let tokenB: string;
  const id = {} as Record<'C1' | 'S1' | 'S2' | 'CB' | 'SB', string>;
  /** Manages the checklist templates of the whole tenant. */
  let templates: string;
  /** Plans the inspections of S1. */
  let planner: string;
  /** Inspects on S1. */
  let inspectorAccount: Account;
  let inspector: string;
  /** Inspects on S1 as well. */
  let otherInspectorAccount: Account;
  let otherInspector: string;
  /** Holds inspection:perform on S1 but does not read the inspections there. */
  let performerOnlyAccount: Account;
  /** Reads the inspections of S1. */
  let readerAccount: Account;
  let reader: string;
  /** Plans and inspects on S2. */
  let holderS2: string;
  let holderS2Account: Account;
  /** Manages the actions of S1 and reads its inspections. */
  let capaManagerAccount: Account;
  let capaManager: string;
  /** Holds nothing. */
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
  const photo = (
    token: string,
    inspectionId: string,
    pointId: string,
    clientId?: string,
    signed?: { content: Buffer; sha: string },
  ) => {
    let req = server()
      .post(`${BASE}/${inspectionId}/photos`)
      .set('Authorization', `Bearer ${token}`);
    if (signed) req = req.set('X-Content-SHA256', signed.sha);
    req = req.field('pointId', pointId);
    if (clientId) req = req.field('id', clientId);
    return req.attach('file', signed?.content ?? SAMPLE_FILES.png(), { filename: 'photo.png' });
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
    return addUser(owner, adminA, `inspection-user${String(counter)}`, { permissions, scope });
  }
  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, adminA.tenantId, async () => (await owner.query<T>(sql, values)).rows);

  /** A day of the site's calendar, `days` after today (on the test clock). */
  const day = (days: number) => {
    const today = new Date(`${todayIn(ZONE, clock.now())}T00:00:00Z`);
    return new Date(today.getTime() + days * 86_400_000).toISOString().slice(0, 10);
  };

  /** A template of a place, published at once. */
  async function publishedTemplate(siteId?: string): Promise<Template> {
    const content = definition();
    const created = (
      await http(templates)
        .post('/checklists', {
          title: labels('Inspection'),
          definition: content,
          ...(siteId ? { siteId } : {}),
        })
        .expect(201)
    ).body as { id: string; number: string; versions: { id: string; version?: number }[] };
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
    return { id: created.id, number: created.number, versionId: draft.id, definition: content };
  }

  async function planned(
    overrides: Partial<{ siteId: string; templateId: string; inspectorId: string }> = {},
    token = planner,
  ): Promise<InspectionBody> {
    return (
      await http(token)
        .post('/inspections', {
          siteId: id.S1,
          templateId: tenantTemplate.id,
          inspectorId: inspectorAccount.userId,
          plannedDate: day(1),
          ...overrides,
        })
        .expect(201)
    ).body as InspectionBody;
  }
  const inspectionOf = async (token: string, inspectionId: string) =>
    (await http(token).get(`/inspections/${inspectionId}`).expect(200)).body as InspectionBody;
  async function move(
    token: string,
    inspection: InspectionBody,
    action: string,
    reason?: string,
  ): Promise<InspectionBody> {
    return (
      await http(token)
        .post(`/inspections/${inspection.id}/transitions`, {
          action,
          version: inspection.version,
          ...(reason ? { reason } : {}),
        })
        .expect(200)
    ).body as InspectionBody;
  }
  const answer = (
    token: string,
    inspectionId: string,
    pointId: string,
    value: object,
    version: number | null = null,
    comment?: string,
  ) =>
    http(token).put(`/inspections/${inspectionId}/answers/${pointId}`, {
      version,
      answer: value,
      ...(comment === undefined ? {} : { comment }),
    });
  const compliant = { type: 'CONFORMITY', value: 'COMPLIANT' };
  const notCompliant = { type: 'CONFORMITY', value: 'NON_COMPLIANT' };

  /** Started by the inspector, every required point answered and photographed. */
  async function readyToComplete(conformity = notCompliant): Promise<InspectionBody> {
    const started = await move(inspector, await planned(), 'start');
    const content = started.checklist?.definition;
    if (!content) throw new Error('frozen');
    await answer(
      inspector,
      started.id,
      pointOf(content, 0, 0),
      conformity,
      null,
      'DÉMO Ruban absent',
    ).expect(200);
    await answer(inspector, started.id, pointOf(content, 0, 1), {
      type: 'NUMBER',
      value: 6,
    }).expect(200);
    await photo(inspector, started.id, pointOf(content, 0, 1)).expect(201);
    return inspectionOf(inspector, started.id);
  }

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'inspection-alpha', { administrator: true });
    const adminB = await seedAccount(owner, 'inspection-bravo', { administrator: true });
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
    templates = await tokenOf(await accountWith([P.CHECKLIST_READ, P.CHECKLIST_MANAGE]));
    planner = await tokenOf(await accountWith([P.INSPECTION_READ, P.INSPECTION_MANAGE], s1));
    inspectorAccount = await accountWith([P.INSPECTION_READ, P.INSPECTION_PERFORM], s1);
    inspector = await tokenOf(inspectorAccount);
    otherInspectorAccount = await accountWith([P.INSPECTION_READ, P.INSPECTION_PERFORM], s1);
    otherInspector = await tokenOf(otherInspectorAccount);
    performerOnlyAccount = await accountWith([P.INSPECTION_PERFORM], s1);
    readerAccount = await accountWith([P.INSPECTION_READ], s1);
    reader = await tokenOf(readerAccount);
    holderS2Account = await accountWith(
      [P.INSPECTION_READ, P.INSPECTION_MANAGE, P.INSPECTION_PERFORM],
      s2,
    );
    holderS2 = await tokenOf(holderS2Account);
    capaManagerAccount = await accountWith([P.CAPA_READ, P.CAPA_MANAGE, P.INSPECTION_READ], s1);
    capaManager = await tokenOf(capaManagerAccount);
    nobody = await tokenOf(await accountWith([]));

    tenantTemplate = await publishedTemplate();
    templateOfS2 = await publishedTemplate(id.S2);
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  // ------------------------------------------------------------ planning

  describe('planning', () => {
    it('offers the sites, published templates and eligible inspectors of the caller’s scope', async () => {
      expect((await http(planner).get('/inspections/planning-sites').expect(200)).body).toEqual([
        { id: id.S1, name: 'Site S1', companyName: 'Company C1', timeZone: ZONE },
      ]);
      const options = (
        await http(planner).get(`/inspections/planning-options?siteId=${id.S1}`).expect(200)
      ).body as {
        templates: { id: string; versionNumber: number; points: number }[];
        inspectors: { id: string }[];
      };
      // The template of S2 does not apply to S1.
      expect(options.templates).toEqual([
        expect.objectContaining({ id: tenantTemplate.id, versionNumber: 1, points: 3 }),
      ]);
      const inspectors = options.inspectors.map((person) => person.id);
      expect(inspectors).toEqual(
        expect.arrayContaining([inspectorAccount.userId, otherInspectorAccount.userId]),
      );
      // Performing without reading, or reading without performing, is not enough.
      expect(inspectors).not.toContain(performerOnlyAccount.userId);
      expect(inspectors).not.toContain(readerAccount.userId);
      await http(planner).get(`/inspections/planning-options?siteId=${id.S2}`).expect(404);
    });

    it('a planner of S1 plans an inspection, numbered by the server, traced', async () => {
      const inspection = await planned();
      expect(inspection).toMatchObject({
        status: 'PLANNED',
        site: { id: id.S1 },
        template: { id: tenantTemplate.id, number: tenantTemplate.number },
        inspector: { id: inspectorAccount.userId },
        plannedDate: day(1),
        overdue: false,
        findings: 0,
        checklist: { versionId: tenantTemplate.versionId, versionNumber: 1 },
        answers: [],
        canEdit: true,
        canAnswer: false,
        // Only the inspector starts it.
        availableActions: ['cancel'],
      });
      expect(inspection.number).toMatch(/^INS-\d{4}$/);
      const audit = await sqlA<{ action: string; metadata: Record<string, unknown> }>(
        'SELECT action, metadata FROM audit_events WHERE resource_id = $1',
        [inspection.id],
      );
      expect(audit).toEqual([
        expect.objectContaining({
          action: 'inspection.created',
          metadata: expect.objectContaining({ number: inspection.number, plannedDate: day(1) }),
        }),
      ]);
      expect((await inspectionOf(inspector, inspection.id)).availableActions).toEqual(['start']);
    });

    it('refuses a past day, a template that does not apply and an ineligible inspector', async () => {
      const body = {
        siteId: id.S1,
        templateId: tenantTemplate.id,
        inspectorId: inspectorAccount.userId,
        plannedDate: day(0),
      };
      // Today is accepted; yesterday is over on the site.
      await http(planner).post('/inspections', body).expect(201);
      const past = await http(planner)
        .post('/inspections', { ...body, plannedDate: day(-1) })
        .expect(400);
      expect(reasonOf(past.body)).toBe('date_in_past');
      const elsewhere = await http(planner)
        .post('/inspections', { ...body, templateId: templateOfS2.id })
        .expect(409);
      expect(reasonOf(elsewhere.body)).toBe('template_unavailable');
      for (const account of [performerOnlyAccount, readerAccount, holderS2Account]) {
        const refused = await http(planner)
          .post('/inspections', { ...body, inspectorId: account.userId })
          .expect(400);
        expect(reasonOf(refused.body)).toBe('inspector_not_eligible');
      }
      await http(planner)
        .post('/inspections', { ...body, siteId: id.S2, templateId: templateOfS2.id })
        .expect(404);
    });

    it('a retried creation gives the same inspection back; another author gets id_taken', async () => {
      const clientId = uuidv7();
      const body = {
        id: clientId,
        siteId: id.S1,
        templateId: tenantTemplate.id,
        inspectorId: inspectorAccount.userId,
        plannedDate: day(3),
      };
      const first = (await http(planner).post('/inspections', body).expect(201))
        .body as InspectionBody;
      const replay = (await http(planner).post('/inspections', body).expect(201))
        .body as InspectionBody;
      expect(replay).toMatchObject({ id: clientId, number: first.number });
      const stolen = await http(holderS2).post('/inspections', body).expect(409);
      expect(reasonOf(stolen.body)).toBe('id_taken');
    });

    it('a planned inspection changes inspector or day, with its version, audited', async () => {
      const inspection = await planned();
      const changed = (
        await http(planner)
          .patch(`/inspections/${inspection.id}`, {
            version: inspection.version,
            inspectorId: otherInspectorAccount.userId,
            plannedDate: day(5),
          })
          .expect(200)
      ).body as InspectionBody;
      expect(changed).toMatchObject({
        inspector: { id: otherInspectorAccount.userId },
        plannedDate: day(5),
        version: inspection.version + 1,
      });
      const stale = await http(planner)
        .patch(`/inspections/${inspection.id}`, {
          version: inspection.version,
          plannedDate: day(6),
        })
        .expect(409);
      expect(reasonOf(stale.body)).toBe('stale_version');
      const past = await http(planner)
        .patch(`/inspections/${inspection.id}`, { version: changed.version, plannedDate: day(-2) })
        .expect(400);
      expect(reasonOf(past.body)).toBe('date_in_past');
      await http(reader)
        .patch(`/inspections/${inspection.id}`, { version: changed.version, plannedDate: day(6) })
        .expect(403);
      const [event] = await sqlA<{ metadata: Record<string, unknown> }>(
        `SELECT metadata FROM audit_events WHERE resource_id = $1 AND action = 'inspection.updated'`,
        [inspection.id],
      );
      expect(event?.metadata).toMatchObject({
        before: { inspectorId: inspectorAccount.userId, plannedDate: day(1) },
        after: { inspectorId: otherInspectorAccount.userId, plannedDate: day(5) },
      });
    });
  });

  // ------------------------------------------------------------ execution

  describe('execution', () => {
    it('only the inspector starts it, which freezes the published version', async () => {
      const inspection = await planned();
      const refused = await http(otherInspector)
        .post(`/inspections/${inspection.id}/transitions`, {
          action: 'start',
          version: inspection.version,
        })
        .expect(403);
      expect(reasonOf(refused.body)).toBe('not_inspector');
      const started = await move(inspector, inspection, 'start');
      expect(started).toMatchObject({
        status: 'IN_PROGRESS',
        checklist: { versionId: tenantTemplate.versionId, versionNumber: 1 },
        canAnswer: true,
        canEdit: false,
        availableActions: [],
        blockers: [
          { kind: 'answer', section: 1, point: 1 },
          { kind: 'answer', section: 1, point: 2 },
        ],
      });
      const frozen = await sqlA<{ checklist_version_id: string }>(
        'SELECT checklist_version_id FROM inspections WHERE id = $1',
        [inspection.id],
      );
      expect(frozen).toEqual([{ checklist_version_id: tenantTemplate.versionId }]);
      const patch = await http(planner)
        .patch(`/inspections/${inspection.id}`, { version: started.version, plannedDate: day(4) })
        .expect(409);
      expect(reasonOf(patch.body)).toBe('not_editable');
      // The database keeps the version frozen.
      expect(
        await sqlState(() =>
          sqlA('UPDATE inspections SET checklist_version_id = $2 WHERE id = $1', [
            inspection.id,
            templateOfS2.versionId,
          ]),
        ),
      ).not.toBeNull();
    });

    it('a new published version leaves a started inspection on the version it froze', async () => {
      const started = await move(inspector, await planned(), 'start');
      const waiting = await planned();
      // A version 2 with one more point, published.
      const draft = (
        await http(templates).post(`/checklists/${tenantTemplate.id}/versions`).expect(201)
      ).body as { id: string; version: number; definition: ChecklistDefinition };
      const extended = structuredClone(draft.definition);
      extended.sections[1]?.points.push({
        id: uuidv7(),
        labels: labels('Extincteur accessible'),
        response: { type: 'CONFORMITY' },
        required: false,
        photoRequired: false,
      });
      const saved = (
        await http(templates)
          .patch(`/checklists/${tenantTemplate.id}/versions/${draft.id}`, {
            version: draft.version,
            definition: extended,
          })
          .expect(200)
      ).body as { version: number };
      await http(templates)
        .post(`/checklists/${tenantTemplate.id}/versions/${draft.id}/transitions`, {
          action: 'publish',
          version: saved.version,
        })
        .expect(200);
      expect((await inspectionOf(inspector, started.id)).checklist).toMatchObject({
        versionId: tenantTemplate.versionId,
        versionNumber: 1,
      });
      // One still planned will freeze version 2 when it starts.
      const later = await move(inspector, waiting, 'start');
      expect(later.checklist).toMatchObject({ versionId: draft.id, versionNumber: 2 });
      tenantTemplate = { ...tenantTemplate, versionId: draft.id, definition: extended };
    });

    it('saves each answer on its own: kept across a reload, typed, versioned', async () => {
      const started = await move(inspector, await planned(), 'start');
      const content = started.checklist?.definition;
      if (!content) throw new Error('frozen');
      const beacon = pointOf(content, 0, 0);
      const pressure = pointOf(content, 0, 1);
      const first = (await answer(inspector, started.id, beacon, compliant).expect(200))
        .body as AnswerBody;
      expect(first).toMatchObject({ pointId: beacon, answer: compliant, version: 1 });
      const low = (
        await answer(
          inspector,
          started.id,
          pressure,
          { type: 'NUMBER', value: 1 },
          null,
          ' ',
        ).expect(200)
      ).body as AnswerBody;
      // Out of the bounds: shown, not refused; an empty comment is none.
      expect(low).toMatchObject({ outOfRange: true, comment: null });
      // Read again, as after a reload: everything is there.
      const reread = await inspectionOf(inspector, started.id);
      expect(reread.answers.map((saved) => saved.pointId).sort()).toEqual(
        [beacon, pressure].sort(),
      );
      expect(reread.blockers).toEqual([{ kind: 'photo', section: 1, point: 2 }]);
      // A second answer to the same point needs the version read.
      const stale = await answer(inspector, started.id, beacon, notCompliant).expect(409);
      expect(reasonOf(stale.body)).toBe('stale_version');
      const second = (
        await answer(inspector, started.id, beacon, notCompliant, 1, 'DÉMO Ruban absent').expect(
          200,
        )
      ).body as AnswerBody;
      expect(second).toMatchObject({ version: 2, comment: 'DÉMO Ruban absent' });
      // The type of the point decides.
      const mismatch = await answer(inspector, started.id, beacon, {
        type: 'NUMBER',
        value: 3,
      }).expect(400);
      expect(reasonOf(mismatch.body)).toBe('answer_mismatch');
      await answer(inspector, started.id, uuidv7(), compliant).expect(404);
      // Someone else than the inspector does not answer, whatever they hold.
      const other = await answer(otherInspector, started.id, pointOf(content, 1, 0), {
        type: 'TEXT',
        value: 'x',
      }).expect(403);
      expect(reasonOf(other.body)).toBe('not_inspector');
      await answer(reader, started.id, beacon, compliant, 2).expect(403);
      // Answers are traced, but the history shows the steps only.
      const history = (await http(reader).get(`/inspections/${started.id}/history`).expect(200))
        .body as { action: string }[];
      expect(history.map((entry) => entry.action)).toEqual([
        'inspection.created',
        'inspection.started',
      ]);
      const traced = await sqlA<{ count: string }>(
        `SELECT count(*) FROM audit_events WHERE resource_id = $1 AND action = 'inspection.answer_saved'`,
        [started.id],
      );
      expect(traced).toEqual([{ count: '3' }]);
    });

    it('a planned inspection is not answered yet', async () => {
      const inspection = await planned();
      const refused = await answer(
        inspector,
        inspection.id,
        pointOf(tenantTemplate.definition, 0, 0),
        compliant,
      ).expect(409);
      expect(reasonOf(refused.body)).toBe('not_answerable');
    });
  });

  // ------------------------------------------------------------ completion

  describe('completion and findings', () => {
    it('is completed only once nothing blocks; the database checks it too', async () => {
      const started = await move(inspector, await planned(), 'start');
      const content = started.checklist?.definition;
      if (!content) throw new Error('frozen');
      const incomplete = await http(inspector)
        .post(`/inspections/${started.id}/transitions`, {
          action: 'complete',
          version: started.version,
        })
        .expect(409);
      expect(incomplete.body.details).toMatchObject({
        reason: 'inspection_incomplete',
        blockers: [
          { kind: 'answer', section: 1, point: 1 },
          { kind: 'answer', section: 1, point: 2 },
        ],
      });
      await answer(inspector, started.id, pointOf(content, 0, 0), compliant).expect(200);
      await answer(inspector, started.id, pointOf(content, 0, 1), {
        type: 'NUMBER',
        value: 4,
      }).expect(200);
      // The pressure asks for a photo.
      expect((await inspectionOf(inspector, started.id)).blockers).toEqual([
        { kind: 'photo', section: 1, point: 2 },
      ]);
      expect(
        await sqlState(() =>
          sqlA(`UPDATE inspections SET status = 'COMPLETED', completed_at = now() WHERE id = $1`, [
            started.id,
          ]),
        ),
      ).not.toBeNull();
      await photo(inspector, started.id, pointOf(content, 0, 1)).expect(201);
      const ready = await inspectionOf(inspector, started.id);
      expect(ready.blockers).toEqual([]);
      expect(ready.availableActions.sort()).toEqual(['complete']);
      const done = await move(inspector, ready, 'complete');
      expect(done).toMatchObject({ status: 'COMPLETED', findings: 0, findingList: [] });
    });

    it('turns each "not compliant" answer into a finding; read-only afterwards', async () => {
      const ready = await readyToComplete();
      const done = await move(inspector, ready, 'complete');
      const content = done.checklist?.definition;
      if (!content) throw new Error('frozen');
      expect(done).toMatchObject({
        status: 'COMPLETED',
        findings: 1,
        canAnswer: false,
        availableActions: [],
        findingList: [
          {
            reference: `${done.number}-1`,
            pointId: pointOf(content, 0, 0),
            section: 1,
            point: 1,
            labels: labels('Balisage en place'),
            comment: 'DÉMO Ruban absent',
          },
        ],
      });
      const late = await answer(inspector, done.id, pointOf(content, 1, 0), {
        type: 'TEXT',
        value: 'x',
      }).expect(409);
      expect(reasonOf(late.body)).toBe('not_answerable');
      const latePhoto = await photo(inspector, done.id, pointOf(content, 0, 0)).expect(409);
      expect(reasonOf(latePhoto.body)).toBe('not_answerable');
      // The database refuses it too, and keeps the findings as they are.
      expect(
        await sqlState(() =>
          sqlA(`UPDATE inspection_answers SET comment = 'x' WHERE inspection_id = $1`, [done.id]),
        ),
      ).not.toBeNull();
      expect(
        await sqlState(() =>
          sqlA(`UPDATE inspection_findings SET comment = 'x' WHERE inspection_id = $1`, [done.id]),
        ),
      ).not.toBeNull();
      expect(
        await sqlState(() => sqlA('DELETE FROM inspections WHERE id = $1', [done.id])),
      ).not.toBeNull();
      // A manager closes it.
      await http(inspector)
        .post(`/inspections/${done.id}/transitions`, { action: 'close', version: done.version })
        .expect(403);
      const closed = await move(planner, done, 'close');
      expect(closed.status).toBe('CLOSED');
      const history = (await http(reader).get(`/inspections/${done.id}/history`).expect(200))
        .body as { action: string; toStatus: string | null }[];
      expect(history.map((entry) => entry.toStatus)).toEqual([
        null,
        'IN_PROGRESS',
        null,
        'COMPLETED',
        'CLOSED',
      ]);
    });

    it('a finding is the source of a corrective action until the inspection is closed', async () => {
      const done = await move(inspector, await readyToComplete(), 'complete');
      const [finding] = done.findingList;
      if (!finding) throw new Error('finding');
      const action = (
        await http(capaManager)
          .post('/capa', {
            source: { type: 'INSPECTION_FINDING', id: finding.id },
            type: 'CORRECTIVE',
            priority: 'HIGH',
            title: 'DÉMO Poser le balisage',
            ownerId: capaManagerAccount.userId,
            dueDate: day(10),
          })
          .expect(201)
      ).body as { siteId: string; source: { type: string; id: string; reference: string } };
      expect(action).toMatchObject({
        siteId: id.S1,
        source: { type: 'INSPECTION_FINDING', id: finding.id, reference: finding.reference },
      });
      const listed = (
        await http(capaManager)
          .get(`/capa?sourceType=INSPECTION_FINDING&sourceId=${finding.id}`)
          .expect(200)
      ).body as { total: number };
      expect(listed.total).toBe(1);
      await move(planner, done, 'close');
      const closed = await http(capaManager)
        .post('/capa', {
          source: { type: 'INSPECTION_FINDING', id: finding.id },
          type: 'CORRECTIVE',
          priority: 'LOW',
          title: 'DÉMO Trop tard',
          ownerId: capaManagerAccount.userId,
          dueDate: day(10),
        })
        .expect(409);
      expect(reasonOf(closed.body)).toBe('source_closed');
    });

    it('source: a finding the caller does not see is the answer of an unknown finding', async () => {
      const done = await move(inspector, await readyToComplete(), 'complete');
      const [finding] = done.findingList;
      if (!finding) throw new Error('finding');
      const body = (findingId: string) => ({
        source: { type: 'INSPECTION_FINDING', id: findingId },
        type: 'CORRECTIVE',
        priority: 'LOW',
        title: 'DÉMO Hors périmètre',
        ownerId: holderS2Account.userId,
        dueDate: day(10),
      });
      const outsider = await tokenOf(
        await accountWith([P.CAPA_READ, P.CAPA_MANAGE, P.INSPECTION_READ], {
          type: 'site',
          id: id.S2,
        }),
      );
      const foreign = await http(outsider).post('/capa', body(finding.id)).expect(404);
      const unknown = await http(outsider).post('/capa', body(uuidv7())).expect(404);
      expect({ ...foreign.body, requestId: undefined }).toEqual({
        ...unknown.body,
        requestId: undefined,
      });
      await http(tokenB).post('/capa', body(finding.id)).expect(404);
    });

    it('a manager cancels a planned or started inspection, with a reason', async () => {
      const inspection = await planned();
      const missing = await http(planner)
        .post(`/inspections/${inspection.id}/transitions`, {
          action: 'cancel',
          version: inspection.version,
        })
        .expect(400);
      expect(reasonOf(missing.body)).toBe('reason_required');
      const cancelled = await move(planner, inspection, 'cancel', 'DÉMO Arrêt de l’unité');
      expect(cancelled).toMatchObject({ status: 'CANCELLED', availableActions: [] });
      const started = await move(inspector, await planned(), 'start');
      expect((await move(planner, started, 'cancel', 'DÉMO Météo')).status).toBe('CANCELLED');
    });
  });

  // ------------------------------------------------------------ photos

  describe('photos', () => {
    it('the inspector adds photos to points; a retry adds nothing; removal is logical', async () => {
      const started = await move(inspector, await planned(), 'start');
      const content = started.checklist?.definition;
      if (!content) throw new Error('frozen');
      const pressure = pointOf(content, 0, 1);
      const clientId = uuidv7();
      const first = (await photo(inspector, started.id, pressure, clientId).expect(201))
        .body as PhotoBody;
      const again = (await photo(inspector, started.id, pressure, clientId).expect(201))
        .body as PhotoBody;
      expect(again.id).toBe(first.id);
      expect(first).toMatchObject({ pointId: pressure, archivedAt: null, canRemove: true });
      await photo(inspector, started.id, uuidv7()).expect(404);
      const refused = await photo(otherInspector, started.id, pressure).expect(403);
      expect(reasonOf(refused.body)).toBe('not_inspector');
      const removed = (
        await http(inspector)
          .post(`/inspections/${started.id}/photos/${first.id}/archive`)
          .expect(200)
      ).body as PhotoBody;
      expect(removed.archivedAt).not.toBeNull();
      const twice = await http(inspector)
        .post(`/inspections/${started.id}/photos/${first.id}/archive`)
        .expect(409);
      expect(reasonOf(twice.body)).toBe('already_removed');
      const list = (await http(reader).get(`/inspections/${started.id}/photos`).expect(200))
        .body as { items: PhotoBody[]; canAdd: boolean };
      expect(list).toMatchObject({ canAdd: false, items: [{ id: first.id }] });
      const link = (
        await http(reader)
          .post(`/inspections/${started.id}/photos/${first.id}/download-link`)
          .expect(200)
      ).body as { url: string };
      expect(link.url).toContain('/files/content/');
      // Never listed among the standalone files.
      const files = (await http(tokenA).get('/files?pageSize=100').expect(200)).body as {
        items: unknown[];
      };
      expect(JSON.stringify(files)).not.toContain(first.file.id);
      expect(await sqlA('SELECT 1 FROM stored_files WHERE id = $1', [first.file.id])).toHaveLength(
        1,
      );
      expect(
        await sqlState(() => sqlA('DELETE FROM inspection_photos WHERE id = $1', [first.id])),
      ).not.toBeNull();
    });
  });

  // ------------------------------------------------------------ lists

  describe('lists', () => {
    it('filters by status, inspector and search; late ones on the site clock', async () => {
      const today = await planned();
      const mine = (
        await http(otherInspector).get('/inspections?mine=true&pageSize=100').expect(200)
      ).body as { items: InspectionBody[] };
      expect(mine.items.every((item) => item.inspector.id === otherInspectorAccount.userId)).toBe(
        true,
      );
      const byNumber = (await http(reader).get(`/inspections?search=${today.number}`).expect(200))
        .body as { items: InspectionBody[] };
      expect(byNumber.items.map((item) => item.id)).toEqual([today.id]);
      const cancelled = (
        await http(reader).get('/inspections?status=CANCELLED&pageSize=100').expect(200)
      ).body as { items: InspectionBody[] };
      expect(cancelled.items.length).toBeGreaterThan(0);
      expect(cancelled.items.every((item) => item.status === 'CANCELLED')).toBe(true);
      // Planned for a day now over (the API refuses to plan it so: written directly).
      await sqlA('UPDATE inspections SET planned_date = $2 WHERE id = $1', [today.id, day(-2)]);
      const late = (await http(reader).get('/inspections?overdue=true&pageSize=100').expect(200))
        .body as { items: InspectionBody[] };
      expect(late.items.map((item) => item.id)).toContain(today.id);
      expect(late.items.every((item) => item.overdue)).toBe(true);
      expect((await inspectionOf(reader, today.id)).overdue).toBe(true);
    });
  });

  // ------------------------------------------------------------ CC-1 / CC-2 / scope

  describe('isolation and permissions', () => {
    let onS1: InspectionBody;
    let onS1Photo: PhotoBody;
    let onS2: InspectionBody;
    let onS2Photo: PhotoBody;
    let pointS1: string;
    let pointS2: string;

    beforeAll(async () => {
      onS1 = await move(inspector, await planned({}, planner), 'start');
      pointS1 = pointOf(onS1.checklist?.definition ?? { sections: [] }, 0, 1);
      onS1Photo = (await photo(inspector, onS1.id, pointS1).expect(201)).body as PhotoBody;
      const plannedS2 = await planned(
        { siteId: id.S2, templateId: templateOfS2.id, inspectorId: holderS2Account.userId },
        holderS2,
      );
      onS2 = await move(holderS2, plannedS2, 'start');
      pointS2 = pointOf(onS2.checklist?.definition ?? { sections: [] }, 0, 1);
      onS2Photo = (await photo(holderS2, onS2.id, pointS2).expect(201)).body as PhotoBody;
    });

    const routes = (
      inspection: InspectionBody,
      point: string,
      piece: PhotoBody,
    ): EndpointCase[] => [
      { method: 'get', url: `${BASE}/${inspection.id}` },
      { method: 'get', url: `${BASE}/${inspection.id}/history` },
      {
        method: 'patch',
        url: `${BASE}/${inspection.id}`,
        body: { version: inspection.version, plannedDate: '2099-01-01' },
      },
      {
        method: 'post',
        url: `${BASE}/${inspection.id}/transitions`,
        body: { action: 'cancel', version: inspection.version, reason: 'x' },
      },
      {
        method: 'put',
        url: `${BASE}/${inspection.id}/answers/${point}`,
        body: { version: null, answer: { type: 'NUMBER', value: 3 } },
      },
      { method: 'get', url: `${BASE}/${inspection.id}/photos` },
      { method: 'post', url: `${BASE}/${inspection.id}/photos/${piece.id}/archive` },
      { method: 'post', url: `${BASE}/${inspection.id}/photos/${piece.id}/download-link` },
    ];

    it('CC-2: inspection routes need inspection:read, inspection:manage or inspection:perform', async () => {
      const create = {
        method: 'post' as const,
        url: BASE,
        body: {
          siteId: id.S1,
          templateId: tenantTemplate.id,
          inspectorId: inspectorAccount.userId,
          plannedDate: '2099-01-01',
        },
      };
      // The upload is refused before its content is read.
      const upload = {
        method: 'post' as const,
        url: `${BASE}/${onS1.id}/photos`,
        body: { pointId: pointS1 },
      };
      const all: EndpointCase[] = [
        { method: 'get', url: BASE },
        { method: 'get', url: `${BASE}/planning-sites` },
        { method: 'get', url: `${BASE}/planning-options?siteId=${id.S1}` },
        create,
        upload,
        ...routes(onS1, pointS1, onS1Photo),
      ];
      for (const route of all) await expectPermissionRequired(app, route, nobody);
      // Reading allows neither planning nor answering.
      const writes: EndpointCase[] = [
        { method: 'get', url: `${BASE}/planning-sites` },
        { method: 'get', url: `${BASE}/planning-options?siteId=${id.S1}` },
        create,
        upload,
        ...routes(onS1, pointS1, onS1Photo).filter(
          (route) =>
            route.method === 'patch' || route.method === 'put' || route.url.endsWith('/archive'),
        ),
      ];
      for (const route of writes) await expectPermissionRequired(app, route, reader);
    });

    it('CC-1: a user of another tenant gets the answer of an unknown inspection', async () => {
      for (const route of routes(onS1, pointS1, onS1Photo)) {
        await expectInvisibleAcrossTenants(
          app,
          route,
          route.url.replace(onS1.id, uuidv7()),
          tokenB,
        );
      }
      await expectListExcludes(app, BASE, tokenB, [onS1.id, onS2.id]);
      await http(tokenB).get(`/inspections/planning-options?siteId=${id.S1}`).expect(404);
      await http(tokenB)
        .post('/inspections', {
          siteId: id.S1,
          templateId: tenantTemplate.id,
          inspectorId: inspectorAccount.userId,
          plannedDate: day(1),
        })
        .expect(404);
      // An upload is checked against the inspection once its content is read.
      const foreign = await photo(tokenB, onS1.id, pointS1).expect(404);
      const unknown = await photo(tokenB, uuidv7(), pointS1).expect(404);
      expect({ ...foreign.body, requestId: undefined }).toEqual({
        ...unknown.body,
        requestId: undefined,
      });
      // A photo of another inspection is unknown under this one.
      await http(reader)
        .post(`/inspections/${onS1.id}/photos/${onS2Photo.id}/download-link`)
        .expect(404);
    });

    it('scope: a holder of S2 neither sees nor changes an inspection of S1', async () => {
      for (const route of routes(onS1, pointS1, onS1Photo)) {
        await expectInvisibleOutsideScope(
          app,
          route,
          route.url.replace(onS1.id, uuidv7()),
          holderS2,
        );
      }
      await photo(holderS2, onS1.id, pointS1).expect(404);
      await expectListLimitedToScope(app, `${BASE}?pageSize=100&search=${onS2.number}`, holderS2, {
        visibleIds: [onS2.id],
        hiddenIds: [onS1.id],
      });
      await expectListExcludes(app, `${BASE}?pageSize=100`, reader, [onS2.id]);
    });

    describe('content fingerprint of a photo (lot P5-05)', () => {
      const sha256 = (content: Buffer) => createHash('sha256').update(content).digest('hex');
      const pdf = (marker: string) =>
        Buffer.concat([SAMPLE_FILES.pdf(), Buffer.from(`%${marker}\n`)]);
      const signed = (marker: string) => {
        const content = pdf(marker);
        return { content, sha: sha256(content) };
      };
      const storedFiles = async () =>
        Number((await sqlA<{ n: string }>('SELECT count(*) AS n FROM stored_files'))[0]?.n);
      const photoAudit = (inspectionId: string) =>
        sqlA<{ action: string }>(
          `SELECT action FROM audit_events
            WHERE resource_id = $1 AND action = 'inspection.photo_added'`,
          [inspectionId],
        );

      it('a matching fingerprint is accepted; a different one stores nothing and records nothing', async () => {
        const before = (await photoAudit(onS1.id)).length;
        await photo(inspector, onS1.id, pointS1, undefined, signed('insp-ok')).expect(201);
        const files = await storedFiles();
        const refused = await photo(inspector, onS1.id, pointS1, uuidv7(), {
          content: pdf('insp-received'),
          sha: sha256(pdf('insp-taken')),
        }).expect(422);
        expect(reasonOf(refused.body)).toBe('content_hash_mismatch');
        expect(await storedFiles()).toBe(files);
        expect(await photoAudit(onS1.id)).toHaveLength(before + 1);
      });

      it('CC-2: without inspection:perform, refused even with a correct fingerprint', async () => {
        const before = (await photoAudit(onS1.id)).length;
        await photo(nobody, onS1.id, pointS1, undefined, signed('insp-cc2')).expect(403);
        await photo(reader, onS1.id, pointS1, undefined, signed('insp-cc2')).expect(403);
        expect(await photoAudit(onS1.id)).toHaveLength(before);
      });

      it('CC-1 and scope: another tenant, or a holder of S2, gets the answer of an unknown inspection', async () => {
        const before = (await photoAudit(onS1.id)).length;
        const foreign = await photo(tokenB, onS1.id, pointS1, undefined, signed('insp-cc1')).expect(
          404,
        );
        const unknown = await photo(
          tokenB,
          uuidv7(),
          pointS1,
          undefined,
          signed('insp-cc1'),
        ).expect(404);
        expect({ ...foreign.body, requestId: undefined }).toEqual({
          ...unknown.body,
          requestId: undefined,
        });
        await photo(holderS2, onS1.id, pointS1, undefined, signed('insp-scope')).expect(404);
        expect(await photoAudit(onS1.id)).toHaveLength(before);
      });
    });
  });
});
