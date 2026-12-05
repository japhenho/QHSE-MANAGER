import { EXPORT_LABELS, PERMISSIONS, type PermissionKey, utcToZonedLocal } from '@qhse/shared';
import type pg from 'pg';
import request from 'supertest';
import { hashPassword } from '../src/auth/password.service.js';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { PDF_LABELS, type PdfDocumentKind } from '../src/pdf/pdf-labels.js';
import { uuidv7 } from '../src/tenancy/index.js';
import { seedDemo } from '../src/tenancy/provisioning/seed-demo.js';
import { createTestApp, type TestApp } from './create-test-app.js';
import { type Account, addUser, openSession } from './support/auth.js';
import { createOwnerClient, resetDatabase } from './support/db.js';
import {
  expectInvisibleAcrossTenants,
  expectInvisibleOutsideScope,
  expectPermissionRequired,
} from './support/endpoint-contract.js';
import { pdfText } from './support/pdf-text.js';
import { asTenant } from './support/tenants.js';

/** Demonstration password of the seeded accounts (test data, not a secret). */
const DEMO_PASSWORD = 'demo-password-pdf';
const P = PERMISSIONS;
const PATHS: Record<PdfDocumentKind, string> = {
  incident: '/incidents',
  investigation: '/investigations',
  capa: '/capa',
};
const KINDS: readonly PdfDocumentKind[] = ['incident', 'investigation', 'capa'];

/** Reads a binary answer whole, whatever its media type. */
function binary(res: request.Response, done: (error: Error | null, body: Buffer) => void): void {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => {
    done(null, Buffer.concat(chunks));
  });
}

interface Record_ {
  id: string;
  number: string;
  status: string;
  version: number;
}

/**
 * Printed records of an incident, an investigation and an action (lot P2-16), on
 * demonstration tenants and a tenant of real data: who may print, what the PDF says
 * (number, status at the instant, author, zone, language, demonstration notice), audit.
 */
describe('PDF records (lot P2-16)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let tenantA: Pick<Account, 'organization' | 'tenantId'>;
  const site = {} as Record<'S1' | 'S2', string>;
  /** One record of each kind, on S1 of tenant A. */
  const record = {} as Record<PdfDocumentKind, Record_>;
  /** Same on the tenant of real data (its name does not begin with « DÉMO »). */
  const realRecord = {} as Record<PdfDocumentKind, Record_>;
  let qhseA: string;
  let qhseAEmail: string;
  let qhseB: string;
  let qhseReal: string;
  /** A signed-in user of A who holds no role. */
  let nobody: string;
  /** Reads incidents and actions on S2 only. */
  let readerS2: string;
  /** Reads incidents and actions on S1 only. */
  let readerS1: string;

  const server = () => request(app.getHttpServer());
  const get = (token: string, url: string) =>
    server().get(`/api/v1${url}`).set('Authorization', `Bearer ${token}`);
  const pdfUrl = (kind: PdfDocumentKind, id: string, locale?: string) =>
    `${PATHS[kind]}/${id}/pdf${locale === undefined ? '' : `?locale=${locale}`}`;
  const pdfOf = async (token: string, kind: PdfDocumentKind, id: string, locale?: string) => {
    const res = await get(token, pdfUrl(kind, id, locale))
      .buffer(true)
      .parse(binary)
      .expect(200);
    return { res, ...(await pdfText(new Uint8Array(res.body as Buffer))) };
  };

  async function tokenOf(organization: string, email: string) {
    app.get(RateLimiter).reset();
    const res = await server()
      .post('/api/v1/auth/login')
      .send({ organization, email, password: DEMO_PASSWORD })
      .expect(200);
    return (res.body as { accessToken: string }).accessToken;
  }
  let counter = 0;
  async function tokenWith(
    permissions?: readonly PermissionKey[],
    scope?: { type: 'site'; id: string },
  ): Promise<string> {
    counter += 1;
    const account = await addUser(owner, tenantA, `pdf-user${String(counter)}`, {
      permissions,
      scope,
    });
    app.get(RateLimiter).reset();
    return (await openSession(app, account)).accessToken;
  }

  /** The first incident and action of S1, and an investigation opened on an incident of S1. */
  async function recordsOf(token: string, sites: Record<'S1' | 'S2', string>) {
    const out = {} as Record<PdfDocumentKind, Record_>;
    const api = (method: 'post' | 'put', url: string, body: object) =>
      server()[method](`/api/v1${url}`).set('Authorization', `Bearer ${token}`).send(body);
    const incidents = (await get(token, `/incidents?siteId=${sites.S1}&pageSize=100`).expect(200))
      .body as { items: Record_[] };
    const [first] = incidents.items;
    if (!first) throw new Error('The demonstration has an incident on S1');
    out.incident = first;
    const capa = (await get(token, `/capa?siteId=${sites.S1}`).expect(200)).body as {
      items: Record_[];
    };
    if (!capa.items[0]) throw new Error('The demonstration has an action on S1');
    out.capa = capa.items[0];

    // An incident of S1 declared, qualified and put under investigation, then investigated.
    type Incident = Record_ & {
      eventType: { id: string };
      severity: { id: string };
      siteTimeZone: string;
    };
    const model = (await get(token, `/incidents/${first.id}`).expect(200)).body as Incident;
    let incident = (
      await api('post', '/incidents', {
        siteId: sites.S1,
        occurredAtLocal: utcToZonedLocal(new Date(Date.now() - 3_600_000), model.siteTimeZone),
        eventTypeId: model.eventType.id,
        severityId: model.severity.id,
        title: 'DÉMO Fuite au dépotage',
        description: 'DÉMO Hydrocarbure répandu sur la dalle de dépotage.',
      }).expect(201)
    ).body as Incident;
    const act = async (action: string) => {
      incident = (
        await api('post', `/incidents/${incident.id}/transitions`, {
          action,
          version: incident.version,
        }).expect(200)
      ).body as Incident;
    };
    await act('submit');
    await act('review');
    incident = (
      await api('put', `/incidents/${incident.id}/qualification`, {
        version: incident.version,
        eventTypeId: incident.eventType.id,
        actualSeverityId: incident.severity.id,
        potentialSeverityId: incident.severity.id,
      }).expect(200)
    ).body as Incident;
    await act('investigate');
    const me = ((await get(token, '/auth/me').expect(200)).body as { user: { id: string } }).user;
    out.investigation = (
      await api('post', '/investigations', { incidentId: incident.id, leadId: me.id }).expect(201)
    ).body as Record_;
    return out;
  }

  async function sitesOf(tenantId: string): Promise<Record<'S1' | 'S2', string>> {
    const sites = {} as Record<'S1' | 'S2', string>;
    const rows = await asTenant(
      owner,
      tenantId,
      async () =>
        (await owner.query<{ id: string; code: string }>('SELECT id, code FROM sites')).rows,
    );
    for (const row of rows) {
      if (row.code === 'DEMO-S1') sites.S1 = row.id;
      if (row.code === 'DEMO-S2') sites.S2 = row.id;
    }
    return sites;
  }

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    const seed = (slug: string) =>
      seedDemo(owner, { slug, password: DEMO_PASSWORD, nodeEnv: 'test' }, hashPassword);
    const seededA = await seed('demo-a');
    await seed('demo-b');
    // A tenant of real data: the same records, under a name that is not a demonstration.
    const seededReal = await seed('real');
    await owner.query('UPDATE tenants SET name = $1 WHERE id = $2', [
      'Entreprise réelle',
      seededReal.tenant.id,
    ]);
    tenantA = { organization: 'demo-a', tenantId: seededA.tenant.id };
    Object.assign(site, await sitesOf(seededA.tenant.id));

    app = await createTestApp();
    qhseAEmail = 'qhse@demo-a.example.test';
    qhseA = await tokenOf('demo-a', qhseAEmail);
    qhseB = await tokenOf('demo-b', 'qhse@demo-b.example.test');
    qhseReal = await tokenOf('real', 'qhse@real.example.test');
    Object.assign(record, await recordsOf(qhseA, site));
    Object.assign(realRecord, await recordsOf(qhseReal, await sitesOf(seededReal.tenant.id)));

    nobody = await tokenWith();
    const reads = [P.INCIDENT_READ, P.CAPA_READ];
    readerS2 = await tokenWith(reads, { type: 'site', id: site.S2 });
    readerS1 = await tokenWith(reads, { type: 'site', id: site.S1 });
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  // ------------------------------------------------------------------ CC-2

  it('CC-2: the PDF of a record needs a session, then the right to read the record', async () => {
    for (const kind of ['incident', 'capa'] as const) {
      await expectPermissionRequired(
        app,
        { method: 'get', url: `/api/v1${pdfUrl(kind, record[kind].id)}` },
        nobody,
      );
    }
    // An investigation is shown to its team outside any role (lot P2-05): without a
    // session 401; signed in, neither on its site nor on its team, the answer of an
    // unknown investigation.
    const url = `/api/v1${pdfUrl('investigation', record.investigation.id)}`;
    const anonymous = await server().get(url).expect(401);
    expect(anonymous.body).toMatchObject({ code: 'UNAUTHENTICATED' });
    await expectInvisibleOutsideScope(
      app,
      { method: 'get', url },
      `/api/v1${pdfUrl('investigation', uuidv7())}`,
      nobody,
    );
  });

  // ------------------------------------------------------------------ CC-1

  it('CC-1: a user of another tenant gets the answer of an unknown record', async () => {
    for (const kind of KINDS) {
      await expectInvisibleAcrossTenants(
        app,
        { method: 'get', url: `/api/v1${pdfUrl(kind, record[kind].id)}` },
        `/api/v1${pdfUrl(kind, uuidv7())}`,
        qhseB,
      );
    }
  });

  // ------------------------------------------------------------------ scope

  it('scope: a reader of S2 only gets the answer of an unknown record on S1', async () => {
    for (const kind of KINDS) {
      await expectInvisibleOutsideScope(
        app,
        { method: 'get', url: `/api/v1${pdfUrl(kind, record[kind].id)}` },
        `/api/v1${pdfUrl(kind, uuidv7())}`,
        readerS2,
      );
      // The same reader on S1 prints it.
      await get(readerS1, pdfUrl(kind, record[kind].id)).expect(200);
    }
  });

  // ------------------------------------------------------------------ content

  it('prints the number, the status at this instant, the author, the zone and the notice', async () => {
    const fr = PDF_LABELS.fr;
    const statuses: Record<PdfDocumentKind, Record<string, string>> = {
      incident: EXPORT_LABELS.fr.incidentStatuses,
      investigation: fr.investigation.statuses,
      capa: EXPORT_LABELS.fr.capaStatuses,
    };
    for (const kind of KINDS) {
      const current = (await get(qhseA, `${PATHS[kind]}/${record[kind].id}`).expect(200))
        .body as Record_;
      const { res, pages, text, info } = await pdfOf(qhseA, kind, record[kind].id);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['content-disposition']).toBe(
        `attachment; filename="${fr.files[kind]}-${current.number}.pdf"`,
      );
      expect(info['Title']).toBe(`${fr.titles[kind]} ${current.number}`);
      expect(text).toContain(fr.titles[kind]);
      expect(text).toContain(current.number);
      expect(text).toContain(`Statut : ${statuses[kind][current.status] ?? ''}`);
      expect(text).toContain(qhseAEmail);
      // The demonstration sites are in Africa/Douala: every instant shows its offset.
      expect(text).toMatch(/UTC\+1/);
      for (const page of pages) expect(page).toContain(fr.frame.demo);
      expect(text).not.toMatch(/certifi|garanti|conformité/i);
    }
  });

  it('writes the record in the language asked, accents of the data included', async () => {
    const en = PDF_LABELS.en;
    for (const kind of KINDS) {
      const { res, text, pages } = await pdfOf(qhseA, kind, record[kind].id, 'en');
      expect(res.headers['content-disposition']).toContain(`filename="${en.files[kind]}-`);
      expect(text).toContain(en.titles[kind]);
      expect(text).toContain('Status: ');
      expect(text).toContain(en.frame.history);
      for (const page of pages) expect(page).toContain(en.frame.demo);
    }
    // The demonstration data is French, accents included: they read back as written.
    const incident = (await get(qhseA, `/incidents/${record.incident.id}`).expect(200)).body as {
      title: string;
    };
    expect(incident.title).toMatch(/[À-ÿ]/);
    const { text } = await pdfOf(qhseA, 'incident', record.incident.id);
    expect(text.replace(/\s+/g, ' ')).toContain(incident.title);
  });

  it('prints no demonstration notice for a tenant of real data', async () => {
    for (const kind of KINDS) {
      const { text } = await pdfOf(qhseReal, kind, realRecord[kind].id);
      expect(text).toContain(realRecord[kind].number);
      expect(text).not.toContain('DÉMO —');
      expect(text).not.toContain(PDF_LABELS.fr.frame.demo);
    }
  });

  it('audits each generation, which then appears in the history of the record', async () => {
    for (const kind of KINDS) {
      await pdfOf(qhseA, kind, record[kind].id, 'en');
      const history = (await get(qhseA, `${PATHS[kind]}/${record[kind].id}/history`).expect(200))
        .body as { action: string; actorEmail: string | null }[];
      expect(history.at(-1)).toMatchObject({
        action: `${kind}.pdf_generated`,
        actorEmail: qhseAEmail,
      });
      const rows = await asTenant(
        owner,
        tenantA.tenantId,
        async () =>
          (
            await owner.query<{ metadata: unknown }>(
              `SELECT metadata FROM audit_events
                WHERE action = $1 AND resource_id = $2 ORDER BY occurred_at DESC LIMIT 1`,
              [`${kind}.pdf_generated`, record[kind].id],
            )
          ).rows,
      );
      expect(rows[0]?.metadata).toEqual({ locale: 'en' });
      // The next PDF lists the previous generation in its history.
      const { text } = await pdfOf(qhseA, kind, record[kind].id);
      expect(text).toContain(PDF_LABELS.fr[kind].history['pdf_generated']);
    }
  });

  it('refuses a language it does not write, and audits nothing then', async () => {
    const before = (await get(qhseA, `/incidents/${record.incident.id}/history`).expect(200))
      .body as unknown[];
    const res = await get(qhseA, pdfUrl('incident', record.incident.id, 'de')).expect(400);
    expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    const after = (await get(qhseA, `/incidents/${record.incident.id}/history`).expect(200))
      .body as unknown[];
    expect(after).toHaveLength(before.length);
  });
});
