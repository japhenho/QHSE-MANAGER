import { EXPORT_LABELS, type ExportList, PERMISSIONS, type PermissionKey } from '@qhse/shared';
import { strFromU8, unzipSync } from 'fflate';
import type pg from 'pg';
import request from 'supertest';
import { hashPassword } from '../src/auth/password.service.js';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { seedDemo } from '../src/tenancy/provisioning/seed-demo.js';
import { createTestApp, type TestApp } from './create-test-app.js';
import { type Account, addUser, grantPermissions, openSession } from './support/auth.js';
import { createOwnerClient, resetDatabase } from './support/db.js';
import { expectPermissionRequired } from './support/endpoint-contract.js';
import { asTenant } from './support/tenants.js';

/** Demonstration password of the seeded accounts (test data, not a secret). */
const DEMO_PASSWORD = 'demo-password-exports';
const P = PERMISSIONS;
const DOMAIN: Record<ExportList, string> = {
  incidents: 'incident',
  capa: 'capa',
  risks: 'risk',
  inspections: 'inspection',
  syncReceipts: 'sync_log',
};

interface ListSpec {
  list: ExportList;
  /** Path of the list, without `/api/v1`. */
  path: string;
  read: PermissionKey;
  exportPermission: PermissionKey;
  /** Extra filters of the list valid on any tenant. */
  filters: Record<string, string>;
  /** A filter of the list that keeps only some rows of the demonstration. */
  narrow: (sites: Record<'S1' | 'S2', string>) => Record<string, string>;
}

/** The site of a list item, whichever way the list writes it. */
const siteOf = (item: { siteId?: string; site?: { id: string } }) => item.siteId ?? item.site?.id;

const LISTS: readonly ListSpec[] = [
  {
    list: 'incidents',
    path: '/incidents',
    read: P.INCIDENT_READ,
    exportPermission: P.INCIDENT_EXPORT,
    narrow: (sites) => ({ siteId: sites.S2 }),
    filters: { sort: 'number', order: 'asc' },
  },
  {
    list: 'capa',
    path: '/capa',
    read: P.CAPA_READ,
    exportPermission: P.CAPA_EXPORT,
    narrow: (sites) => ({ siteId: sites.S2 }),
    filters: {},
  },
  {
    list: 'risks',
    path: '/risks',
    read: P.RISK_READ,
    exportPermission: P.RISK_EXPORT,
    narrow: (sites) => ({ siteId: sites.S2 }),
    filters: {},
  },
  {
    list: 'inspections',
    path: '/inspections',
    read: P.INSPECTION_READ,
    exportPermission: P.INSPECTION_EXPORT,
    narrow: () => ({ status: 'PLANNED' }),
    filters: {},
  },
];

/** The rows of a CSV export (BOM dropped, separator `;`, no quoted line break in the demo). */
function csvRows(text: string): string[][] {
  return text
    .replace(/^\uFEFF/, '')
    .split('\r\n')
    .filter((line) => line !== '')
    .map((line) => line.split(';'));
}

/** Reads a binary answer whole, whatever its media type. */
function binary(res: request.Response, done: (error: Error | null, body: Buffer) => void): void {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => {
    done(null, Buffer.concat(chunks));
  });
}

/**
 * Exports of the four lists as CSV and XLSX (lot P2-15), on two demonstration tenants:
 * same rows as the list, export permission apart from reading, scope, other tenant,
 * neutralized formulas, headers in the caller's language, zone of the instants, audit.
 */
describe('Exports (lot P2-15)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let tenantA: Pick<Account, 'organization' | 'tenantId'>;
  const site = {} as Record<'S1' | 'S2', string>;
  /** Manager QHSE of A: reads and exports every list on the whole tenant. */
  let qhseA: string;
  let qhseB: string;
  /** Reads every list of A on the whole tenant, exports nothing. */
  let reader: string;
  /** Reads every list of A on the whole tenant, exports on S1 only. */
  let exporterS1: string;
  let exporterS1Id: string;

  const server = () => request(app.getHttpServer());
  const get = (token: string, url: string) =>
    server().get(`/api/v1${url}`).set('Authorization', `Bearer ${token}`);
  const query = (params: Record<string, string>) => new URLSearchParams(params).toString();
  const exportUrl = (spec: ListSpec, params: Record<string, string>) =>
    `${spec.path}/export?${query({ ...spec.filters, ...params })}`;
  const csvOf = async (token: string, spec: ListSpec, params: Record<string, string> = {}) => {
    const res = await get(token, exportUrl(spec, { format: 'csv', ...params })).expect(200);
    return csvRows(res.text);
  };
  /** Numbers of every page of the list, in its order. */
  async function listedNumbers(token: string, spec: ListSpec): Promise<string[]> {
    const numbers: string[] = [];
    for (let page = 1; ; page += 1) {
      const body = (
        await get(
          token,
          `${spec.path}?${query({ ...spec.filters, page: String(page), pageSize: '2' })}`,
        ).expect(200)
      ).body as { items: { number: string }[]; total: number };
      numbers.push(...body.items.map((item) => item.number));
      if (numbers.length >= body.total || body.items.length === 0) return numbers;
    }
  }

  async function tokenOf(organization: string, email: string, password = DEMO_PASSWORD) {
    app.get(RateLimiter).reset();
    const res = await server()
      .post('/api/v1/auth/login')
      .send({ organization, email, password })
      .expect(200);
    return (res.body as { accessToken: string }).accessToken;
  }
  let counter = 0;
  async function accountWith(
    permissions: readonly PermissionKey[],
    scope?: { type: 'site'; id: string },
  ): Promise<Account> {
    counter += 1;
    return addUser(owner, tenantA, `export-user${String(counter)}`, { permissions, scope });
  }
  const tokenOfAccount = async (account: Account) => {
    app.get(RateLimiter).reset();
    return (await openSession(app, account)).accessToken;
  };
  const sqlA = <T extends pg.QueryResultRow>(sql: string, values: unknown[] = []) =>
    asTenant(owner, tenantA.tenantId, async () => (await owner.query<T>(sql, values)).rows);

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    const seededA = await seedDemo(
      owner,
      { slug: 'demo-a', password: DEMO_PASSWORD, nodeEnv: 'test' },
      hashPassword,
    );
    await seedDemo(
      owner,
      { slug: 'demo-b', password: DEMO_PASSWORD, nodeEnv: 'test' },
      hashPassword,
    );
    tenantA = { organization: 'demo-a', tenantId: seededA.tenant.id };
    for (const row of await sqlA<{ id: string; code: string }>('SELECT id, code FROM sites')) {
      if (row.code === 'DEMO-S1') site.S1 = row.id;
      if (row.code === 'DEMO-S2') site.S2 = row.id;
    }

    app = await createTestApp();
    qhseA = await tokenOf('demo-a', 'qhse@demo-a.example.test');
    qhseB = await tokenOf('demo-b', 'qhse@demo-b.example.test');
    // An action of S2 (the demonstration has its actions on S1), titled with a would-be
    // formula: it must reach the file as text.
    const me = ((await get(qhseA, '/auth/me').expect(200)).body as { user: { id: string } }).user;
    await server()
      .post('/api/v1/capa')
      .set('Authorization', `Bearer ${qhseA}`)
      .send({
        type: 'CORRECTIVE',
        priority: 'LOW',
        title: '=HYPERLINK("http://example.test")',
        siteId: site.S2,
        ownerId: me.id,
        dueDate: '2027-01-15',
      })
      .expect(201);
    const reads = LISTS.map((spec) => spec.read);
    reader = await tokenOfAccount(await accountWith(reads));
    const scoped = await accountWith(reads);
    await grantPermissions(
      owner,
      scoped,
      LISTS.map((spec) => spec.exportPermission),
      { type: 'site', id: site.S1 },
    );
    exporterS1 = await tokenOfAccount(scoped);
    exporterS1Id = scoped.userId;
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  // ------------------------------------------------------------------ CC-2

  it('CC-2: export routes need the export permission of their list, reading is not enough', async () => {
    for (const spec of LISTS) {
      await expectPermissionRequired(
        app,
        { method: 'get', url: `/api/v1${exportUrl(spec, { format: 'csv' })}` },
        reader,
      );
    }
  });

  // ------------------------------------------------------------------ CC-1

  it('CC-1: the export of another tenant holds none of the rows of tenant A', async () => {
    for (const spec of LISTS) {
      const numbersA = await listedNumbers(qhseA, spec);
      expect([spec.list, numbersA.length > 0]).toEqual([spec.list, true]);
      const idsA = (
        await get(qhseA, `${spec.path}?${query({ ...spec.filters, pageSize: '100' })}`).expect(200)
      ).body as { items: { id: string }[] };
      const res = await get(qhseB, exportUrl(spec, { format: 'csv' })).expect(200);
      for (const item of idsA.items) expect(res.text).not.toContain(item.id);
      // Both tenants number alike: B's file holds B's rows, the very ones B lists.
      expect(
        csvRows(res.text)
          .slice(1)
          .map((row) => row[0]),
      ).toEqual(await listedNumbers(qhseB, spec));
      expect(res.text).not.toContain('demo-a');
    }
  });

  // ------------------------------------------------------------------ scope

  it('scope: a holder of the export on S1 only exports the rows of S1, while reading all', async () => {
    for (const spec of LISTS) {
      const all = (
        await get(exporterS1, `${spec.path}?${query({ ...spec.filters, pageSize: '100' })}`).expect(
          200,
        )
      ).body as { items: ({ number: string } & Parameters<typeof siteOf>[0])[] };
      const onS1 = all.items.filter((item) => siteOf(item) === site.S1).map((item) => item.number);
      expect([spec.list, all.items.some((item) => siteOf(item) === site.S2)]).toEqual([
        spec.list,
        true,
      ]);
      const rows = await csvOf(exporterS1, spec);
      expect([spec.list, rows.slice(1).map((row) => row[0])]).toEqual([spec.list, onS1]);
    }
  });

  // ------------------------------------------------------------------ content

  it('holds exactly the rows of the list with the same filters, in the same order', async () => {
    for (const spec of LISTS) {
      const listed = await listedNumbers(qhseA, spec);
      const rows = await csvOf(qhseA, spec, { page: '2', pageSize: '1' });
      expect([spec.list, rows.slice(1).map((row) => row[0])]).toEqual([spec.list, listed]);
      // A filter narrows the file as it narrows the list.
      const narrow = spec.narrow(site);
      const filtered = await csvOf(qhseA, spec, narrow);
      const listedNarrow = (
        await get(
          qhseA,
          `${spec.path}?${query({ ...spec.filters, ...narrow, pageSize: '100' })}`,
        ).expect(200)
      ).body as { items: { number: string }[] };
      expect([
        spec.list,
        listedNarrow.items.length > 0,
        listedNarrow.items.length < listed.length,
      ]).toEqual([spec.list, true, true]);
      expect([spec.list, filtered.slice(1).map((row) => row[0])]).toEqual([
        spec.list,
        listedNarrow.items.map((item) => item.number),
      ]);
    }
  });

  it('writes headers and values in the language asked, instants with their zone', async () => {
    const incidents = LISTS[0] as ListSpec;
    const fr = await csvOf(qhseA, incidents);
    const en = await csvOf(qhseA, incidents, { locale: 'en' });
    expect(fr[0]).toEqual(Object.values(EXPORT_LABELS.fr.headers.incidents));
    expect(en[0]).toEqual(Object.values(EXPORT_LABELS.en.headers.incidents));
    const occurredAt = en[0]?.indexOf('Occurred at') ?? -1;
    for (const row of en.slice(1)) expect(row[occurredAt]).toMatch(/ GMT\+1$|UTC\+1$/);
    const statuses = Object.values(EXPORT_LABELS.en.incidentStatuses);
    for (const row of en.slice(1)) expect(statuses).toContain(row[1]);
  });

  it('names the file after the list, the day and the format', async () => {
    const capa = LISTS[1] as ListSpec;
    const csv = await get(qhseA, exportUrl(capa, { format: 'csv', locale: 'en' }))
      .set('Origin', 'http://localhost:5173')
      .expect(200);
    // The web application, on another origin, must be allowed to read the name.
    expect(csv.headers['access-control-expose-headers']).toContain('Content-Disposition');
    expect(csv.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(csv.headers['content-disposition']).toMatch(
      /^attachment; filename="actions-\d{4}-\d{2}-\d{2}\.csv"$/,
    );
  });

  it('neutralizes a would-be formula in CSV and XLSX', async () => {
    const capa = LISTS[1] as ListSpec;
    const csv = await get(qhseA, exportUrl(capa, { format: 'csv' })).expect(200);
    expect(csv.text).toContain('"\'=HYPERLINK(""http://example.test"")"');
    expect(csv.text).not.toMatch(/(^|;)"?=HYPERLINK/m);

    const xlsx = await get(qhseA, exportUrl(capa, { format: 'xlsx' }))
      .buffer(true)
      .parse(binary)
      .expect(200);
    expect(xlsx.headers['content-type']).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(xlsx.headers['content-disposition']).toMatch(/filename="actions-.*\.xlsx"$/);
    const parts = unzipSync(new Uint8Array(xlsx.body as Buffer));
    const sheet = strFromU8(parts['xl/worksheets/sheet1.xml'] ?? new Uint8Array());
    expect(sheet).toContain("'=HYPERLINK(&quot;http://example.test&quot;)");
    expect(sheet).not.toContain('<f>');
    const rows = sheet.match(/<row /g) ?? [];
    expect(rows.length).toBe((await listedNumbers(qhseA, capa)).length + 1);
  });

  // ------------------------------------------------------------------ audit

  it('audits every export: who, which list, the filters, the format, the row count', async () => {
    const before = await sqlA<{ count: string }>(
      `SELECT count(*) FROM audit_events WHERE action LIKE '%.exported'`,
    );
    for (const spec of LISTS) {
      const rows = await csvOf(exporterS1, spec, { ...spec.narrow(site), locale: 'en' });
      const [event] = await sqlA<{ actor_user_id: string; metadata: Record<string, unknown> }>(
        `SELECT actor_user_id, metadata FROM audit_events
         WHERE action = $1 AND actor_user_id = $2 ORDER BY occurred_at DESC, id DESC LIMIT 1`,
        [`${DOMAIN[spec.list]}.exported`, exporterS1Id],
      );
      expect(event?.metadata).toMatchObject({
        format: 'csv',
        locale: 'en',
        rows: rows.length - 1,
        filters: spec.narrow(site),
      });
      expect(event?.metadata.filters).not.toHaveProperty('page');
    }
    const after = await sqlA<{ count: string }>(
      `SELECT count(*) FROM audit_events WHERE action LIKE '%.exported'`,
    );
    expect(Number(after[0]?.count) - Number(before[0]?.count)).toBe(LISTS.length);
  });

  it('refuses an unknown format or language', async () => {
    const spec = LISTS[0] as ListSpec;
    await get(qhseA, exportUrl(spec, { format: 'pdf' })).expect(400);
    await get(qhseA, exportUrl(spec, { format: 'csv', locale: 'de' })).expect(400);
    await get(qhseA, `${spec.path}/export`).expect(400);
  });
});
