import { CAPA_EVIDENCE_LIMIT, PERMISSIONS, type PermissionKey, todayIn } from '@qhse/shared';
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
import { SAMPLE_FILES } from './support/sample-files.js';
import { asTenant, sqlState } from './support/tenants.js';

const ZONE = 'Africa/Brazzaville';
const SITE = { countryCode: 'CG', timeZone: ZONE, currencyCode: 'XAF' };
const {
  CAPA_READ: READ,
  CAPA_MANAGE: MANAGE,
  CAPA_VERIFY: VERIFY,
  CAPA_CLOSE: CLOSE,
  CAPA_REOPEN: REOPEN,
} = PERMISSIONS;
const BASE = '/api/v1/capa';
/** A valid PDF whose content differs by `marker` (padding after %%EOF). */
const pdf = (marker: string) => Buffer.concat([SAMPLE_FILES.pdf(), Buffer.from(`%${marker}\n`)]);

interface ActionBody {
  id: string;
  number: string;
  status: string;
  priority: string;
  version: number;
  completedAt: string | null;
  verification: { by: { id: string }; at: string } | null;
  closedAt: string | null;
  requirements: { evidence: boolean; verification: boolean };
  evidenceCount: number;
  availableActions: string[];
  canManage: boolean;
}

interface EvidenceBody {
  id: string;
  file: { id: string; sha256: string };
  archivedAt: string | null;
  canRemove: boolean;
}

interface EvidenceList {
  items: EvidenceBody[];
  canAdd: boolean;
  limit: number;
}

type Rules = Partial<
  Record<'capaClosureWithoutEvidenceAllowed' | 'capaClosureWithoutVerificationAllowed', boolean>
>;

/**
 * CAPA workflow: completion, evidence, verification of effectiveness, closure,
 * cancellation, reopening (lot P2-07). Tenant A: C1 ── S1, S2; tenant B: CB ── SB.
 */
describe('CAPA workflow (lot P2-07)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let adminA: Account;
  let tokenA: string;
  let tokenB: string;
  const id = {} as Record<'C1' | 'S1' | 'S2' | 'CB' | 'SB', string>;
  /** Manages, verifies and closes the actions of S1. */
  let manager: string;
  /** Reads the actions of S1: owns them. */
  let ownerAccount: Account;
  let ownerToken: string;
  /** Reads and verifies the actions of S1. */
  let verifier: string;
  /** Reads and closes the actions of S1. */
  let closer: string;
  /** Reads and reopens the actions of S1. */
  let reopener: string;
  /** Reads the actions of S1, nothing more. */
  let reader: string;
  /** Manages, verifies and closes the actions of S2. */
  let managerS2: string;
  let ownerS2Account: Account;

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
  const attach = (token: string, actionId: string, content: Buffer, clientId?: string) => {
    let req = server().post(`${BASE}/${actionId}/evidence`).set('Authorization', `Bearer ${token}`);
    if (clientId) req = req.field('id', clientId);
    return req.attach('file', content, { filename: 'preuve.pdf' });
  };
  const evidenceOf = async (token: string, actionId: string) =>
    (await http(token).get(`/capa/${actionId}/evidence`).expect(200)).body as EvidenceList;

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
    return addUser(owner, adminA, `flow-user${String(counter)}`, { permissions, scope });
  }

  const dueIn = (days: number) => {
    const today = new Date(`${todayIn(ZONE, new Date())}T00:00:00Z`);
    return new Date(today.getTime() + days * 86_400_000).toISOString().slice(0, 10);
  };

  async function created(
    priority = 'HIGH',
    siteId = id.S1,
    token = manager,
    ownerId = ownerAccount.userId,
  ): Promise<ActionBody> {
    return (
      await http(token)
        .post('/capa', {
          type: 'CORRECTIVE',
          priority,
          title: 'Remplacer le joint du bras B2',
          siteId,
          ownerId,
          dueDate: dueIn(7),
        })
        .expect(201)
    ).body as ActionBody;
  }

  /** Applies a transition and expects it to succeed. */
  async function act(
    token: string,
    action: ActionBody,
    name: string,
    reason?: string,
  ): Promise<ActionBody> {
    return (
      await http(token)
        .post(`/capa/${action.id}/transitions`, {
          action: name,
          version: action.version,
          ...(reason ? { reason } : {}),
        })
        .expect(200)
    ).body as ActionBody;
  }

  /** Expects a transition to be refused, and returns the stable reason. */
  async function refusedWith(
    token: string,
    action: ActionBody,
    name: string,
    status: number,
    reason?: string,
  ): Promise<unknown> {
    const answer = await http(token)
      .post(`/capa/${action.id}/transitions`, {
        action: name,
        version: action.version,
        ...(reason ? { reason } : {}),
      })
      .expect(status);
    return (answer.body as { details?: { reason?: string } }).details?.reason;
  }

  /** A started action of S1 (the owner started it). */
  async function started(priority = 'HIGH'): Promise<ActionBody> {
    return act(ownerToken, await created(priority), 'start');
  }

  /** A completed action of S1, with one piece of evidence when `evidence`. */
  async function completed(priority = 'HIGH', evidence = false): Promise<ActionBody> {
    const action = await started(priority);
    if (evidence) await attach(ownerToken, action.id, pdf(uuidv7())).expect(201);
    const fresh = (await http(ownerToken).get(`/capa/${action.id}`).expect(200)).body as ActionBody;
    return act(ownerToken, fresh, 'complete', 'Joint remplacé, essai d’étanchéité concluant');
  }

  /** Sets rules of a site as a manager of the whole tenant; returns a function undoing it. */
  async function withRules(siteId: string, rules: Rules): Promise<() => Promise<void>> {
    const site = (await http(tokenA).get(`/sites/${siteId}`).expect(200)).body as {
      version: number;
    };
    const changed = (
      await http(tokenA)
        .patch(`/sites/${siteId}`, { version: site.version, ...rules })
        .expect(200)
    ).body as { version: number };
    const undo = Object.fromEntries(Object.keys(rules).map((key) => [key, false]));
    return async () => {
      await http(tokenA)
        .patch(`/sites/${siteId}`, { version: changed.version, ...undo })
        .expect(200);
    };
  }

  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, adminA.tenantId, async () => (await owner.query<T>(sql, values)).rows);
  const auditOf = (actionId: string) =>
    sqlA<{ action: string; to_status: string | null; reason: string | null }>(
      `SELECT action, to_status, reason FROM audit_events
        WHERE resource_type = 'capa' AND resource_id = $1 ORDER BY occurred_at, id`,
      [actionId],
    );

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'flow-alpha', { administrator: true });
    const adminB = await seedAccount(owner, 'flow-bravo', { administrator: true });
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

    const s1 = { type: 'site', id: id.S1 } as const;
    const s2 = { type: 'site', id: id.S2 } as const;
    manager = await tokenOf(await accountWith([READ, MANAGE, VERIFY, CLOSE], s1));
    ownerAccount = await accountWith([READ], s1);
    ownerToken = await tokenOf(ownerAccount);
    verifier = await tokenOf(await accountWith([READ, VERIFY], s1));
    closer = await tokenOf(await accountWith([READ, CLOSE], s1));
    reopener = await tokenOf(await accountWith([READ, REOPEN], s1));
    reader = await tokenOf(await accountWith([READ], s1));
    managerS2 = await tokenOf(await accountWith([READ, MANAGE, VERIFY, CLOSE], s2));
    ownerS2Account = await accountWith([READ], s2);
  });

  afterAll(async () => {
    await owner?.end();
    await app?.close();
  });

  // ------------------------------------------------------------ workflow

  describe('workflow', () => {
    it('is started and completed by its owner, verified by another, then closed', async () => {
      const action = await started();
      expect(await refusedWith(manager, action, 'complete', 403, 'Fait')).toBe('owner_only');
      expect(await refusedWith(ownerToken, action, 'complete', 400)).toBe('reason_required');
      const done = await act(ownerToken, action, 'complete', 'Joint remplacé');
      expect(done).toMatchObject({ status: 'COMPLETED', verification: null, canManage: false });
      expect(done.completedAt).not.toBeNull();

      const seenByVerifier = (await http(verifier).get(`/capa/${action.id}`).expect(200))
        .body as ActionBody;
      expect(seenByVerifier.availableActions.sort()).toEqual([
        'verify_effective',
        'verify_ineffective',
      ]);
      expect(await refusedWith(verifier, done, 'verify_effective', 400)).toBe('reason_required');
      const verified = await act(verifier, done, 'verify_effective', 'Aucune fuite après 7 jours');
      expect(verified.status).toBe('VERIFIED');
      expect(verified.verification?.by.id).not.toBe(ownerAccount.userId);

      expect(await refusedWith(reader, verified, 'close', 403)).toBe('transition_forbidden');
      const closed = await act(closer, verified, 'close');
      expect(closed).toMatchObject({ status: 'CLOSED', availableActions: [] });
      expect(closed.closedAt).not.toBeNull();

      // Read-only once completed: neither its content nor its assignment changes.
      const edit = await http(manager)
        .patch(`/capa/${action.id}`, { version: closed.version, title: 'Autre' })
        .expect(409);
      expect(edit.body.details).toEqual({ reason: 'not_editable' });
      const reassign = await http(manager)
        .put(`/capa/${action.id}/assignment`, {
          version: closed.version,
          ownerId: ownerAccount.userId,
          dueDate: dueIn(30),
          reason: 'Report',
        })
        .expect(409);
      expect(reassign.body.details).toEqual({ reason: 'not_editable' });

      expect((await auditOf(action.id)).map((event) => [event.action, event.reason])).toEqual([
        ['capa.created', null],
        ['capa.started', null],
        ['capa.completed', 'Joint remplacé'],
        ['capa.verified_effective', 'Aucune fuite après 7 jours'],
        ['capa.closed', null],
      ]);
      const history = (await http(reader).get(`/capa/${action.id}/history`).expect(200)).body as {
        action: string;
        toStatus: string | null;
      }[];
      expect(history.map((entry) => entry.toStatus)).toEqual([
        null,
        'IN_PROGRESS',
        'COMPLETED',
        'VERIFIED',
        'CLOSED',
      ]);
    });

    it('closes an action that is not critical without verification', async () => {
      const done = await completed('HIGH');
      expect(done.requirements).toEqual({ evidence: false, verification: false });
      expect((await act(closer, done, 'close')).status).toBe('CLOSED');
    });

    it('critical, rule active: refuses the closure without evidence', async () => {
      // Completed while the site let critical actions go without evidence…
      const undo = await withRules(id.S1, {
        capaClosureWithoutEvidenceAllowed: true,
        capaClosureWithoutVerificationAllowed: true,
      });
      let done: ActionBody;
      try {
        done = await completed('CRITICAL');
        expect(done).toMatchObject({ evidenceCount: 0 });
      } finally {
        await undo();
      }
      // …then the rule is active again: no closure without evidence.
      const undoVerification = await withRules(id.S1, {
        capaClosureWithoutVerificationAllowed: true,
      });
      try {
        const now = (await http(closer).get(`/capa/${done.id}`).expect(200)).body as ActionBody;
        expect(now.requirements).toEqual({ evidence: true, verification: false });
        expect(now.availableActions).not.toContain('close');
        expect(await refusedWith(closer, now, 'close', 409)).toBe('evidence_required');
      } finally {
        await undoVerification();
      }
    });

    it('critical, rule active: refuses the completion without evidence', async () => {
      const action = await started('CRITICAL');
      expect(action.availableActions).not.toContain('complete');
      expect(await refusedWith(ownerToken, action, 'complete', 409, 'Fait')).toBe(
        'evidence_required',
      );
      await attach(ownerToken, action.id, pdf('critical-completion')).expect(201);
      const fresh = (await http(ownerToken).get(`/capa/${action.id}`).expect(200))
        .body as ActionBody;
      expect(fresh).toMatchObject({ evidenceCount: 1 });
      expect(fresh.availableActions).toContain('complete');
      expect((await act(ownerToken, fresh, 'complete', 'Fait')).status).toBe('COMPLETED');
    });

    it('critical, rule active: refuses the closure without a recorded verification', async () => {
      const done = await completed('CRITICAL', true);
      expect(done.requirements).toEqual({ evidence: true, verification: true });
      expect(await refusedWith(closer, done, 'close', 409)).toBe('verification_required');
      const verified = await act(verifier, done, 'verify_effective', 'Efficace');
      expect((await act(closer, verified, 'close')).status).toBe('CLOSED');

      // A site that relaxes the rule closes a critical action without verification.
      const undo = await withRules(id.S1, { capaClosureWithoutVerificationAllowed: true });
      try {
        const other = await completed('CRITICAL', true);
        expect(other.requirements.verification).toBe(false);
        expect((await act(closer, other, 'close')).status).toBe('CLOSED');
      } finally {
        await undo();
      }
    });

    it('the verifier is never the owner, whatever the site says', async () => {
      // The owner holds capa:verify too; the site relaxes everything it can.
      const both = await accountWith([READ, VERIFY], { type: 'site', id: id.S1 });
      const bothToken = await tokenOf(both);
      const undo = await withRules(id.S1, {
        capaClosureWithoutEvidenceAllowed: true,
        capaClosureWithoutVerificationAllowed: true,
      });
      try {
        const action = await act(
          bothToken,
          await created('CRITICAL', id.S1, manager, both.userId),
          'start',
        );
        const done = await act(bothToken, action, 'complete', 'Fait');
        expect(done.availableActions).toEqual([]);
        for (const name of ['verify_effective', 'verify_ineffective']) {
          expect(await refusedWith(bothToken, done, name, 403, 'Efficace')).toBe(
            'verifier_is_owner',
          );
        }
        // The database refuses it too.
        expect(
          await sqlState(() =>
            sqlA(
              "UPDATE capa_actions SET status = 'VERIFIED', verified_by = owner_id, verified_at = now() WHERE id = $1",
              [action.id],
            ),
          ),
        ).toBe('23514');
      } finally {
        await undo();
      }
    });

    it('found ineffective: back to work with a reason, never closed from there', async () => {
      const done = await completed();
      expect(await refusedWith(verifier, done, 'verify_ineffective', 400)).toBe('reason_required');
      const back = await act(verifier, done, 'verify_ineffective', 'La fuite persiste');
      expect(back).toMatchObject({ status: 'IN_PROGRESS', completedAt: null, verification: null });
      expect(await refusedWith(closer, back, 'close', 409)).toBe('transition_not_allowed');
      const events = await auditOf(done.id);
      expect(events.at(-1)).toEqual({
        action: 'capa.verified_ineffective',
        to_status: 'IN_PROGRESS',
        reason: 'La fuite persiste',
      });
      // Back to work, the owner may add evidence and complete it again.
      expect((await evidenceOf(ownerToken, done.id)).canAdd).toBe(true);
      expect((await act(ownerToken, back, 'complete', 'Joint changé à nouveau')).status).toBe(
        'COMPLETED',
      );
    });

    it('reopening needs its own permission and a reason; the verification is forgotten', async () => {
      const verified = await act(verifier, await completed(), 'verify_effective', 'Efficace');
      const closed = await act(closer, verified, 'close');
      expect(await refusedWith(manager, closed, 'reopen', 403, 'Récidive')).toBe(
        'transition_forbidden',
      );
      expect(await refusedWith(reopener, closed, 'reopen', 400)).toBe('reason_required');
      const reopened = await act(reopener, closed, 'reopen', 'Récidive constatée');
      expect(reopened).toMatchObject({
        status: 'IN_PROGRESS',
        completedAt: null,
        verification: null,
        closedAt: null,
      });
      expect((await auditOf(closed.id)).at(-1)).toEqual({
        action: 'capa.reopened',
        to_status: 'IN_PROGRESS',
        reason: 'Récidive constatée',
      });
    });

    it('a manager cancels with a reason; a cancelled action reopens open', async () => {
      const action = await started();
      expect(await refusedWith(ownerToken, action, 'cancel', 403, 'Doublon')).toBe(
        'transition_forbidden',
      );
      expect(await refusedWith(manager, action, 'cancel', 400)).toBe('reason_required');
      const cancelled = await act(manager, action, 'cancel', 'Doublon de ACT-0001');
      expect(cancelled).toMatchObject({ status: 'CANCELLED', canManage: false });
      await attach(ownerToken, action.id, pdf('cancelled')).expect(409);
      const reopened = await act(reopener, cancelled, 'reopen', 'Annulée par erreur');
      expect(reopened.status).toBe('OPEN');
      expect((await act(ownerToken, reopened, 'start')).status).toBe('IN_PROGRESS');
    });

    it('a completed action is never late', async () => {
      const action = await started();
      await sqlA("UPDATE capa_actions SET due_date = date '2020-01-01' WHERE id = $1", [action.id]);
      const late = (await http(ownerToken).get(`/capa/${action.id}`).expect(200))
        .body as ActionBody & {
        overdue: boolean;
      };
      expect(late.overdue).toBe(true);
      const done = (await act(ownerToken, late, 'complete', 'Fait')) as ActionBody & {
        overdue: boolean;
      };
      expect(done.overdue).toBe(false);
    });
  });

  // ------------------------------------------------------------ site rules

  describe('site rules', () => {
    it('are strict by default and changed only by a manager of the whole tenant', async () => {
      const site = (await http(tokenA).get(`/sites/${id.S1}`).expect(200)).body as {
        version: number;
        capaClosureWithoutEvidenceAllowed: boolean;
        capaClosureWithoutVerificationAllowed: boolean;
      };
      expect(site).toMatchObject({
        capaClosureWithoutEvidenceAllowed: false,
        capaClosureWithoutVerificationAllowed: false,
      });
      const siteManager = await tokenOf(
        await accountWith([PERMISSIONS.ORGANIZATION_READ, PERMISSIONS.ORGANIZATION_MANAGE], {
          type: 'site',
          id: id.S1,
        }),
      );
      for (const rule of [
        'capaClosureWithoutEvidenceAllowed',
        'capaClosureWithoutVerificationAllowed',
      ]) {
        const refused = await http(siteManager)
          .patch(`/sites/${id.S1}`, { version: site.version, [rule]: true })
          .expect(403);
        expect(refused.body.details).toEqual({ reason: 'outside_scope' });
      }
    });
  });

  // ------------------------------------------------------------ evidence

  describe('evidence', () => {
    it('the owner or a manager adds it, anyone who sees the action downloads it', async () => {
      const action = await started();
      expect((await evidenceOf(reader, action.id)).canAdd).toBe(false);
      await attach(reader, action.id, pdf('reader')).expect(403);
      const byOwner = (await attach(ownerToken, action.id, pdf('owner')).expect(201))
        .body as EvidenceBody;
      await attach(manager, action.id, pdf('manager')).expect(201);
      const list = await evidenceOf(reader, action.id);
      expect(list).toMatchObject({ canAdd: false, limit: CAPA_EVIDENCE_LIMIT });
      expect(list.items).toHaveLength(2);
      expect(list.items.every((item) => !item.canRemove)).toBe(true);

      const link = (
        await http(reader)
          .post(`/capa/${action.id}/evidence/${byOwner.id}/download-link`)
          .expect(200)
      ).body as { url: string };
      app.get(RateLimiter).reset();
      const downloaded = await server()
        .get(new URL(link.url).pathname)
        .buffer(true)
        .parse((res, done) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => done(null, Buffer.concat(chunks)));
        })
        .expect(200);
      expect(Buffer.compare(downloaded.body as Buffer, pdf('owner'))).toBe(0);
      // Never through `/files`.
      await http(tokenA).get(`/files/${byOwner.file.id}`).expect(404);

      const removed = (
        await http(manager).post(`/capa/${action.id}/evidence/${byOwner.id}/archive`).expect(200)
      ).body as EvidenceBody;
      expect(removed.archivedAt).not.toBeNull();
      const again = await http(manager)
        .post(`/capa/${action.id}/evidence/${byOwner.id}/archive`)
        .expect(409);
      expect(again.body.details).toEqual({ reason: 'already_removed' });
      expect(
        (await auditOf(action.id)).map((event) => event.action).filter((a) => a.includes('evid')),
      ).toEqual([
        'capa.evidence_added',
        'capa.evidence_added',
        'capa.evidence_download_link_issued',
        'capa.evidence_removed',
      ]);
    });

    it('a retried upload under the same identifier adds the evidence once', async () => {
      const action = await started();
      const clientId = uuidv7();
      const content = pdf('retry');
      const first = (await attach(ownerToken, action.id, content, clientId).expect(201))
        .body as EvidenceBody;
      const second = (await attach(ownerToken, action.id, content, clientId).expect(201))
        .body as EvidenceBody;
      expect(second.id).toBe(first.id);
      expect((await evidenceOf(ownerToken, action.id)).items).toHaveLength(1);
      await attach(ownerToken, action.id, pdf('other'), clientId).expect(409);
    });

    it('is frozen once the action is completed (service and database)', async () => {
      const done = await completed('HIGH', true);
      const [piece] = (await evidenceOf(manager, done.id)).items;
      if (!piece) throw new Error('No evidence');
      expect(piece.canRemove).toBe(false);
      const added = await attach(ownerToken, done.id, pdf('late')).expect(409);
      expect(added.body.details).toEqual({ reason: 'not_editable' });
      await http(manager).post(`/capa/${done.id}/evidence/${piece.id}/archive`).expect(409);
      expect(
        await sqlState(() =>
          sqlA(
            'UPDATE capa_evidence SET archived_at = now(), archived_by = created_by WHERE id = $1',
            [piece.id],
          ),
        ),
      ).toBe('42501');
      expect(
        await sqlState(() => sqlA('DELETE FROM capa_evidence WHERE id = $1', [piece.id])),
      ).toBe('42501');
    });
  });

  // ------------------------------------------------------------ database

  describe('database', () => {
    it('refuses a move outside the table and a critical completion without evidence', async () => {
      const action = await created('CRITICAL');
      expect(
        await sqlState(() =>
          sqlA(
            "UPDATE capa_actions SET status = 'CLOSED', closed_at = now(), started_at = now(), completed_at = now() WHERE id = $1",
            [action.id],
          ),
        ),
      ).toBe('42501');
      await sqlA(
        "UPDATE capa_actions SET status = 'IN_PROGRESS', started_at = now() WHERE id = $1",
        [action.id],
      );
      expect(
        await sqlState(() =>
          sqlA("UPDATE capa_actions SET status = 'COMPLETED', completed_at = now() WHERE id = $1", [
            action.id,
          ]),
        ),
      ).toBe('42501');
    });
  });

  // ------------------------------------------------------------ CC-1 / CC-2 / scope

  describe('isolation and permissions', () => {
    let onS1: ActionBody;
    let onS1Piece: EvidenceBody;
    let onS2: ActionBody;
    let onS2Piece: EvidenceBody;

    beforeAll(async () => {
      onS1 = await started();
      onS1Piece = (await attach(ownerToken, onS1.id, pdf('cc-s1')).expect(201))
        .body as EvidenceBody;
      onS2 = await created('HIGH', id.S2, managerS2, ownerS2Account.userId);
      onS2Piece = (await attach(managerS2, onS2.id, pdf('cc-s2')).expect(201)).body as EvidenceBody;
    });

    const routes = (action: ActionBody, piece: EvidenceBody): EndpointCase[] => [
      { method: 'get', url: `${BASE}/${action.id}/evidence` },
      { method: 'post', url: `${BASE}/${action.id}/evidence/${piece.id}/archive` },
      { method: 'post', url: `${BASE}/${action.id}/evidence/${piece.id}/download-link` },
    ];

    it('CC-2: evidence routes need capa:read', async () => {
      const nobody = await tokenOf(await accountWith([]));
      for (const route of routes(onS1, onS1Piece)) {
        await expectPermissionRequired(app, route, nobody);
      }
      await server()
        .post(`${BASE}/${onS1.id}/evidence`)
        .attach('file', pdf('anonymous'), { filename: 'a.pdf' })
        .expect(401);
      const refused = await attach(nobody, onS1.id, pdf('nobody')).expect(403);
      expect(refused.body).toMatchObject({ code: 'FORBIDDEN' });
    });

    it('CC-1: a user of another tenant gets the answer of an unknown action', async () => {
      for (const route of routes(onS1, onS1Piece)) {
        await expectInvisibleAcrossTenants(
          app,
          route,
          route.url.replace(onS1.id, uuidv7()),
          tokenB,
        );
      }
      const foreign = await attach(tokenB, onS1.id, pdf('foreign')).expect(404);
      const unknown = await attach(tokenB, uuidv7(), pdf('foreign')).expect(404);
      expect({ ...foreign.body, requestId: undefined }).toEqual({
        ...unknown.body,
        requestId: undefined,
      });
      // Evidence of another action is unknown on this one.
      await http(tokenA)
        .post(`/capa/${onS2.id}/evidence/${onS1Piece.id}/download-link`)
        .expect(404);
    });

    it('scope: a holder of S1 neither sees nor adds evidence to an action of S2', async () => {
      for (const route of routes(onS2, onS2Piece)) {
        await expectInvisibleOutsideScope(
          app,
          route,
          route.url.replace(onS2.id, uuidv7()),
          manager,
        );
      }
      await attach(manager, onS2.id, pdf('scope')).expect(404);
      const move = await http(manager)
        .post(`/capa/${onS2.id}/transitions`, {
          action: 'cancel',
          version: onS2.version,
          reason: 'x',
        })
        .expect(404);
      expect(move.body).toMatchObject({ code: 'NOT_FOUND' });
    });
  });
});
