import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type DeviceSessionResponse, PERMISSIONS, utcToZonedLocal } from '@qhse/shared';
import {
  fetchTransport,
  MemorySyncStore,
  SyncEngine,
  type SyncHeaders,
  type SyncRequest,
  type SyncTransport,
  type TransportOutcome,
} from '@qhse/sync';
import type pg from 'pg';
import request from 'supertest';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { uuidv7 } from '../src/tenancy/index.js';
import { createTestApp, type TestApp } from './create-test-app.js';
import { type Account, addUser, openSession, seedAccount } from './support/auth.js';
import { createOwnerClient, resetDatabase } from './support/db.js';
import { asTenant } from './support/tenants.js';

const API = '/api/v1';
const ZONE = 'Africa/Brazzaville';
const SITE = { countryCode: 'CG', timeZone: ZONE, currencyCode: 'XAF' };
const pastLocal = () => utcToZonedLocal(new Date(Date.now() - 2 * 3_600_000), ZONE);

/**
 * A transport that cuts the connection once, before the request reaches the server or
 * after the server processed it (the answer is lost): what a field network does.
 */
class CuttingTransport implements SyncTransport {
  private cut: 'before' | 'after' | null = null;
  constructor(private readonly inner: SyncTransport) {}

  cutNext(when: 'before' | 'after'): void {
    this.cut = when;
  }

  async send(syncRequest: SyncRequest, headers: SyncHeaders): Promise<TransportOutcome> {
    const cut = this.cut;
    this.cut = null;
    if (cut === 'before') return { kind: 'unreachable', detail: 'cut before the server' };
    const outcome = await this.inner.send(syncRequest, headers);
    if (cut === 'after') return { kind: 'unreachable', detail: 'answer lost' };
    return outcome;
  }
}

interface ReceiptRow {
  event_key: string;
  outcome: string;
  http_status: number;
}

/**
 * The offline queue engine (lot P5-04, ADR 0012, § 6) against the real server: a field
 * device session, the HTTP transport of `@qhse/sync`, and a network that cuts before or
 * after the server processed a request.
 */
describe('Sync engine against the API (lot P5-04)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let alpha: Account;
  let reporter: Account;
  let session: DeviceSessionResponse;
  let baseUrl: string;
  let siteId: string;
  let eventType: string;
  let severity: string;

  const sql = <T extends pg.QueryResultRow>(text: string, values: unknown[] = []) =>
    asTenant(owner, alpha.tenantId, async () => (await owner.query<T>(text, values)).rows);
  const countOf = async (text: string, values: unknown[]) =>
    Number((await sql<{ n: string }>(text, values))[0]?.n);
  const incidents = (id: string) =>
    countOf('SELECT count(*) AS n FROM incidents WHERE id = $1', [id]);
  const auditOf = async (id: string) =>
    (
      await sql<{ action: string }>(
        'SELECT action FROM audit_events WHERE resource_id = $1 ORDER BY occurred_at, id',
        [id],
      )
    ).map((row) => row.action);
  const receiptsOf = (key: string) =>
    sql<ReceiptRow>(
      'SELECT event_key, outcome, http_status FROM sync_receipts WHERE event_key = $1 ORDER BY received_at, id',
      [key],
    );

  /** A fresh queue on the device, with a network that can be cut. */
  function device(): { engine: SyncEngine; network: CuttingTransport } {
    const network = new CuttingTransport(
      fetchTransport({
        baseUrl,
        deviceId: session.deviceId,
        accessToken: () => session.accessToken,
        fetch: (url, init) => fetch(url, init),
      }),
    );
    const engine = new SyncEngine({
      store: new MemorySyncStore(),
      transport: network,
      newId: uuidv7,
      localTime: () => '2026-12-20T09:15:00+01:00',
    });
    return { engine, network };
  }
  const creation = (id: string = uuidv7(), overrides: object = {}): SyncRequest => ({
    method: 'POST',
    path: '/incidents',
    body: {
      id,
      siteId,
      occurredAtLocal: pastLocal(),
      eventTypeId: eventType,
      severityId: severity,
      title: 'DÉMO Chute de plain-pied',
      description: 'DÉMO Un opérateur a glissé près de la pompe P-12.',
      ...overrides,
    },
  });
  const submission = (incidentId: string, version = 1): SyncRequest => ({
    method: 'POST',
    path: `/incidents/${incidentId}/transitions`,
    body: { action: 'submit', version },
  });

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    alpha = await seedAccount(owner, 'engine-alpha', { administrator: true });
    app = await createTestApp();
    await app.listen(0, '127.0.0.1');
    const { port } = (app.getHttpServer() as Server).address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${String(port)}${API}`;

    const admin = (await openSession(app, alpha)).accessToken;
    const http = (url: string, body: object) =>
      request(app.getHttpServer())
        .post(`${API}${url}`)
        .set('Authorization', `Bearer ${admin}`)
        .send(body);
    const companyId = (await http('/companies', { code: 'C1', name: 'DÉMO C1' }).expect(201)).body
      .id as string;
    siteId = (await http('/sites', { companyId, code: 'S1', name: 'DÉMO S1', ...SITE }).expect(201))
      .body.id as string;
    const classify = async (kind: string, code: string) =>
      (
        await http('/incident-classification/values', {
          kind,
          code,
          rank: 1,
          labels: { fr: `DÉMO ${code}`, en: `DEMO ${code}` },
        }).expect(201)
      ).body.id as string;
    eventType = await classify('EVENT_TYPE', 'NEAR_MISS');
    severity = await classify('SEVERITY', 'MINOR');

    reporter = await addUser(owner, alpha, 'field-reporter', {
      permissions: [PERMISSIONS.INCIDENT_READ, PERMISSIONS.INCIDENT_REPORT],
      scope: { type: 'site', id: siteId },
    });
    app.get(RateLimiter).reset();
    session = (
      await request(app.getHttpServer())
        .post(`${API}/auth/device/login`)
        .send({
          organization: reporter.organization,
          email: reporter.email,
          password: reporter.password,
          device: {
            id: uuidv7(),
            label: 'DÉMO Tablette',
            platform: 'ANDROID',
            appVersion: '0.1.0',
          },
        })
        .expect(200)
    ).body as DeviceSessionResponse;
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  it('a cut after the server processed the creation, then the resend: one incident, one audit entry', async () => {
    const { engine, network } = device();
    const incidentId = uuidv7();
    const event = await engine.add({ kind: 'incident.create', request: creation(incidentId) });

    network.cutNext('after');
    expect(await engine.run()).toMatchObject({ sent: 1, stopped: 'retry_later' });
    expect(await engine.event(event.id)).toMatchObject({ status: 'PENDING', attempts: 1 });
    // The server did act: the answer only was lost.
    expect(await incidents(incidentId)).toBe(1);

    expect(await engine.run({ ignoreDelay: true })).toMatchObject({
      sent: 1,
      synced: [event.id],
      stopped: 'idle',
    });
    const synced = await engine.event(event.id);
    expect(synced).toMatchObject({
      status: 'SYNCED',
      attempts: 2,
      result: { httpStatus: 201, replayed: true, body: { id: incidentId } },
    });
    expect(await incidents(incidentId)).toBe(1);
    expect(await auditOf(incidentId)).toEqual(['incident.created']);
    expect((await receiptsOf(event.id)).map((row) => row.outcome)).toEqual([
      'ACCEPTED',
      'REPLAYED',
    ]);
  });

  it('a cut before the server, then the resend: one incident, one audit entry', async () => {
    const { engine, network } = device();
    const incidentId = uuidv7();
    const event = await engine.add({ kind: 'incident.create', request: creation(incidentId) });

    network.cutNext('before');
    expect(await engine.run()).toMatchObject({ sent: 1, stopped: 'retry_later' });
    expect(await incidents(incidentId)).toBe(0);
    expect(await receiptsOf(event.id)).toEqual([]);

    expect(await engine.run({ ignoreDelay: true })).toMatchObject({ synced: [event.id] });
    expect(await engine.event(event.id)).toMatchObject({ result: { replayed: false } });
    expect(await incidents(incidentId)).toBe(1);
    expect(await auditOf(incidentId)).toEqual(['incident.created']);
    expect((await receiptsOf(event.id)).map((row) => row.outcome)).toEqual(['ACCEPTED']);
  });

  it('a transition waits for its record, and a lost answer on it is applied once', async () => {
    const { engine, network } = device();
    const incidentId = uuidv7();
    const create = await engine.add({ kind: 'incident.create', request: creation(incidentId) });
    const submit = await engine.add({
      kind: 'incident.submit',
      request: submission(incidentId),
      dependsOn: [create.id],
    });

    network.cutNext('before');
    await engine.run();
    // The creation got no answer: the submission did not overtake it.
    expect(await receiptsOf(submit.id)).toEqual([]);

    expect(await engine.run({ ignoreDelay: true })).toMatchObject({
      synced: [create.id, submit.id],
    });
    expect((await engine.event(create.id)).result?.body).toMatchObject({ version: 1 });

    expect(await auditOf(incidentId)).toEqual(['incident.created', 'incident.submitted']);

    // A transition whose answer is lost is resent and applied once.
    const third = uuidv7();
    const { engine: last, network: lossy } = device();
    const c3 = await last.add({ kind: 'incident.create', request: creation(third) });
    await last.run();
    const s3 = await last.add({
      kind: 'incident.submit',
      request: submission(third),
      dependsOn: [c3.id],
    });
    lossy.cutNext('after');
    expect(await last.run()).toMatchObject({ stopped: 'retry_later' });
    expect(await last.run({ ignoreDelay: true })).toMatchObject({ synced: [s3.id] });
    expect(await auditOf(third)).toEqual(['incident.created', 'incident.submitted']);
    expect((await receiptsOf(s3.id)).map((row) => row.outcome)).toEqual(['ACCEPTED', 'REPLAYED']);
  });

  it('a rejected record puts its transition in NEEDS_ATTENTION, which is never sent', async () => {
    const { engine } = device();
    const incidentId = uuidv7();
    // A site the reporter does not hold: refused by the route itself.
    const create = await engine.add({
      kind: 'incident.create',
      request: creation(incidentId, { siteId: uuidv7() }),
    });
    const submit = await engine.add({
      kind: 'incident.submit',
      request: submission(incidentId),
      dependsOn: [create.id],
    });
    const independent = uuidv7();
    const other = await engine.add({ kind: 'incident.create', request: creation(independent) });

    const report = await engine.run();
    expect(report).toMatchObject({ rejected: [create.id], synced: [other.id], stopped: 'idle' });
    const rejected = await engine.event(create.id);
    expect(rejected.status).toBe('REJECTED');
    expect(rejected.result?.httpStatus).toBeGreaterThanOrEqual(400);
    expect(rejected.result?.code).not.toBeNull();
    expect((await engine.event(submit.id)).status).toBe('NEEDS_ATTENTION');

    await engine.run({ ignoreDelay: true });
    expect(await receiptsOf(submit.id)).toEqual([]);
    expect((await receiptsOf(create.id)).map((row) => row.outcome)).toEqual(['REFUSED']);
    expect(await incidents(incidentId)).toBe(0);
    expect(await incidents(independent)).toBe(1);
  });

  it('a 409 becomes a conflict and is never sent again automatically', async () => {
    const { engine } = device();
    const incidentId = uuidv7();
    const create = await engine.add({ kind: 'incident.create', request: creation(incidentId) });
    await engine.run();
    // The device thinks the draft is at version 7: the server says it changed meanwhile.
    const stale = await engine.add({
      kind: 'incident.submit',
      request: submission(incidentId, 7),
      dependsOn: [create.id],
    });
    expect(await engine.run()).toMatchObject({ conflicts: [stale.id] });
    expect(await engine.event(stale.id)).toMatchObject({
      status: 'CONFLICT',
      result: { httpStatus: 409 },
    });

    for (let n = 0; n < 3; n += 1) await engine.run({ ignoreDelay: true });
    expect((await receiptsOf(stale.id)).map((row) => row.outcome)).toEqual(['CONFLICT']);
    expect(await auditOf(incidentId)).toEqual(['incident.created']);

    // A person decides: the entry is applied again on the current version, as a new event.
    const again = await engine.supersede(stale.id, {
      kind: 'incident.submit',
      request: submission(incidentId, 1),
      dependsOn: [create.id],
    });
    expect(await engine.run()).toMatchObject({ synced: [again.id] });
    expect(await auditOf(incidentId)).toEqual(['incident.created', 'incident.submitted']);
  });
});
