import {
  type ChecklistDefinition,
  checklistGaps,
  checklistPointCount,
  riskLevelOf,
  riskMatrixGaps,
  type RiskMatrixDefinition,
} from '@qhse/shared';
import type pg from 'pg';
import request from 'supertest';
import { hashPassword } from '../src/auth/password.service.js';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { CaptureMailTransport } from '../src/mail/mail.transport.js';
import { TenantAlreadyExistsError } from '../src/tenancy/provisioning/create-tenant.js';
import { createUser } from '../src/tenancy/provisioning/create-user.js';
import {
  DEMO_LABEL,
  DemoSeedRefusedError,
  seedDemo,
} from '../src/tenancy/provisioning/seed-demo.js';
import { createTestApp, type TestApp } from './create-test-app.js';
import { createOwnerClient, resetDatabase } from './support/db.js';
import { asTenant } from './support/tenants.js';

/** Demonstration password of the seeded accounts (test data, not a secret). */
const DEMO_PASSWORD = 'demo-password-phase-1';
const LINK = /^http:\/\/localhost:5173\/reset-password#([0-9a-f-]{36}\.[A-Za-z0-9_-]{43})$/;

interface DemoIds {
  tenantId: string;
  companies: Record<string, string>;
  sites: Record<string, string>;
  /** Department ids by site code. */
  departments: Record<string, string[]>;
  /** Document ids by number. */
  documents: Record<string, string>;
  /** Incident ids by site code. */
  incidents: Record<string, string>;
}

/**
 * Exit criteria of Phase 1 (lot P1-15): the demonstration seed, and the end-to-end path
 * "sign in → a user of site S1 of tenant A sees neither the data of S2 nor that of B",
 * through the real login and the real HTTP routes.
 */
describe('Phase 1 exit (lot P1-15)', () => {
  let app: TestApp;
  let mailApp: TestApp;
  let mailbox: CaptureMailTransport;
  let owner: pg.Client;
  let a: DemoIds;
  let b: DemoIds;

  async function idsOf(tenantId: string): Promise<DemoIds> {
    return asTenant(owner, tenantId, async () => {
      const rows = async (sql: string) => (await owner.query(sql)).rows;
      const departments: Record<string, string[]> = {};
      for (const row of await rows(
        'SELECT d.id, s.code FROM departments d JOIN sites s ON s.id = d.site_id',
      )) {
        (departments[row.code] ??= []).push(row.id);
      }
      return {
        tenantId,
        companies: Object.fromEntries(
          (await rows('SELECT id, code FROM companies')).map((row) => [row.code, row.id]),
        ),
        sites: Object.fromEntries(
          (await rows('SELECT id, code FROM sites')).map((row) => [row.code, row.id]),
        ),
        departments,
        documents: Object.fromEntries(
          (await rows('SELECT id, number FROM documents')).map((row) => [row.number, row.id]),
        ),
        incidents: Object.fromEntries(
          (await rows('SELECT i.id, s.code FROM incidents i JOIN sites s ON s.id = i.site_id')).map(
            (row) => [row.code, row.id],
          ),
        ),
      };
    });
  }

  const signIn = async (target: TestApp, organization: string, email: string, password: string) => {
    target.get(RateLimiter).reset();
    return request(target.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ organization, email, password });
  };
  const as = (token: string) => ({
    get: (url: string) =>
      request(app.getHttpServer()).get(`/api/v1${url}`).set('Authorization', `Bearer ${token}`),
    post: (url: string, body: object = {}) =>
      request(app.getHttpServer())
        .post(`/api/v1${url}`)
        .set('Authorization', `Bearer ${token}`)
        .send(body),
  });
  const idsIn = (body: { items: { id: string }[] }) => body.items.map((item) => item.id).sort();

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    const seededA = await seedDemo(
      owner,
      { slug: 'demo-a', password: DEMO_PASSWORD, nodeEnv: 'test' },
      hashPassword,
    );
    const seededB = await seedDemo(
      owner,
      { slug: 'demo-b', password: DEMO_PASSWORD, nodeEnv: 'test' },
      hashPassword,
    );
    a = await idsOf(seededA.tenant.id);
    b = await idsOf(seededB.tenant.id);
    app = await createTestApp();
    mailbox = new CaptureMailTransport();
    mailApp = await createTestApp({}, { mail: mailbox });
  });

  afterAll(async () => {
    await app.close();
    await mailApp.close();
    await owner.end();
  });

  // ------------------------------------------------------------ demo seed

  describe('demonstration seed', () => {
    it('labels every name it writes "DÉMO"', async () => {
      const names = await asTenant(owner, a.tenantId, async () =>
        (
          await owner.query<{ name: string }>(
            `SELECT name FROM tenants WHERE id = $1
             UNION ALL SELECT name FROM companies
             UNION ALL SELECT name FROM sites
             UNION ALL SELECT title FROM documents
             UNION ALL SELECT name FROM roles WHERE reference_key IS NULL`,
            [a.tenantId],
          )
        ).rows.map((row) => row.name),
      );
      expect(names.length).toBe(1 + 2 + 3 + 4 + 1);
      for (const name of names) expect(name.startsWith(DEMO_LABEL)).toBe(true);
      expect(Object.keys(a.documents).sort()).toEqual([
        'FOR-0001',
        'INS-0001',
        'POL-0001',
        'PRO-0001',
      ]);
    });

    it('seeds a "DÉMO" incident classification, with a value of its own on S1', async () => {
      const values = await asTenant(
        owner,
        a.tenantId,
        async () =>
          (
            await owner.query<{
              kind: string;
              code: string;
              labels: Record<string, string>;
              site: string | null;
            }>(
              `SELECT v.kind, v.code, v.labels, s.code AS site
             FROM incident_classification_values v LEFT JOIN sites s ON s.id = v.site_id
             ORDER BY v.kind, v.rank`,
            )
          ).rows,
      );
      expect(values.filter((value) => value.kind === 'EVENT_TYPE')).toHaveLength(6);
      expect(values.filter((value) => value.kind === 'SEVERITY')).toHaveLength(5);
      for (const value of values) {
        expect(Object.keys(value.labels).sort()).toEqual(['en', 'fr']);
        for (const label of Object.values(value.labels))
          expect(label.startsWith(DEMO_LABEL)).toBe(true);
      }
      expect(values.filter((value) => value.site !== null)).toEqual([
        expect.objectContaining({ code: 'SPILL', site: 'DEMO-S1' }),
      ]);
    });

    it('seeds submitted "DÉMO" incidents, numbered and audited like the API does', async () => {
      const incidents = await asTenant(owner, a.tenantId, async () => {
        const rows = await owner.query<{
          id: string;
          number: string;
          status: string;
          title: string;
          site: string;
        }>(
          `SELECT i.id, i.number, i.status, i.title, s.code AS site
             FROM incidents i JOIN sites s ON s.id = i.site_id ORDER BY i.number`,
        );
        const events = await owner.query<{ action: string; from_status: string | null }>(
          `SELECT action, from_status FROM audit_events WHERE resource_type = 'incident'
            ORDER BY action`,
        );
        return { rows: rows.rows, events: events.rows };
      });
      expect(incidents.rows.map((row) => [row.number, row.status, row.site])).toEqual([
        ['INC-0001', 'SUBMITTED', 'DEMO-S1'],
        ['INC-0002', 'SUBMITTED', 'DEMO-S2'],
      ]);
      for (const row of incidents.rows) expect(row.title.startsWith(DEMO_LABEL)).toBe(true);
      expect(incidents.events).toEqual([
        { action: 'incident.created', from_status: null },
        { action: 'incident.created', from_status: null },
        { action: 'incident.submitted', from_status: 'DRAFT' },
        { action: 'incident.submitted', from_status: 'DRAFT' },
      ]);
    });

    it('seeds a published "DÉMO" risk matrix for the whole tenant, audited', async () => {
      const seeded = await asTenant(owner, a.tenantId, async () => {
        const versions = await owner.query<{
          site_id: string | null;
          number: number;
          status: string;
          definition: RiskMatrixDefinition;
        }>(
          `SELECT m.site_id, v.number, v.status, v.definition
             FROM risk_matrix_versions v JOIN risk_matrices m ON m.id = v.matrix_id`,
        );
        const events = await owner.query<{ action: string; to_status: string | null }>(
          `SELECT action, to_status FROM audit_events WHERE resource_type = 'risk_matrix'
            ORDER BY action`,
        );
        return { versions: versions.rows, events: events.rows };
      });
      expect(seeded.versions.map((row) => [row.site_id, row.number, row.status])).toEqual([
        [null, 1, 'PUBLISHED'],
      ]);
      const definition = seeded.versions[0]?.definition;
      if (!definition) throw new Error('no matrix');
      expect(riskMatrixGaps(definition)).toEqual([]);
      expect([definition.likelihood.length, definition.severity.length]).toEqual([5, 5]);
      for (const level of definition.levels) {
        expect(level.labels.fr.startsWith(DEMO_LABEL)).toBe(true);
        expect(level.labels.fr).toContain('à valider');
      }
      expect(seeded.events).toEqual([
        { action: 'risk_matrix.created', to_status: null },
        { action: 'risk_matrix.version_published', to_status: 'PUBLISHED' },
      ]);
    });

    it('seeds two "DÉMO" risks, each validated on the published matrix with its levels', async () => {
      const seeded = await asTenant(owner, a.tenantId, async () => {
        const risks = await owner.query<{
          number: string;
          site: string;
          hazard: string;
          status: string;
          initial: [number, number];
          residual: [number, number];
          initial_level: string;
          residual_level: string;
          measures: unknown[];
          definition: RiskMatrixDefinition;
          matrix_status: string;
        }>(
          `SELECT r.number, s.code AS site, r.hazard, a.status,
                  ARRAY[a.initial_likelihood, a.initial_severity] AS initial,
                  ARRAY[a.residual_likelihood, a.residual_severity] AS residual,
                  a.initial_level, a.residual_level, a.measures,
                  v.definition, v.status AS matrix_status
             FROM risks r
             JOIN sites s ON s.id = r.site_id
             JOIN risk_assessments a ON a.risk_id = r.id
             JOIN risk_matrix_versions v ON v.id = a.matrix_version_id
            ORDER BY r.number`,
        );
        const events = await owner.query<{ action: string }>(
          `SELECT action FROM audit_events WHERE resource_type = 'risk' ORDER BY action`,
        );
        return { risks: risks.rows, events: events.rows.map((row) => row.action) };
      });
      expect(seeded.risks.map((row) => [row.number, row.site, row.status])).toEqual([
        ['RSK-0001', 'DEMO-S1', 'VALIDATED'],
        ['RSK-0002', 'DEMO-S2', 'VALIDATED'],
      ]);
      for (const row of seeded.risks) {
        expect(row.hazard.startsWith(DEMO_LABEL)).toBe(true);
        expect(row.matrix_status).toBe('PUBLISHED');
        expect(row.measures.length).toBeGreaterThan(0);
        expect(row.initial_level).toBe(riskLevelOf(row.definition, ...row.initial)?.code);
        expect(row.residual_level).toBe(riskLevelOf(row.definition, ...row.residual)?.code);
      }
      expect(seeded.events).toEqual([
        'risk.assessment_created',
        'risk.assessment_created',
        'risk.assessment_validated',
        'risk.assessment_validated',
        'risk.created',
        'risk.created',
      ]);
    });

    it('seeds a published "DÉMO" checklist template of the tenant, complete', async () => {
      const seeded = await asTenant(owner, a.tenantId, async () => {
        const rows = await owner.query<{
          number: string;
          site_id: string | null;
          title: { fr: string; en: string };
          status: string;
          definition: ChecklistDefinition;
        }>(
          `SELECT t.number, t.site_id, t.title, v.status, v.definition
             FROM checklist_templates t
             JOIN checklist_template_versions v ON v.template_id = t.id`,
        );
        const events = await owner.query<{ action: string; to_status: string | null }>(
          `SELECT action, to_status FROM audit_events
            WHERE resource_type = 'checklist' ORDER BY occurred_at, id`,
        );
        return { rows: rows.rows, events: events.rows };
      });
      expect(seeded.rows).toHaveLength(1);
      const [template] = seeded.rows;
      expect(template).toMatchObject({ number: 'CHK-0001', site_id: null, status: 'PUBLISHED' });
      expect(template?.title.fr.startsWith(DEMO_LABEL)).toBe(true);
      const definition = template?.definition ?? { sections: [] };
      expect(checklistGaps(definition)).toEqual([]);
      expect(definition.sections).toHaveLength(2);
      expect(checklistPointCount(definition)).toBe(6);
      expect(seeded.events).toEqual([
        { action: 'checklist.created', to_status: null },
        { action: 'checklist.version_published', to_status: 'PUBLISHED' },
      ]);
    });

    it('seeds a planned inspection and one under way with a "not compliant" answer', async () => {
      const seeded = await asTenant(owner, a.tenantId, async () => {
        const rows = await owner.query<{
          number: string;
          site: string;
          status: string;
          frozen: boolean;
          inspector: string;
          answers: { value: string; comment: string | null }[] | null;
        }>(
          `SELECT i.number, s.code AS site, i.status,
                  i.checklist_version_id IS NOT NULL AS frozen, u.email AS inspector,
                  (SELECT json_agg(json_build_object('value', a.answer->>'value', 'comment', a.comment)
                                   ORDER BY a.answered_at, a.id)
                     FROM inspection_answers a WHERE a.inspection_id = i.id) AS answers
             FROM inspections i
             JOIN sites s ON s.id = i.site_id
             JOIN users u ON u.id = i.inspector_id
            ORDER BY i.number`,
        );
        const events = await owner.query<{ action: string }>(
          `SELECT action FROM audit_events WHERE resource_type = 'inspection' ORDER BY action`,
        );
        return { rows: rows.rows, events: events.rows.map((row) => row.action) };
      });
      expect(
        seeded.rows.map((row) => [row.number, row.site, row.status, row.frozen, row.inspector]),
      ).toEqual([
        ['INS-0001', 'DEMO-S2', 'PLANNED', false, 'qhse@demo-a.example.test'],
        ['INS-0002', 'DEMO-S1', 'IN_PROGRESS', true, 'qhse@demo-a.example.test'],
      ]);
      expect(seeded.rows[0]?.answers).toBeNull();
      const answers = seeded.rows[1]?.answers ?? [];
      expect(answers.map((row) => row.value)).toEqual(['COMPLIANT', 'NON_COMPLIANT']);
      expect(answers[1]?.comment?.startsWith(DEMO_LABEL)).toBe(true);
      expect(seeded.events).toEqual([
        'inspection.answer_saved',
        'inspection.answer_saved',
        'inspection.created',
        'inspection.created',
        'inspection.started',
      ]);
    });

    it('seeds an audit planned on S2 and a completed one on S1 with its findings (P3-09)', async () => {
      const seeded = await asTenant(owner, a.tenantId, async () => {
        const rows = await owner.query<{
          number: string;
          site: string;
          status: string;
          frozen: boolean;
          lead: string;
          title: string;
          conclusion: string | null;
          findings: { classification: string; onPoint: boolean; description: string }[] | null;
        }>(
          `SELECT au.number, s.code AS site, au.status,
                  au.checklist_version_id IS NOT NULL AS frozen, u.email AS lead, au.title,
                  au.conclusion,
                  (SELECT json_agg(json_build_object('classification', f.classification,
                                                     'onPoint', f.point_id IS NOT NULL,
                                                     'description', f.description)
                                   ORDER BY f.rank)
                     FROM audit_findings f WHERE f.audit_id = au.id) AS findings
             FROM audits au
             JOIN sites s ON s.id = au.site_id
             JOIN users u ON u.id = au.lead_auditor_id
            ORDER BY au.number`,
        );
        const events = await owner.query<{ action: string }>(
          `SELECT action FROM audit_events WHERE resource_type = 'audit' ORDER BY action`,
        );
        return { rows: rows.rows, events: events.rows.map((row) => row.action) };
      });
      expect(
        seeded.rows.map((row) => [row.number, row.site, row.status, row.frozen, row.lead]),
      ).toEqual([
        ['AUD-0001', 'DEMO-S2', 'PLANNED', false, 'qhse@demo-a.example.test'],
        ['AUD-0002', 'DEMO-S1', 'COMPLETED', true, 'qhse@demo-a.example.test'],
      ]);
      for (const row of seeded.rows) expect(row.title.startsWith(DEMO_LABEL)).toBe(true);
      expect(seeded.rows[0]?.findings).toBeNull();
      expect(seeded.rows[1]?.conclusion?.startsWith(DEMO_LABEL)).toBe(true);
      const findings = seeded.rows[1]?.findings ?? [];
      expect(findings.map((row) => [row.classification, row.onPoint])).toEqual([
        ['MAJOR_NONCONFORMITY', true],
        ['OBSERVATION', true],
        ['STRENGTH', false],
      ]);
      for (const row of findings) expect(row.description.startsWith(DEMO_LABEL)).toBe(true);
      expect(seeded.events).toEqual([
        'audit.completed',
        'audit.conclusion_saved',
        'audit.created',
        'audit.created',
        'audit.finding_recorded',
        'audit.finding_recorded',
        'audit.finding_recorded',
        'audit.started',
      ]);
    });

    it('seeds an invented internal framework applied to S1, assessed, one link to the audit (P3-10)', async () => {
      const seeded = await asTenant(owner, a.tenantId, async () => {
        const frameworks = await owner.query<{
          code: string;
          kind: string;
          title: string;
          status: string;
          texts: string[];
        }>(
          `SELECT f.code, f.kind, f.title, v.status,
                  (SELECT array_agg(r ->> 'text')
                     FROM jsonb_array_elements(v.definition -> 'requirements') r) AS texts
             FROM compliance_frameworks f
             JOIN compliance_framework_versions v ON v.framework_id = f.id`,
        );
        const applied = await owner.query<{ site: string }>(
          `SELECT s.code AS site FROM compliance_site_frameworks a
             JOIN sites s ON s.id = a.site_id WHERE a.withdrawn_at IS NULL`,
        );
        const assessments = await owner.query<{
          clause: string;
          status: string;
          evidence: string;
          finding: string | null;
        }>(
          `SELECT clause, status, evidence, audit_finding_reference AS finding
             FROM compliance_assessments ORDER BY clause`,
        );
        const events = await owner.query<{ action: string }>(
          `SELECT action FROM audit_events
            WHERE resource_type IN ('compliance_framework', 'compliance_register')
            ORDER BY action`,
        );
        return {
          frameworks: frameworks.rows,
          applied: applied.rows,
          assessments: assessments.rows,
          events: events.rows.map((row) => row.action),
        };
      });
      expect(seeded.frameworks.map((row) => [row.code, row.kind, row.status])).toEqual([
        ['DEMO-HSE', 'INTERNAL', 'PUBLISHED'],
      ]);
      const [framework] = seeded.frameworks;
      expect(framework?.title.startsWith(DEMO_LABEL)).toBe(true);
      for (const text of framework?.texts ?? []) expect(text.startsWith(DEMO_LABEL)).toBe(true);
      expect(framework?.texts).toHaveLength(4);
      expect(seeded.applied).toEqual([{ site: 'DEMO-S1' }]);
      expect(seeded.assessments.map((row) => [row.clause, row.status, row.finding])).toEqual([
        ['HSE-01', 'COMPLIANT', null],
        ['HSE-02', 'PARTIAL', 'AUD-0002-1'],
        ['HSE-04', 'NOT_APPLICABLE', null],
      ]);
      for (const row of seeded.assessments) expect(row.evidence.startsWith(DEMO_LABEL)).toBe(true);
      expect(seeded.events).toEqual([
        'compliance.assessed',
        'compliance.assessed',
        'compliance.assessed',
        'compliance.framework_applied',
        'compliance.framework_created',
        'compliance.version_published',
      ]);
    });

    it('seeds a "DÉMO" training catalogue and a session planned on S1 with two people', async () => {
      const seeded = await asTenant(owner, a.tenantId, async () => {
        const courses = await owner.query<{ code: string; label: string; delivers: string | null }>(
          `SELECT c.code, c.labels->>'fr' AS label, t.code AS delivers
             FROM training_courses c
             LEFT JOIN qualification_types t ON t.id = c.qualification_type_id
            ORDER BY c.code`,
        );
        const sessions = await owner.query<{
          number: string;
          site: string;
          status: string;
          participants: number;
          offSite: number;
        }>(
          `SELECT ts.number, s.code AS site, ts.status,
                  (SELECT count(*)::int FROM training_participants p
                    WHERE p.session_id = ts.id) AS participants,
                  (SELECT count(*)::int FROM training_participants p
                     JOIN people pe ON pe.id = p.person_id
                    WHERE p.session_id = ts.id AND pe.site_id <> ts.site_id) AS "offSite"
             FROM training_sessions ts JOIN sites s ON s.id = ts.site_id`,
        );
        return { courses: courses.rows, sessions: sessions.rows };
      });
      expect(seeded.courses.map((row) => [row.code, row.delivers])).toEqual([
        ['H2S_AWARENESS', null],
        ['HOT_WORK_BASICS', 'HOT_WORK'],
      ]);
      expect(seeded.courses.every((row) => row.label.startsWith(DEMO_LABEL))).toBe(true);
      expect(seeded.sessions).toEqual([
        { number: 'FOR-0001', site: 'DEMO-S1', status: 'PLANNED', participants: 2, offSite: 0 },
      ]);
    });

    it('seeds a "DÉMO" task analysis of S1, validated by someone other than its author', async () => {
      const rows = await asTenant(
        owner,
        a.tenantId,
        async () =>
          (
            await owner.query<{
              number: string;
              site: string;
              status: string;
              title: string;
              steps: number;
              distinct: boolean;
              fixed: boolean;
            }>(
              `SELECT t.number, s.code AS site, t.status, t.title,
                    jsonb_array_length(t.content->'steps') AS steps,
                    t.validated_by <> t.created_by AND t.validated_by <> t.submitted_by AS distinct,
                    t.matrix_version_id IS NOT NULL AS fixed
               FROM task_analyses t JOIN sites s ON s.id = t.site_id`,
            )
          ).rows,
      );
      expect(rows).toEqual([
        {
          number: 'JSA-0001',
          site: 'DEMO-S1',
          status: 'VALIDATED',
          title: expect.stringMatching(/^DÉMO /),
          steps: 2,
          distinct: true,
          fixed: true,
        },
      ]);
    });

    it('seeds a "DÉMO" PPE catalogue and issues on the site of each person, one renewal due', async () => {
      const rows = await asTenant(
        owner,
        a.tenantId,
        async () =>
          (
            await owner.query<{
              number: string;
              code: string;
              status: string;
              renewed: boolean;
              label: string;
              sameSite: boolean;
            }>(
              `SELECT i.number, it.code, i.status, i.due_on IS NOT NULL AS renewed,
                      it.labels->>'fr' AS label, i.site_id = p.site_id AS "sameSite"
                 FROM ppe_issues i JOIN ppe_items it ON it.id = i.item_id
                 JOIN people p ON p.id = i.person_id
                ORDER BY i.number`,
            )
          ).rows,
      );
      expect(rows.map((row) => [row.number, row.code, row.status, row.renewed])).toEqual([
        ['EPI-00001', 'SAFETY_SHOES', 'ISSUED', true],
        ['EPI-00002', 'HELMET', 'ISSUED', true],
        ['EPI-00003', 'GLOVES', 'ISSUED', false],
        ['EPI-00004', 'COVERALL', 'RETURNED', true],
      ]);
      expect(rows.every((row) => row.label.startsWith(DEMO_LABEL) && row.sameSite)).toBe(true);
    });

    it('seeds four published "DÉMO (à valider)" permit types with strict separation of duties', async () => {
      const rows = await asTenant(
        owner,
        a.tenantId,
        async () =>
          (
            await owner.query<{
              code: string;
              label: string;
              status: string;
              separation: boolean;
              qualifications: number;
            }>(
              `SELECT t.code, t.title->>'fr' AS label, v.status,
                      (v.definition->'approvals'->>'separationOfDuties')::boolean AS separation,
                      jsonb_array_length(v.definition->'qualificationTypeIds') AS qualifications
                 FROM permit_types t JOIN permit_type_versions v ON v.type_id = t.id
                WHERE t.site_id IS NULL
                ORDER BY t.code`,
            )
          ).rows,
      );
      expect(rows.map((row) => [row.code, row.status, row.separation, row.qualifications])).toEqual(
        [
          ['CONFINED_SPACE', 'PUBLISHED', true, 1],
          ['ELECTRICAL', 'PUBLISHED', true, 1],
          ['HOT_WORK', 'PUBLISHED', true, 1],
          ['WORK_AT_HEIGHT', 'PUBLISHED', true, 1],
        ],
      );
      expect(
        rows.every((row) => row.label.startsWith(DEMO_LABEL) && row.label.endsWith('(à valider)')),
      ).toBe(true);
    });

    it('seeds a draft permit and a hot work permit awaiting approval, under a fixed version', async () => {
      const rows = await asTenant(
        owner,
        a.tenantId,
        async () =>
          (
            await owner.query<{
              number: string;
              status: string;
              code: string;
              location: string;
              fixed: boolean;
              workers: number;
              approvals: number;
              points: number;
              zone: string | null;
            }>(
              `SELECT p.number, p.status, t.code, p.location,
                      (SELECT z.code FROM permit_zones z WHERE z.id = p.zone_id) AS zone,
                      p.type_version_id IS NOT NULL AS fixed,
                      cardinality(p.worker_ids) AS workers,
                      (SELECT count(*)::int FROM permit_approvals a WHERE a.permit_id = p.id)
                        AS approvals,
                      (SELECT count(*)::int FROM permit_isolation_points i
                        WHERE i.permit_id = p.id AND i.status = 'PLANNED') AS points
                 FROM permits p JOIN permit_types t ON t.id = p.type_id
                ORDER BY p.number`,
            )
          ).rows,
      );
      expect(
        rows.map((row) => [
          row.number,
          row.status,
          row.code,
          row.fixed,
          row.approvals,
          row.points,
          row.zone,
        ]),
      ).toEqual([
        ['PTW-0001', 'DRAFT', 'HOT_WORK', false, 0, 0, 'TANK_FARM'],
        ['PTW-0002', 'SUBMITTED', 'HOT_WORK', true, 0, 3, 'PRODUCT_LINE'],
      ]);
      expect(rows[1]?.workers).toBeGreaterThan(0);
      expect(rows.every((row) => row.location.startsWith(DEMO_LABEL))).toBe(true);
    });

    it('refuses to run when NODE_ENV=production, before sending any query', async () => {
      const sent: string[] = [];
      const recorder = {
        query: async (sql: string) => {
          sent.push(sql);
          return { rows: [] };
        },
      } as unknown as Pick<pg.ClientBase, 'query'>;
      await expect(
        seedDemo(
          recorder,
          { slug: 'demo-prod', password: DEMO_PASSWORD, nodeEnv: 'production' },
          hashPassword,
        ),
      ).rejects.toBeInstanceOf(DemoSeedRefusedError);
      expect(sent).toEqual([]);
    });

    it('never runs twice for the same organisation, and leaves nothing behind when it fails', async () => {
      const count = async () =>
        Number((await owner.query('SELECT count(*) FROM tenants')).rows[0].count);
      const before = await count();
      await expect(
        seedDemo(owner, { slug: 'demo-a', password: DEMO_PASSWORD }, hashPassword),
      ).rejects.toBeInstanceOf(TenantAlreadyExistsError);
      // A password refused by the policy fails after the tenant row was written: rolled back.
      await expect(
        seedDemo(owner, { slug: 'demo-c', password: 'short' }, hashPassword),
      ).rejects.toThrow();
      expect(await count()).toBe(before);
    });
  });

  // ------------------------------------------------- the end-to-end path

  describe('sign in → the manager of site S1 of tenant A sees neither S2 nor tenant B', () => {
    let token: string;

    beforeAll(async () => {
      const response = await signIn(app, 'demo-a', 'chef.s1@demo-a.example.test', DEMO_PASSWORD);
      expect(response.status).toBe(200);
      token = response.body.accessToken as string;
    });

    it('the session belongs to tenant A', async () => {
      const me = await as(token).get('/auth/me').expect(200);
      expect(me.body.tenant).toMatchObject({ id: a.tenantId, slug: 'demo-a' });
    });

    it('lists hold S1 only: its site, its departments, its documents', async () => {
      expect(idsIn((await as(token).get('/sites?status=all').expect(200)).body)).toEqual([
        a.sites['DEMO-S1'],
      ]);
      expect(idsIn((await as(token).get('/departments?status=all').expect(200)).body)).toEqual(
        [...(a.departments['DEMO-S1'] ?? [])].sort(),
      );
      expect(idsIn((await as(token).get('/documents?status=all').expect(200)).body)).toEqual([
        a.documents['PRO-0001'],
      ]);
      // A company contains S2 as well: it is not within a site scope.
      const companies = await as(token).get('/companies?status=all').expect(200);
      expect(companies.body).toMatchObject({ items: [], total: 0 });
    });

    it('the classification of S1 adds its own type; that of S2 is not reachable', async () => {
      const resolved = await as(token)
        .get(`/incident-classification/resolved?siteId=${a.sites['DEMO-S1'] ?? ''}`)
        .expect(200);
      const codes = (resolved.body as { code: string; origin: string }[]).map(
        (value) => `${value.code}:${value.origin}`,
      );
      expect(codes).toContain('SPILL:site');
      expect(codes).toContain('NEAR_MISS:tenant');
      await as(token)
        .get(`/incident-classification/resolved?siteId=${a.sites['DEMO-S2'] ?? ''}`)
        .expect(404);
      await as(token)
        .get(`/incident-classification/resolved?siteId=${b.sites['DEMO-S1'] ?? ''}`)
        .expect(404);
    });

    it('sees and reports the incidents of S1 only; the next number follows the seed', async () => {
      const list = await as(token).get('/incidents').expect(200);
      expect(idsIn(list.body)).toEqual([a.incidents['DEMO-S1']]);
      await as(token)
        .get(`/incidents/${a.incidents['DEMO-S2'] ?? ''}`)
        .expect(404);
      await as(token)
        .get(`/incidents/${b.incidents['DEMO-S1'] ?? ''}`)
        .expect(404);
      const sites = await as(token).get('/incidents/reporting-sites').expect(200);
      expect((sites.body as { id: string }[]).map((site) => site.id)).toEqual([a.sites['DEMO-S1']]);
      const draft = await as(token)
        .post('/incidents', { siteId: a.sites['DEMO-S1'], title: `${DEMO_LABEL} Brouillon` })
        .expect(201);
      expect(draft.body.number).toBe('INC-0003');
      await as(token).post('/incidents', { siteId: a.sites['DEMO-S2'] }).expect(404);
    });

    it('a record of S2, of the company above, or of tenant B answers as if it did not exist', async () => {
      const hidden = [
        `/sites/${a.sites['DEMO-S2']}`,
        `/departments/${a.departments['DEMO-S2']?.[0]}`,
        `/documents/${a.documents['INS-0001']}`,
        `/documents/${a.documents['POL-0001']}`,
        `/companies/${a.companies['DEMO-EN']}`,
        `/sites/${b.sites['DEMO-S1']}`,
        `/departments/${b.departments['DEMO-S1']?.[0]}`,
        `/documents/${b.documents['PRO-0001']}`,
        `/companies/${b.companies['DEMO-EN']}`,
      ];
      for (const url of hidden) {
        const response = await as(token).get(url);
        expect([url, response.status, response.body.code]).toEqual([url, 404, 'NOT_FOUND']);
      }
    });

    it('no list of tenant A mentions S2 or tenant B, whatever the filter asked', async () => {
      const foreign = [
        a.sites['DEMO-S2'],
        a.sites['DEMO-S3'],
        ...Object.values(b.sites),
        ...Object.values(b.documents),
        ...Object.values(b.companies),
      ] as string[];
      for (const url of [
        '/sites?status=all',
        `/sites?companyId=${a.companies['DEMO-EN']}&status=all`,
        `/departments?siteId=${a.sites['DEMO-S2']}&status=all`,
        '/documents?status=all&pageSize=100',
        `/documents?siteId=${a.sites['DEMO-S2']}`,
        `/documents?companyId=${b.companies['DEMO-EN']}`,
      ]) {
        const response = await as(token).get(url).expect(200);
        const text = JSON.stringify(response.body);
        for (const id of foreign) expect([url, text.includes(id)]).toEqual([url, false]);
        expect(response.body.total).toBe(response.body.items.length);
      }
    });

    it('writes stay inside S1', async () => {
      const inS1 = await as(token)
        .post('/documents', {
          type: 'FORM',
          title: `${DEMO_LABEL} Check-list S1`,
          companyId: a.companies['DEMO-EN'],
          siteId: a.sites['DEMO-S1'],
        })
        .expect(201);
      expect(inS1.body.number).toBe('FOR-0002');
      for (const siteId of [a.sites['DEMO-S2'], b.sites['DEMO-S1']]) {
        await as(token)
          .post('/documents', {
            type: 'FORM',
            title: `${DEMO_LABEL} Hors périmètre`,
            companyId: a.companies['DEMO-EN'],
            siteId,
          })
          .expect(404);
      }
      await as(token).post(`/sites/${a.sites['DEMO-S2']}/archive`).expect(404);
      await as(token).post(`/documents/${b.documents['PRO-0001']}/archive`).expect(404);
    });

    it('screens of the whole tenant stay closed to a site scope', async () => {
      for (const url of ['/users', '/roles', '/audit-events', '/files']) {
        const response = await as(token).get(url);
        expect([url, response.status]).toEqual([url, 403]);
      }
    });

    it('…and the same holds the other way round, for the manager of S1 in tenant B', async () => {
      const response = await signIn(app, 'demo-b', 'chef.s1@demo-b.example.test', DEMO_PASSWORD);
      const tokenB = response.body.accessToken as string;
      const sites = await as(tokenB).get('/sites?status=all').expect(200);
      expect(idsIn(sites.body)).toEqual([b.sites['DEMO-S1']]);
      await as(tokenB).get(`/sites/${a.sites['DEMO-S1']}`).expect(404);
      await as(tokenB).get(`/documents/${a.documents['PRO-0001']}`).expect(404);
    });
  });

  // ------------------------------------- same e-mail address in two tenants

  describe('CC-1 for the account routes: one e-mail address, two tenants', () => {
    const email = 'shared@example.test';
    const passwordA = 'mot de passe de A, solide';
    const passwordB = 'mot de passe de B, solide';
    let userA: string;
    let userB: string;

    beforeAll(async () => {
      userA = (
        await createUser(
          owner,
          { organization: 'demo-a', email, password: passwordA },
          hashPassword,
        )
      ).id;
      userB = (
        await createUser(
          owner,
          { organization: 'demo-b', email, password: passwordB },
          hashPassword,
        )
      ).id;
    });

    it('login: the organisation code decides; the password of B never opens A', async () => {
      const refused = await signIn(app, 'demo-a', email, passwordB);
      const unknown = await signIn(app, 'demo-a', 'nobody@example.test', passwordB);
      expect(refused.status).toBe(401);
      expect({ ...refused.body, requestId: undefined }).toEqual({
        ...unknown.body,
        requestId: undefined,
      });
      const inA = await signIn(app, 'demo-a', email, passwordA);
      expect(inA.body.user.id).toBe(userA);
      const inB = await signIn(app, 'demo-b', email, passwordB);
      expect(inB.body.user.id).toBe(userB);
    });

    it("changing one's password changes the caller only, not the same address in B", async () => {
      const session = await signIn(app, 'demo-a', email, passwordA);
      await as(session.body.accessToken as string)
        .post('/auth/password', {
          currentPassword: passwordA,
          newPassword: 'nouveau mot de passe de A',
        })
        .expect(204);
      expect((await signIn(app, 'demo-a', email, 'nouveau mot de passe de A')).status).toBe(200);
      expect((await signIn(app, 'demo-b', email, passwordB)).status).toBe(200);
      expect((await signIn(app, 'demo-b', email, 'nouveau mot de passe de A')).status).toBe(401);
    });

    it('"forgot password" for A sends one link, which resets A only', async () => {
      const before = mailbox.outbox.length;
      mailApp.get(RateLimiter).reset();
      await request(mailApp.getHttpServer())
        .post('/api/v1/auth/password/forgot')
        .send({ organization: 'demo-a', email })
        .expect(202);
      await new Promise((resolve) => setTimeout(resolve, 50)); // the e-mail leaves after the answer
      expect(mailbox.outbox.length).toBe(before + 1);
      const url = mailbox
        .lastTo(email)
        ?.text.split('\n')
        .find((line) => LINK.test(line)) as string;
      const token = LINK.exec(url)?.[1] ?? '';
      await request(mailApp.getHttpServer())
        .post('/api/v1/auth/password/reset')
        .send({ token, password: 'réinitialisé pour A seulement' })
        .expect(204);
      expect((await signIn(app, 'demo-a', email, 'réinitialisé pour A seulement')).status).toBe(
        200,
      );
      expect((await signIn(app, 'demo-b', email, passwordB)).status).toBe(200);
      expect((await signIn(app, 'demo-b', email, 'réinitialisé pour A seulement')).status).toBe(
        401,
      );
    });
  });
});
