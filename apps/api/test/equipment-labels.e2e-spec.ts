import { randomBytes } from 'node:crypto';
import {
  EQUIPMENT_LABEL_PATTERN,
  type EquipmentCategoryView,
  type EquipmentHistoryEntry,
  type EquipmentLabelTarget,
  type EquipmentView,
  PERMISSIONS,
  type PermissionKey,
} from '@qhse/shared';
import type pg from 'pg';
import request from 'supertest';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { uuidv7 } from '../src/tenancy/index.js';
import { createTestApp, type TestApp } from './create-test-app.js';
import {
  type Account,
  addUser,
  grantPermissions,
  openSession,
  seedAccount,
} from './support/auth.js';
import { createOwnerClient, resetDatabase } from './support/db.js';
import {
  type EndpointCase,
  expectInvisibleAcrossTenants,
  expectInvisibleOutsideScope,
  expectPermissionRequired,
} from './support/endpoint-contract.js';
import { pdfText } from './support/pdf-text.js';
import { asTenant, sqlState } from './support/tenants.js';

const P = PERMISSIONS;
const READ = P.EQUIPMENT_READ;
const MANAGE = P.EQUIPMENT_MANAGE;
const API = '/api/v1';
const randomLabel = () => randomBytes(16).toString('base64url');
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/** Labels of equipment (lot P4-04). Tenant A: C1 ── S1, S2; B: CB ── SB. */
describe('Equipment labels (lot P4-04)', () => {
  let app: TestApp;
  let owner: pg.Client;
  let adminA: Account;
  let tokenA: string;
  let tokenB: string;
  const id = {} as Record<'C1' | 'S1' | 'S2' | 'CB' | 'SB', string>;
  let category: EquipmentCategoryView;
  /** Reads and manages the equipment of S1. */
  let managerS1: string;
  /** Reads the equipment of S1. */
  let readerS1: string;
  /** Holds nothing. */
  let nobody: string;
  /** Reads and manages the equipment of S2 only. */
  let managerS2: string;

  const server = () => request(app.getHttpServer());
  const http = (token: string) => {
    const auth = { Authorization: `Bearer ${token}` };
    return {
      get: (url: string) => server().get(`${API}${url}`).set(auth),
      post: (url: string, body: object = {}) => server().post(`${API}${url}`).set(auth).send(body),
    };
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
  ): Promise<Account> {
    counter += 1;
    return addUser(owner, adminA, `label-user${String(counter)}`, { permissions, scope });
  }
  let named = 0;
  async function registered(siteId = id.S1): Promise<EquipmentView> {
    named += 1;
    const token = siteId === id.S1 ? managerS1 : managerS2;
    return (
      await http(token)
        .post('/equipment', {
          siteId,
          categoryId: category.id,
          name: `DÉMO Extincteur ${String(named)}`,
          criticality: 'CRITICAL',
        })
        .expect(201)
    ).body as EquipmentView;
  }
  const resolve = (token: string, label: string) => http(token).get(`/equipment-labels/${label}`);
  const sheet = (token: string, ids: readonly string[], locale = 'fr') =>
    http(token)
      .get(`/equipment-labels/sheet?ids=${ids.join(',')}&locale=${locale}`)
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      });

  beforeAll(async () => {
    await resetDatabase();
    owner = createOwnerClient();
    await owner.connect();
    adminA = await seedAccount(owner, 'labels-alpha', { administrator: true });
    const adminB = await seedAccount(owner, 'labels-bravo', { administrator: true });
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
    category = (
      await http(tokenA)
        .post('/equipment-categories', {
          code: 'EXTINGUISHER',
          labels: { fr: 'DÉMO Extincteur', en: 'DEMO Extinguisher' },
          measuringInstrument: false,
        })
        .expect(201)
    ).body as EquipmentCategoryView;

    const s1 = { type: 'site', id: id.S1 } as const;
    const s2 = { type: 'site', id: id.S2 } as const;
    managerS1 = await tokenOf(await accountWith([READ, MANAGE], s1));
    readerS1 = await tokenOf(await accountWith([READ], s1));
    nobody = await tokenOf(await accountWith([]));
    managerS2 = await tokenOf(await accountWith([READ, MANAGE], s2));
  });

  afterAll(async () => {
    await app.close();
    await owner.end();
  });

  // ---------------------------------------------------------- access contract

  /** One of each route about one piece of equipment, and the same with unknown values. */
  async function routesOn(siteId: string): Promise<{ route: EndpointCase; unknown: string }[]> {
    const equipment = await registered(siteId);
    const labels = `${API}/equipment-labels`;
    const replaceIds = (url: string) => url.replace(UUID, () => uuidv7());
    const regenerate = `${API}/equipment/${equipment.id}/label`;
    const print = `${labels}/sheet?ids=${equipment.id}`;
    return [
      {
        route: { method: 'get', url: `${labels}/${equipment.label}` },
        unknown: `${labels}/${randomLabel()}`,
      },
      { route: { method: 'get', url: print }, unknown: replaceIds(print) },
      {
        route: {
          method: 'post',
          url: regenerate,
          body: { version: equipment.version, reason: 'Étiquette illisible' },
        },
        unknown: replaceIds(regenerate),
      },
    ];
  }

  it('CC-2: label routes need equipment read or manage permissions', async () => {
    const routes = await routesOn(id.S1);
    for (const { route } of routes) await expectPermissionRequired(app, route, nobody);

    // A reader reads a label and prints it, but does not regenerate it.
    const equipment = await registered();
    expect((await resolve(readerS1, equipment.label).expect(200)).body).toEqual({
      equipmentId: equipment.id,
    });
    await sheet(readerS1, [equipment.id]).expect(200);
    await http(readerS1)
      .post(`/equipment/${equipment.id}/label`, { version: equipment.version, reason: 'x' })
      .expect(403);
    // Seen on S1 but managed on S2 only: outside the scope of the role.
    const mixed = await accountWith([READ], { type: 'site', id: id.S1 });
    await grantPermissions(owner, mixed, [MANAGE], { type: 'site', id: id.S2 });
    const refused = await http(await tokenOf(mixed))
      .post(`/equipment/${equipment.id}/label`, { version: equipment.version, reason: 'x' })
      .expect(403);
    expect(reasonOf(refused.body)).toBe('outside_scope');
  });

  it('CC-1: a label or equipment of another tenant answers like an unknown one', async () => {
    for (const { route, unknown } of await routesOn(id.S1)) {
      await expectInvisibleAcrossTenants(app, route, unknown, tokenB);
    }
  });

  it('scope: a holder of S1 neither reads, prints nor regenerates the labels of S2', async () => {
    for (const { route, unknown } of await routesOn(id.S2)) {
      await expectInvisibleOutsideScope(app, route, unknown, managerS1);
    }
    // The sheet is all or nothing: one piece of equipment out of reach refuses it.
    const onS1 = await registered();
    const onS2 = await registered(id.S2);
    await sheet(managerS1, [onS1.id, onS2.id]).expect(404);
    await sheet(managerS1, [onS1.id, uuidv7()]).expect(404);
  });

  // ------------------------------------------------------------------ labels

  it('no label is read without signing in, and a label holds no identifier', async () => {
    const first = await registered();
    const second = await registered();
    await server().get(`${API}/equipment-labels/${first.label}`).expect(401);
    for (const equipment of [first, second]) {
      expect(equipment.label).toMatch(EQUIPMENT_LABEL_PATTERN);
      expect(equipment.label).not.toContain(equipment.number);
      expect(equipment.label).not.toContain(equipment.id.replace(/-/g, '').slice(0, 8));
    }
    expect(first.label).not.toBe(second.label);
    // Anything but a label is refused before reaching the data.
    await resolve(readerS1, first.id).expect(400);
    await resolve(readerS1, first.number).expect(400);

    // The database keeps the format and one equipment per label in a tenant.
    expect(
      await sqlState(() =>
        sqlA(`UPDATE equipment SET label = 'EQP-0001' WHERE id = $1`, [first.id]),
      ),
    ).toBe('23514');
    expect(
      await sqlState(() =>
        sqlA(`UPDATE equipment SET label = $1 WHERE id = $2`, [first.label, second.id]),
      ),
    ).toBe('23505');
  });

  it('a regenerated label leads nowhere; the regeneration is reasoned and in the history', async () => {
    const equipment = await registered();
    const url = `/equipment/${equipment.id}/label`;
    await http(managerS1).post(url, { version: equipment.version, reason: '  ' }).expect(400);
    await http(managerS1).post(url, { version: equipment.version }).expect(400);
    const stale = await http(managerS1)
      .post(url, { version: equipment.version + 1, reason: 'Étiquette arrachée' })
      .expect(409);
    expect(reasonOf(stale.body)).toBe('stale_version');

    const renewed = (
      await http(managerS1)
        .post(url, { version: equipment.version, reason: 'Étiquette arrachée' })
        .expect(200)
    ).body as EquipmentView;
    expect(renewed.label).toMatch(EQUIPMENT_LABEL_PATTERN);
    expect(renewed.label).not.toBe(equipment.label);
    expect(renewed.version).toBe(equipment.version + 1);
    await resolve(managerS1, equipment.label).expect(404);
    expect(
      (await resolve(readerS1, renewed.label).expect(200)).body as EquipmentLabelTarget,
    ).toEqual({ equipmentId: equipment.id });

    const history = (await http(readerS1).get(`/equipment/${equipment.id}/history`).expect(200))
      .body as EquipmentHistoryEntry[];
    expect(history.find((entry) => entry.action === 'equipment.label_regenerated')).toMatchObject({
      fromStatus: 'IN_SERVICE',
      toStatus: 'IN_SERVICE',
      reason: 'Étiquette arrachée',
    });
    // The label itself never goes to the audit log.
    const events = await sqlA<{ metadata: unknown }>(
      `SELECT metadata FROM audit_events WHERE resource_id = $1`,
      [equipment.id],
    );
    const logged = JSON.stringify(events);
    expect(logged).not.toContain(equipment.label);
    expect(logged).not.toContain(renewed.label);

    // Decommissioned equipment keeps its label: it is frozen, but still found.
    const decommissioned = (
      await http(managerS1)
        .post(`/equipment/${equipment.id}/transitions`, {
          action: 'decommission',
          version: renewed.version,
          reason: 'Hors d’usage',
        })
        .expect(200)
    ).body as EquipmentView;
    const frozen = await http(managerS1)
      .post(url, { version: decommissioned.version, reason: 'Nouvelle étiquette' })
      .expect(409);
    expect(reasonOf(frozen.body)).toBe('decommissioned');
    await resolve(readerS1, renewed.label).expect(200);
  });

  it('the sheet prints QR code, number, name and site of each label, in the language asked, each print in the history', async () => {
    const pieces = [await registered(), await registered(), await registered()];
    const res = await sheet(
      readerS1,
      pieces.map((piece) => piece.id),
    ).expect(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    const numbers = pieces.map((piece) => piece.number).sort();
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="etiquettes-${numbers[0] ?? ''}-${numbers.at(-1) ?? ''}.pdf"`,
    );
    const { text, pages, info } = await pdfText(res.body as Buffer);
    expect(pages).toHaveLength(1);
    expect(info['Title']).toBe('Étiquettes d’équipements');
    for (const piece of pieces) {
      expect(text).toContain(piece.number);
      expect(text).toContain(piece.name);
      // The label goes in the QR code only, drawn as squares: never as text.
      expect(text).not.toContain(piece.label);
    }
    expect(text).toContain('DÉMO Site S1');
    expect(text).toContain('Scanner, puis se connecter');

    const english = await sheet(readerS1, [pieces[0]?.id ?? ''], 'en').expect(200);
    expect(english.headers['content-disposition']).toBe(
      `attachment; filename="labels-${pieces[0]?.number ?? ''}.pdf"`,
    );
    expect((await pdfText(english.body as Buffer)).text).toContain('Scan, then sign in');

    const history = (await http(readerS1).get(`/equipment/${pieces[0]?.id ?? ''}/history`))
      .body as EquipmentHistoryEntry[];
    expect(history.filter((entry) => entry.action === 'equipment.label_printed')).toHaveLength(2);
    await http(readerS1).get('/equipment-labels/sheet').expect(400);
    await sheet(readerS1, [pieces[0]?.id ?? '', pieces[0]?.id ?? '']).expect(400);
  });
});
