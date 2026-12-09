import { PERMISSIONS, type PermissionKey, todayIn } from '@qhse/shared';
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
  expectPermissionRequired,
} from './support/endpoint-contract.js';
import { asTenant, sqlState } from './support/tenants.js';

const ZONE = 'Africa/Brazzaville';
const SITE = { countryCode: 'CG', timeZone: ZONE, currencyCode: 'XAF' };
const P = PERMISSIONS;
const FW = '/api/v1/compliance-frameworks';
const REG = '/api/v1/compliance/sites';

interface Requirement {
  id: string;
  clause: string;
  text: string;
}

interface VersionBody {
  id: string;
  number: number;
  label: string;
  status: string;
  version: number;
  definition: { requirements: Requirement[] };
  gaps: { kind: string; requirement?: number }[];
  availableActions: string[];
  canEdit: boolean;
}

interface FrameworkBody {
  id: string;
  code: string;
  kind: string;
  title: string;
  status: string;
  version: number;
  published: { id: string; number: number; requirements: number } | null;
  draft: { id: string; number: number } | null;
  versions: { id: string; number: number; status: string }[];
  availableActions: string[];
}

interface AssessmentBody {
  id: string;
  requirementId: string;
  clause: string;
  status: string;
  assessedOn: string;
  versionNumber: number;
  auditFinding: { id: string; reference: string } | null;
  capaAction: { id: string; number: string } | null;
  createdBy: { id: string; email: string };
}

interface RegisterBody {
  site: { id: string };
  canAssess: boolean;
  available: { id: string; code: string }[];
  frameworks: {
    framework: { id: string; code: string; archived: boolean };
    version: { id: string; number: number } | null;
    requirements: (Requirement & { current: AssessmentBody | null; earlierVersion: boolean })[];
    summary: Record<string, number>;
  }[];
}

const requirement = (clause: string, text = `DÉMO Exigence ${clause}`): Requirement => ({
  id: uuidv7(),
  clause,
  text,
});

/**
 * Compliance frameworks and the compliance register (lot P3-10, D-16 option A): versioned
 * frameworks of the tenant, applied to sites, append-only assessments on a frozen version,
 * links to audit findings and corrective actions of the same site.
 * Tenant A: C1 ── S1, S2; tenant B: CB ── SB.
 */
describe('Compliance register (lot P3-10)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let clock: FakeClock;
  let adminA: Account;
  let tokenA: string;
  let tokenB: string;
  const id = {} as Record<'C1' | 'S1' | 'S2' | 'CB' | 'SB', string>;
  /** Manages frameworks on the whole tenant. */
  let curator: string;
  /** Holds compliance-framework:manage on S1 only: not enough. */
  let siteCurator: string;
  /** Assesses on S1. */
  let assessorAccount: Account;
  let assessor: string;
  /** Reads the register of S1. */
  let reader: string;
  /** Assesses on S2. */
  let holderS2: string;
  let nobody: string;
  let counter = 0;

  const server = () => request(app.getHttpServer());
  const http = (token: string) => {
    const auth = { Authorization: `Bearer ${token}` };
    return {
      get: (url: string) => server().get(`/api/v1${url}`).set(auth),
      post: (url: string, body: object = {}) => server().post(`/api/v1${url}`).set(auth).send(body),
      patch: (url: string, body: object) => server().patch(`/api/v1${url}`).set(auth).send(body),
    };
  };
  const reasonOf = (body: unknown) => (body as { details?: { reason?: string } }).details?.reason;

  async function tokenOf(account: Account): Promise<string> {
    app.get(RateLimiter).reset();
    return (await openSession(app, account)).accessToken;
  }
  async function accountWith(
    permissions?: readonly PermissionKey[],
    scope?: { type: 'company' | 'site'; id: string },
  ): Promise<Account> {
    counter += 1;
    return addUser(owner, adminA, `compliance-user${String(counter)}`, { permissions, scope });
  }
  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, adminA.tenantId, async () => (await owner.query<T>(sql, values)).rows);

  const day = (days: number) => {
    const today = new Date(`${todayIn(ZONE, clock.now())}T00:00:00Z`);
    return new Date(today.getTime() + days * 86_400_000).toISOString().slice(0, 10);
  };

  async function framework(code: string): Promise<FrameworkBody> {
    return (
      await http(curator)
        .post('/compliance-frameworks', {
          code,
          kind: 'INTERNAL',
          title: `DÉMO Référentiel ${code}`,
        })
        .expect(201)
    ).body as FrameworkBody;
  }
  const versionOf = async (frameworkId: string, versionId: string) =>
    (
      await http(curator)
        .get(`/compliance-frameworks/${frameworkId}/versions/${versionId}`)
        .expect(200)
    ).body as VersionBody;
  async function saveDraft(
    frameworkId: string,
    versionId: string,
    requirements: Requirement[],
    label = '2026',
  ): Promise<VersionBody> {
    const read = await versionOf(frameworkId, versionId);
    return (
      await http(curator)
        .patch(`/compliance-frameworks/${frameworkId}/versions/${versionId}`, {
          version: read.version,
          label,
          definition: { requirements },
        })
        .expect(200)
    ).body as VersionBody;
  }
  async function publish(frameworkId: string, versionId: string): Promise<VersionBody> {
    const read = await versionOf(frameworkId, versionId);
    return (
      await http(curator)
        .post(`/compliance-frameworks/${frameworkId}/versions/${versionId}/transitions`, {
          action: 'publish',
          version: read.version,
        })
        .expect(200)
    ).body as VersionBody;
  }
  /** A published framework with the given requirements. */
  async function published(code: string, requirements: Requirement[]) {
    const created = await framework(code);
    const draft = created.draft;
    if (!draft) throw new Error('draft');
    await saveDraft(created.id, draft.id, requirements);
    const version = await publish(created.id, draft.id);
    return { framework: created, version, requirements };
  }
  const registerOf = async (token: string, siteId: string) =>
    (await http(token).get(`/compliance/sites/${siteId}`).expect(200)).body as RegisterBody;
  const apply = (token: string, siteId: string, frameworkId: string) =>
    http(token).post(`/compliance/sites/${siteId}/frameworks`, { frameworkId });
  const assess = (token: string, siteId: string, body: Record<string, unknown>) =>
    http(token).post(`/compliance/sites/${siteId}/assessments`, {
      status: 'COMPLIANT',
      assessedOn: day(0),
      evidence: 'DÉMO Registre consulté',
      ...body,
    });

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'compliance-alpha', { administrator: true });
    const adminB = await seedAccount(owner, 'compliance-bravo', { administrator: true });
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
    curator = await tokenOf(await accountWith([P.COMPLIANCE_FRAMEWORK_MANAGE]));
    siteCurator = await tokenOf(await accountWith([P.COMPLIANCE_FRAMEWORK_MANAGE], s1));
    assessorAccount = await accountWith([P.COMPLIANCE_READ, P.COMPLIANCE_ASSESS], s1);
    assessor = await tokenOf(assessorAccount);
    reader = await tokenOf(await accountWith([P.COMPLIANCE_READ], s1));
    holderS2 = await tokenOf(await accountWith([P.COMPLIANCE_READ, P.COMPLIANCE_ASSESS], s2));
    nobody = await tokenOf(await accountWith([]));
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  // ------------------------------------------------------------ frameworks

  describe('frameworks', () => {
    it('a framework is created with an empty draft, its code normalised and unique', async () => {
      const created = await framework('demo-hse');
      expect(created).toMatchObject({
        code: 'DEMO-HSE',
        kind: 'INTERNAL',
        status: 'ACTIVE',
        published: null,
        draft: { number: 1 },
        availableActions: ['archive'],
      });
      const draft = await versionOf(created.id, created.draft?.id as string);
      expect(draft).toMatchObject({ status: 'DRAFT', canEdit: true, availableActions: [] });
      expect(draft.gaps).toEqual([{ kind: 'label' }, { kind: 'no_requirements' }]);
      const again = await http(curator)
        .post('/compliance-frameworks', { code: 'DEMO-HSE', kind: 'STANDARD', title: 'DÉMO x' })
        .expect(409);
      expect(reasonOf(again.body)).toBe('code_taken');
      // The code never changes: the update schema does not take it.
      await http(curator)
        .patch(`/compliance-frameworks/${created.id}`, { version: created.version, code: 'X' })
        .expect(400);
      const renamed = (
        await http(curator)
          .patch(`/compliance-frameworks/${created.id}`, {
            version: created.version,
            title: 'DÉMO Exigences HSE internes',
            kind: 'REGULATORY',
          })
          .expect(200)
      ).body as FrameworkBody;
      expect(renamed).toMatchObject({ code: 'DEMO-HSE', kind: 'REGULATORY' });
      await http(curator)
        .patch(`/compliance-frameworks/${created.id}`, { version: created.version, title: 'y' })
        .expect(409);
    });

    it('a draft is published once complete; the next publication retires the previous one', async () => {
      const created = await framework('DEMO-PUB');
      const draftId = created.draft?.id as string;
      const r1 = requirement('4.1');
      const incomplete = await saveDraft(created.id, draftId, [
        r1,
        { ...requirement(''), text: '' },
      ]);
      expect(incomplete.gaps).toEqual([
        { kind: 'clause', requirement: 2 },
        { kind: 'text', requirement: 2 },
      ]);
      const refused = await http(curator)
        .post(`/compliance-frameworks/${created.id}/versions/${draftId}/transitions`, {
          action: 'publish',
          version: incomplete.version,
        })
        .expect(409);
      expect(reasonOf(refused.body)).toBe('framework_incomplete');
      await saveDraft(created.id, draftId, [r1]);
      const v1 = await publish(created.id, draftId);
      expect(v1).toMatchObject({ status: 'PUBLISHED', canEdit: false, gaps: [] });
      // A published version never changes.
      const frozen = await http(curator)
        .patch(`/compliance-frameworks/${created.id}/versions/${draftId}`, {
          version: v1.version,
          label: 'x',
          definition: { requirements: [] },
        })
        .expect(409);
      expect(reasonOf(frozen.body)).toBe('not_draft');

      const v2draft = (
        await http(curator).post(`/compliance-frameworks/${created.id}/versions`, {}).expect(201)
      ).body as VersionBody;
      expect(v2draft).toMatchObject({ number: 2, status: 'DRAFT' });
      // Copied from the published version: requirement identifiers are kept.
      expect(v2draft.definition.requirements.map((r) => r.id)).toEqual([r1.id]);
      const second = await http(curator)
        .post(`/compliance-frameworks/${created.id}/versions`, {})
        .expect(409);
      expect(reasonOf(second.body)).toBe('draft_exists');
      await saveDraft(created.id, v2draft.id, [r1, requirement('4.2')], '2027');
      await publish(created.id, v2draft.id);
      const view = (await http(curator).get(`/compliance-frameworks/${created.id}`).expect(200))
        .body as FrameworkBody;
      expect(view.versions.map((v) => [v.number, v.status])).toEqual([
        [2, 'PUBLISHED'],
        [1, 'RETIRED'],
      ]);
      expect(view.published).toMatchObject({ number: 2, requirements: 2 });

      const history = (
        await http(curator).get(`/compliance-frameworks/${created.id}/history`).expect(200)
      ).body as { action: string; versionNumber: number | null }[];
      expect(history.map((entry) => entry.action)).toEqual([
        'compliance.framework_created',
        'compliance.draft_updated',
        'compliance.draft_updated',
        'compliance.version_published',
        'compliance.draft_created',
        'compliance.draft_updated',
        'compliance.version_retired',
        'compliance.version_published',
      ]);
    });

    it('a framework is archived with a reason and restored; archived, it is read-only', async () => {
      const { framework: created } = await published('DEMO-ARCH', [requirement('1')]);
      const read = (await http(curator).get(`/compliance-frameworks/${created.id}`))
        .body as FrameworkBody;
      const noReason = await http(curator)
        .post(`/compliance-frameworks/${created.id}/transitions`, {
          action: 'archive',
          version: read.version,
        })
        .expect(400);
      expect(reasonOf(noReason.body)).toBe('reason_required');
      const archived = (
        await http(curator)
          .post(`/compliance-frameworks/${created.id}/transitions`, {
            action: 'archive',
            version: read.version,
            reason: 'DÉMO Remplacé',
          })
          .expect(200)
      ).body as FrameworkBody;
      expect(archived).toMatchObject({ status: 'ARCHIVED', availableActions: ['restore'] });
      const listed = (await http(curator).get('/compliance-frameworks?status=ARCHIVED').expect(200))
        .body as { items: { id: string }[] };
      expect(listed.items.map((item) => item.id)).toContain(created.id);
      const locked = await http(curator)
        .patch(`/compliance-frameworks/${created.id}`, { version: archived.version, title: 'z' })
        .expect(409);
      expect(reasonOf(locked.body)).toBe('not_editable');
      await http(curator).post(`/compliance-frameworks/${created.id}/versions`, {}).expect(409);
      // An archived framework is not applied to a site.
      const refused = await apply(assessor, id.S1, created.id).expect(409);
      expect(reasonOf(refused.body)).toBe('framework_unavailable');
      await http(curator)
        .post(`/compliance-frameworks/${created.id}/transitions`, {
          action: 'restore',
          version: archived.version,
        })
        .expect(200);
    });

    it('a retried creation gives the same framework back to its author', async () => {
      const clientId = uuidv7();
      const body = { id: clientId, code: 'DEMO-RETRY', kind: 'STANDARD', title: 'DÉMO Norme' };
      await http(curator).post('/compliance-frameworks', body).expect(201);
      const again = (await http(curator).post('/compliance-frameworks', body).expect(201))
        .body as FrameworkBody;
      expect(again.id).toBe(clientId);
      const other = await http(tokenA).post('/compliance-frameworks', body).expect(409);
      expect(reasonOf(other.body)).toBe('id_taken');
    });

    it('the database keeps codes, published versions and frameworks unchanged', async () => {
      const { framework: created, version } = await published('DEMO-DB', [requirement('1')]);
      expect(
        await sqlState(() =>
          sqlA('UPDATE compliance_frameworks SET code = $2 WHERE id = $1', [created.id, 'OTHER']),
        ),
      ).toBe('42501');
      expect(
        await sqlState(() =>
          sqlA('UPDATE compliance_framework_versions SET label = $2 WHERE id = $1', [
            version.id,
            'x',
          ]),
        ),
      ).toBe('42501');
      expect(
        await sqlState(() => sqlA('DELETE FROM compliance_frameworks WHERE id = $1', [created.id])),
      ).toBe('42501');
      // An empty draft is never published.
      const empty = await framework('DEMO-EMPTY');
      expect(
        await sqlState(() =>
          sqlA(
            `UPDATE compliance_framework_versions
                SET status = 'PUBLISHED', published_at = now(), published_by = $2 WHERE id = $1`,
            [empty.draft?.id, adminA.userId],
          ),
        ),
      ).toBe('23514');
    });
  });

  // ------------------------------------------------------------ register

  describe('register', () => {
    it('a framework is applied to a site; each requirement starts not assessed', async () => {
      const { framework: created, requirements } = await published('DEMO-REG', [
        requirement('5.1'),
        requirement('5.2'),
      ]);
      const before = await registerOf(assessor, id.S1);
      expect(before.canAssess).toBe(true);
      expect(before.available.map((item) => item.code)).toContain('DEMO-REG');
      const after = (await apply(assessor, id.S1, created.id).expect(200)).body as RegisterBody;
      const entry = after.frameworks.find((item) => item.framework.id === created.id);
      expect(entry?.requirements.map((r) => [r.clause, r.current])).toEqual([
        ['5.1', null],
        ['5.2', null],
      ]);
      expect(entry?.summary).toMatchObject({ NOT_ASSESSED: 2, COMPLIANT: 0 });
      expect(after.available.map((item) => item.code)).not.toContain('DEMO-REG');
      const again = await apply(assessor, id.S1, created.id).expect(409);
      expect(reasonOf(again.body)).toBe('already_applied');
      expect(requirements).toHaveLength(2);
      // A reader sees it, assesses nothing, applies nothing.
      const read = await registerOf(reader, id.S1);
      expect(read).toMatchObject({ canAssess: false, available: [] });
      await apply(reader, id.S1, created.id).expect(403);
    });

    it('assessments are append-only; the latest is current, on a day of the site', async () => {
      const { framework: created, requirements } = await published('DEMO-ASSESS', [
        requirement('6.1'),
        requirement('6.2'),
      ]);
      const [r1, r2] = requirements as [Requirement, Requirement];
      await apply(assessor, id.S1, created.id).expect(200);
      const future = await assess(assessor, id.S1, {
        frameworkId: created.id,
        requirementId: r1.id,
        assessedOn: day(1),
      }).expect(400);
      expect(reasonOf(future.body)).toBe('date_in_future');
      const unknown = await assess(assessor, id.S1, {
        frameworkId: created.id,
        requirementId: uuidv7(),
      }).expect(409);
      expect(reasonOf(unknown.body)).toBe('unknown_requirement');
      await assess(assessor, id.S1, {
        frameworkId: created.id,
        requirementId: r1.id,
        evidence: ' ',
      }).expect(400);

      const first = (
        await assess(assessor, id.S1, {
          frameworkId: created.id,
          requirementId: r1.id,
          status: 'PARTIAL',
          assessedOn: day(-3),
        }).expect(201)
      ).body as AssessmentBody;
      expect(first).toMatchObject({ clause: '6.1', status: 'PARTIAL', versionNumber: 1 });
      await assess(assessor, id.S1, {
        frameworkId: created.id,
        requirementId: r1.id,
        status: 'COMPLIANT',
      }).expect(201);
      await assess(assessor, id.S1, {
        frameworkId: created.id,
        requirementId: r2.id,
        status: 'NOT_APPLICABLE',
        evidence: 'DÉMO Aucun stockage sur le site',
      }).expect(201);

      const register = await registerOf(reader, id.S1);
      const entry = register.frameworks.find((item) => item.framework.id === created.id);
      expect(entry?.requirements.map((r) => r.current?.status)).toEqual([
        'COMPLIANT',
        'NOT_APPLICABLE',
      ]);
      expect(entry?.summary).toMatchObject({ COMPLIANT: 1, NOT_APPLICABLE: 1, NOT_ASSESSED: 0 });
      const history = (
        await http(reader)
          .get(
            `/compliance/sites/${id.S1}/assessments?frameworkId=${created.id}&requirementId=${r1.id}`,
          )
          .expect(200)
      ).body as AssessmentBody[];
      expect(history.map((item) => item.status)).toEqual(['COMPLIANT', 'PARTIAL']);
      expect(history[1]?.assessedOn).toBe(day(-3));

      const [event] = await sqlA<{ action: string; metadata: Record<string, unknown> }>(
        `SELECT action, metadata FROM audit_events
          WHERE resource_type = 'compliance_register' AND metadata ->> 'assessmentId' = $1`,
        [first.id],
      );
      expect(event).toMatchObject({
        action: 'compliance.assessed',
        metadata: { clause: '6.1', status: 'PARTIAL', versionNumber: 1 },
      });
      // Never changed nor deleted.
      expect(
        await sqlState(() =>
          sqlA(`UPDATE compliance_assessments SET status = 'COMPLIANT' WHERE id = $1`, [first.id]),
        ),
      ).toBe('42501');
      expect(
        await sqlState(() => sqlA('DELETE FROM compliance_assessments WHERE id = $1', [first.id])),
      ).toBe('42501');
    });

    it('a new version leaves past assessments as they were (exit criterion)', async () => {
      const { framework: created, requirements } = await published('DEMO-VERS', [
        requirement('7.1', 'DÉMO Texte initial'),
      ]);
      const [r1] = requirements as [Requirement];
      await apply(assessor, id.S1, created.id).expect(200);
      const before = (
        await assess(assessor, id.S1, { frameworkId: created.id, requirementId: r1.id }).expect(201)
      ).body as AssessmentBody;

      const draft = (
        await http(curator).post(`/compliance-frameworks/${created.id}/versions`, {}).expect(201)
      ).body as VersionBody;
      const r2 = requirement('7.2');
      await saveDraft(
        created.id,
        draft.id,
        [{ ...r1, clause: '7.1-bis', text: 'DÉMO Texte révisé' }, r2],
        '2027',
      );
      await publish(created.id, draft.id);

      const register = await registerOf(assessor, id.S1);
      const entry = register.frameworks.find((item) => item.framework.id === created.id);
      expect(entry?.version?.number).toBe(2);
      expect(
        entry?.requirements.map((r) => [r.clause, r.current?.status ?? null, r.earlierVersion]),
      ).toEqual([
        ['7.1-bis', 'COMPLIANT', true],
        ['7.2', null, false],
      ]);
      // The past assessment keeps its version and its clause as written then.
      expect(entry?.requirements[0]?.current).toMatchObject({
        id: before.id,
        clause: '7.1',
        versionNumber: 1,
      });
      const [stored] = await sqlA<{ clause: string; version_id: string }>(
        'SELECT clause, version_id FROM compliance_assessments WHERE id = $1',
        [before.id],
      );
      expect(stored?.clause).toBe('7.1');
      // The next assessment is made on version 2, with its clause.
      const after = (
        await assess(assessor, id.S1, { frameworkId: created.id, requirementId: r1.id }).expect(201)
      ).body as AssessmentBody;
      expect(after).toMatchObject({ clause: '7.1-bis', versionNumber: 2 });
      // The database refuses an assessment on the retired version.
      const insert = () =>
        sqlA(
          `INSERT INTO compliance_assessments
             (id, tenant_id, site_id, framework_id, version_id, requirement_id, clause, status,
              assessed_on, evidence, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, '7.1', 'COMPLIANT', current_date, 'x', $7)`,
          [uuidv7(), adminA.tenantId, id.S1, created.id, stored?.version_id, r1.id, adminA.userId],
        );
      expect(await sqlState(insert)).toBe('23514');
    });

    it('a framework is withdrawn with a reason; its assessments stay, it is assessed no more', async () => {
      const { framework: created, requirements } = await published('DEMO-WD', [requirement('8.1')]);
      const [r1] = requirements as [Requirement];
      await apply(assessor, id.S1, created.id).expect(200);
      const kept = (
        await assess(assessor, id.S1, { frameworkId: created.id, requirementId: r1.id }).expect(201)
      ).body as AssessmentBody;
      await http(assessor)
        .post(`/compliance/sites/${id.S1}/frameworks/${created.id}/withdraw`, { reason: ' ' })
        .expect(400);
      const after = (
        await http(assessor)
          .post(`/compliance/sites/${id.S1}/frameworks/${created.id}/withdraw`, {
            reason: 'DÉMO Activité arrêtée',
          })
          .expect(200)
      ).body as RegisterBody;
      expect(after.frameworks.map((item) => item.framework.id)).not.toContain(created.id);
      const twice = await http(assessor)
        .post(`/compliance/sites/${id.S1}/frameworks/${created.id}/withdraw`, { reason: 'x' })
        .expect(409);
      expect(reasonOf(twice.body)).toBe('not_applied');
      const refused = await assess(assessor, id.S1, {
        frameworkId: created.id,
        requirementId: r1.id,
      }).expect(409);
      expect(reasonOf(refused.body)).toBe('not_applied');
      const [row] = await sqlA<{ n: string }>(
        'SELECT count(*) AS n FROM compliance_assessments WHERE id = $1',
        [kept.id],
      );
      expect(row?.n).toBe('1');
      // Applied again, the register finds the assessment made before.
      const again = (await apply(assessor, id.S1, created.id).expect(200)).body as RegisterBody;
      const entry = again.frameworks.find((item) => item.framework.id === created.id);
      expect(entry?.requirements[0]?.current?.id).toBe(kept.id);
    });

    it('links a finding of an audit and an action of the same site; another site is refused', async () => {
      const { framework: created, requirements } = await published('DEMO-LINK', [
        requirement('9.1'),
      ]);
      const [r1] = requirements as [Requirement];
      await apply(assessor, id.S1, created.id).expect(200);
      const capaOn = async (siteId: string) =>
        (
          await http(tokenA)
            .post('/capa', {
              type: 'CORRECTIVE',
              priority: 'MEDIUM',
              title: 'DÉMO Compléter le registre',
              siteId,
              ownerId: adminA.userId,
              dueDate: day(10),
            })
            .expect(201)
        ).body as { id: string; number: string };
      const onS1 = await capaOn(id.S1);
      const onS2 = await capaOn(id.S2);
      const linkReader = await tokenOf(
        await accountWith([P.COMPLIANCE_READ, P.COMPLIANCE_ASSESS, P.CAPA_READ, P.AUDIT_READ], {
          type: 'site',
          id: id.S1,
        }),
      );
      const linked = (
        await assess(linkReader, id.S1, {
          frameworkId: created.id,
          requirementId: r1.id,
          status: 'NON_COMPLIANT',
          capaActionId: onS1.id,
        }).expect(201)
      ).body as AssessmentBody;
      expect(linked.capaAction).toEqual({ id: onS1.id, number: onS1.number });
      const elsewhere = await assess(tokenA, id.S1, {
        frameworkId: created.id,
        requirementId: r1.id,
        capaActionId: onS2.id,
      }).expect(400);
      expect(reasonOf(elsewhere.body)).toBe('invalid_reference');
      // An action the caller does not see, or that does not exist, is an invalid reference.
      for (const capaActionId of [onS1.id, uuidv7()]) {
        const hidden = await assess(assessor, id.S1, {
          frameworkId: created.id,
          requirementId: r1.id,
          capaActionId,
        }).expect(400);
        expect(reasonOf(hidden.body)).toBe('invalid_reference');
      }
      const finding = await assess(linkReader, id.S1, {
        frameworkId: created.id,
        requirementId: r1.id,
        auditFindingId: uuidv7(),
      }).expect(400);
      expect(reasonOf(finding.body)).toBe('invalid_reference');
    });

    it('a retried assessment is recorded once', async () => {
      const { framework: created, requirements } = await published('DEMO-ONCE', [
        requirement('10.1'),
      ]);
      const [r1] = requirements as [Requirement];
      await apply(assessor, id.S1, created.id).expect(200);
      const clientId = uuidv7();
      const body = { id: clientId, frameworkId: created.id, requirementId: r1.id };
      await assess(assessor, id.S1, body).expect(201);
      const again = (await assess(assessor, id.S1, body).expect(201)).body as AssessmentBody;
      expect(again.id).toBe(clientId);
      const [row] = await sqlA<{ n: string }>(
        'SELECT count(*) AS n FROM compliance_assessments WHERE requirement_id = $1',
        [r1.id],
      );
      expect(row?.n).toBe('1');
    });
  });

  // ------------------------------------------------------------ isolation

  describe('isolation and permissions', () => {
    let fw: FrameworkBody;
    let versionId: string;
    let req: Requirement;

    beforeAll(async () => {
      const made = await published('DEMO-ISO', [requirement('11.1')]);
      fw = (await http(curator).get(`/compliance-frameworks/${made.framework.id}`))
        .body as FrameworkBody;
      versionId = made.version.id;
      req = made.requirements[0] as Requirement;
      await apply(assessor, id.S1, fw.id).expect(200);
      await apply(holderS2, id.S2, fw.id).expect(200);
    });

    const frameworkRoutes = (): EndpointCase[] => [
      { method: 'get', url: `${FW}/${fw.id}` },
      { method: 'patch', url: `${FW}/${fw.id}`, body: { version: fw.version, title: 'x' } },
      {
        method: 'post',
        url: `${FW}/${fw.id}/transitions`,
        body: { action: 'archive', version: fw.version, reason: 'x' },
      },
      { method: 'get', url: `${FW}/${fw.id}/history` },
      { method: 'post', url: `${FW}/${fw.id}/versions`, body: {} },
      { method: 'get', url: `${FW}/${fw.id}/versions/${versionId}` },
      {
        method: 'patch',
        url: `${FW}/${fw.id}/versions/${versionId}`,
        body: { version: 1, label: 'x', definition: { requirements: [] } },
      },
      {
        method: 'post',
        url: `${FW}/${fw.id}/versions/${versionId}/transitions`,
        body: { action: 'publish', version: 1 },
      },
    ];
    const siteRoutes = (siteId: string): EndpointCase[] => [
      { method: 'get', url: `${REG}/${siteId}` },
      { method: 'post', url: `${REG}/${siteId}/frameworks`, body: { frameworkId: fw.id } },
      {
        method: 'post',
        url: `${REG}/${siteId}/frameworks/${fw.id}/withdraw`,
        body: { reason: 'x' },
      },
      {
        method: 'post',
        url: `${REG}/${siteId}/assessments`,
        body: {
          frameworkId: fw.id,
          requirementId: req.id,
          status: 'COMPLIANT',
          assessedOn: day(0),
          evidence: 'x',
        },
      },
      {
        method: 'get',
        url: `${REG}/${siteId}/assessments?frameworkId=${fw.id}&requirementId=${req.id}`,
      },
    ];

    it('CC-2: compliance routes need compliance:read, compliance:assess or compliance-framework:manage', async () => {
      const all: EndpointCase[] = [
        { method: 'get', url: FW },
        { method: 'post', url: FW, body: { code: 'X', kind: 'INTERNAL', title: 'x' } },
        ...frameworkRoutes(),
        { method: 'get', url: REG },
        ...siteRoutes(id.S1),
      ];
      for (const route of all) await expectPermissionRequired(app, route, nobody);
      // Reading the register allows neither recording nor managing frameworks.
      for (const route of [
        { method: 'get' as const, url: FW },
        ...frameworkRoutes(),
        ...siteRoutes(id.S1).filter((route) => route.method === 'post'),
      ]) {
        await expectPermissionRequired(app, route, reader);
      }
    });

    it('frameworks need compliance-framework:manage on the whole tenant', async () => {
      for (const route of [{ method: 'get' as const, url: FW }, ...frameworkRoutes()]) {
        await expectPermissionRequired(app, route, siteCurator);
      }
    });

    it('CC-1: a user of another tenant gets the answer of an unknown framework or site', async () => {
      for (const route of frameworkRoutes()) {
        await expectInvisibleAcrossTenants(app, route, route.url.replace(fw.id, uuidv7()), tokenB);
      }
      for (const route of siteRoutes(id.S1)) {
        await expectInvisibleAcrossTenants(app, route, route.url.replace(id.S1, uuidv7()), tokenB);
      }
      await expectListExcludes(app, FW, tokenB, [fw.id]);
      const sites = (await http(tokenB).get('/compliance/sites').expect(200)).body as {
        id: string;
      }[];
      expect(sites.map((site) => site.id)).toEqual([id.SB]);
      // A framework of tenant A is unknown when applied in tenant B.
      await apply(tokenB, id.SB, fw.id).expect(404);
    });

    it('scope: a holder of S2 neither sees nor changes the register of S1', async () => {
      for (const route of siteRoutes(id.S1)) {
        await expectInvisibleOutsideScope(app, route, route.url.replace(id.S1, uuidv7()), holderS2);
      }
      const sites = (await http(holderS2).get('/compliance/sites').expect(200)).body as {
        id: string;
      }[];
      expect(sites.map((site) => site.id)).toEqual([id.S2]);
      const read = (await http(reader).get('/compliance/sites').expect(200)).body as {
        id: string;
      }[];
      expect(read.map((site) => site.id)).toEqual([id.S1]);
      // An assessment of S1 never shows on S2.
      await assess(assessor, id.S1, { frameworkId: fw.id, requirementId: req.id }).expect(201);
      const onS2 = await registerOf(holderS2, id.S2);
      expect(onS2.frameworks[0]?.requirements[0]?.current).toBeNull();
    });
  });
});
