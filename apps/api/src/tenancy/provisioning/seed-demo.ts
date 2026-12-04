import {
  DOCUMENT_NUMBER_DEFAULTS,
  type DocumentType,
  type IncidentClassificationKind,
  type LocalizedLabels,
  organizationCodeSchema,
  PERMISSIONS,
  type PermissionKey,
} from '@qhse/shared';
import type pg from 'pg';
import { z } from 'zod';
import { formatBusinessNumber } from '../../numbering/numbering.service.js';
import { uuidv7 } from '../uuid.js';
import { insertTenant, TenantAlreadyExistsError } from './create-tenant.js';
import { insertUser } from './create-user.js';

/** Every name written by the seed starts with this label: demo data is never mistaken for real data. */
export const DEMO_LABEL = 'DÉMO';

const UNIQUE_VIOLATION = '23505';

export class DemoSeedRefusedError extends Error {
  constructor() {
    super('The demonstration seed never runs when NODE_ENV=production.');
    this.name = 'DemoSeedRefusedError';
  }
}

export const seedDemoInputSchema = z.object({
  /** Organisation code of the demonstration tenant. */
  slug: organizationCodeSchema.default('demo'),
  /** Password of every demonstration account (read from standard input by the command). */
  password: z.string(),
  /** `process.env.NODE_ENV` of the process running the seed. */
  nodeEnv: z.string().optional(),
});
export type SeedDemoInput = z.input<typeof seedDemoInputSchema>;

export interface DemoAccount {
  email: string;
  /** What the account shows in the demonstration. */
  profile: 'administrator' | 'site-manager-s1' | 'qhse-manager' | 'auditor';
}

export interface DemoSeedResult {
  tenant: { id: string; slug: string; name: string };
  accounts: DemoAccount[];
  counts: {
    companies: number;
    sites: number;
    departments: number;
    documents: number;
    classificationValues: number;
  };
}

interface DemoSite {
  key: 'S1' | 'S2' | 'S3';
  company: 'energy' | 'services';
  code: string;
  name: string;
  countryCode: string;
  timeZone: string;
  departments: readonly string[];
}

// Fictitious organisation: no real company, site or person.
const COMPANIES = {
  energy: { code: 'DEMO-EN', name: `${DEMO_LABEL} Énergie` },
  services: { code: 'DEMO-SV', name: `${DEMO_LABEL} Services` },
} as const;

const SITES: readonly DemoSite[] = [
  {
    key: 'S1',
    company: 'energy',
    code: 'DEMO-S1',
    name: `${DEMO_LABEL} Terminal Nord`,
    countryCode: 'CG',
    timeZone: 'Africa/Brazzaville',
    departments: ['Exploitation', 'Maintenance'],
  },
  {
    key: 'S2',
    company: 'energy',
    code: 'DEMO-S2',
    name: `${DEMO_LABEL} Base Sud`,
    countryCode: 'CG',
    timeZone: 'Africa/Brazzaville',
    departments: ['Logistique'],
  },
  {
    key: 'S3',
    company: 'services',
    code: 'DEMO-S3',
    name: `${DEMO_LABEL} Atelier Littoral`,
    countryCode: 'GA',
    timeZone: 'Africa/Libreville',
    departments: ['Atelier'],
  },
];

const DOCUMENTS: readonly {
  type: DocumentType;
  title: string;
  company: keyof typeof COMPANIES;
  site?: DemoSite['key'];
}[] = [
  { type: 'POLICY', title: `${DEMO_LABEL} Politique QHSE`, company: 'energy' },
  {
    type: 'PROCEDURE',
    title: `${DEMO_LABEL} Consignation électrique`,
    company: 'energy',
    site: 'S1',
  },
  {
    type: 'WORK_INSTRUCTION',
    title: `${DEMO_LABEL} Ronde de sécurité`,
    company: 'energy',
    site: 'S2',
  },
  { type: 'FORM', title: `${DEMO_LABEL} Permis de travail`, company: 'services', site: 'S3' },
];

/**
 * Incident classification (P2-01): a provisional scale, to be validated with the client
 * (decisions D-04 and D-10). Every label, in every language, starts with "DÉMO". Site S1
 * adds its own event type: the resolution on S1 shows it, the other sites do not.
 */
const CLASSIFICATION: readonly {
  kind: IncidentClassificationKind;
  code: string;
  rank: number;
  labels: LocalizedLabels;
  site?: DemoSite['key'];
}[] = [
  ...(
    [
      ['ACCIDENT', 'Accident avec blessure', 'Injury accident'],
      ['INCIDENT', 'Incident sans blessure', 'Incident without injury'],
      ['NEAR_MISS', 'Presque-accident', 'Near miss'],
      ['HAZARD', 'Situation dangereuse', 'Hazardous situation'],
      ['ENVIRONMENT', 'Événement environnemental', 'Environmental event'],
    ] as const
  ).map(([code, fr, en], index) => ({
    kind: 'EVENT_TYPE' as const,
    code,
    rank: index + 1,
    labels: { fr: `${DEMO_LABEL} ${fr}`, en: `${DEMO_LABEL} ${en}` },
  })),
  ...(
    [
      ['MINOR', 'Mineure', 'Minor'],
      ['MODERATE', 'Modérée', 'Moderate'],
      ['SERIOUS', 'Sérieuse', 'Serious'],
      ['MAJOR', 'Majeure', 'Major'],
      ['CRITICAL', 'Critique', 'Critical'],
    ] as const
  ).map(([code, fr, en], index) => ({
    kind: 'SEVERITY' as const,
    code,
    rank: index + 1,
    labels: {
      fr: `${DEMO_LABEL} ${String(index + 1)} — ${fr}`,
      en: `${DEMO_LABEL} ${String(index + 1)} — ${en}`,
    },
  })),
  {
    kind: 'EVENT_TYPE',
    code: 'SPILL',
    rank: 6,
    labels: {
      fr: `${DEMO_LABEL} Déversement au terminal`,
      en: `${DEMO_LABEL} Terminal spill`,
    },
    site: 'S1',
  },
];

/**
 * Role of the site manager: manages the organisation, the documents and the incident
 * classification of their site only.
 */
const SITE_MANAGER_ROLE: { name: string; permissions: readonly PermissionKey[] } = {
  name: `${DEMO_LABEL} Chef de site`,
  permissions: [
    PERMISSIONS.ORGANIZATION_READ,
    PERMISSIONS.ORGANIZATION_MANAGE,
    PERMISSIONS.DOCUMENT_READ,
    PERMISSIONS.DOCUMENT_MANAGE,
    PERMISSIONS.INCIDENT_CLASSIFICATION_READ,
    PERMISSIONS.INCIDENT_CLASSIFICATION_MANAGE,
  ],
};

const VIA = JSON.stringify({ via: 'demo-seed' });

/**
 * Creates a demonstration tenant, labelled "DÉMO" in every name: two companies, three
 * sites in two countries, departments, documents, an incident classification, and four
 * accounts showing the access scopes (administrator, site manager limited to S1, QHSE
 * manager, auditor).
 *
 * Refused when NODE_ENV=production, before any query. Everything is written in one
 * transaction: a failure leaves nothing behind. Needs a connection of the OWNER role.
 */
export async function seedDemo(
  client: Pick<pg.ClientBase, 'query'>,
  input: SeedDemoInput,
  hashPassword: (password: string) => Promise<string>,
): Promise<DemoSeedResult> {
  const { slug, password, nodeEnv } = seedDemoInputSchema.parse(input);
  if (nodeEnv === 'production') throw new DemoSeedRefusedError();

  await client.query('BEGIN');
  try {
    const result = await insertDemo(client, slug, password, hashPassword);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    if ((error as { code?: string }).code === UNIQUE_VIOLATION) {
      throw new TenantAlreadyExistsError(slug);
    }
    throw error;
  }
}

async function insertDemo(
  client: Pick<pg.ClientBase, 'query'>,
  slug: string,
  password: string,
  hashPassword: (password: string) => Promise<string>,
): Promise<DemoSeedResult> {
  const tenant = await insertTenant(client, { slug, name: `${DEMO_LABEL} — ${slug}` });
  const tenantId = tenant.id;
  const audit = (action: string, type: string, id: string) =>
    client.query(
      `INSERT INTO audit_events (id, tenant_id, actor_type, action, resource_type, resource_id, metadata)
       VALUES ($1, $2, 'SYSTEM', $3, $4, $5, $6)`,
      [uuidv7(), tenantId, action, type, id, VIA],
    );

  // Organisation.
  const companyIds = {} as Record<keyof typeof COMPANIES, string>;
  for (const [key, company] of Object.entries(COMPANIES) as [
    keyof typeof COMPANIES,
    (typeof COMPANIES)[keyof typeof COMPANIES],
  ][]) {
    const id = uuidv7();
    await client.query(
      'INSERT INTO companies (id, tenant_id, code, name) VALUES ($1, $2, $3, $4)',
      [id, tenantId, company.code, company.name],
    );
    await audit('company.created', 'company', id);
    companyIds[key] = id;
  }
  const siteIds = {} as Record<DemoSite['key'], string>;
  let departments = 0;
  for (const site of SITES) {
    const id = uuidv7();
    await client.query(
      `INSERT INTO sites (id, tenant_id, company_id, code, name, country_code, time_zone, currency_code)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'XAF')`,
      [
        id,
        tenantId,
        companyIds[site.company],
        site.code,
        site.name,
        site.countryCode,
        site.timeZone,
      ],
    );
    await audit('site.created', 'site', id);
    siteIds[site.key] = id;
    for (const name of site.departments) {
      const departmentId = uuidv7();
      await client.query(
        'INSERT INTO departments (id, tenant_id, site_id, name) VALUES ($1, $2, $3, $4)',
        [departmentId, tenantId, id, name],
      );
      await audit('department.created', 'department', departmentId);
      departments += 1;
    }
  }

  // Accounts. The domain is reserved for examples (RFC 2606): no real address.
  const account = (local: string) => `${local}@${slug}.example.test`;
  const administrator = await insertUser(
    client,
    tenantId,
    { organization: slug, email: account('admin'), password, administrator: true },
    hashPassword,
  );
  const siteManager = await insertUser(
    client,
    tenantId,
    { organization: slug, email: account('chef.s1'), password },
    hashPassword,
  );
  const qhseManager = await insertUser(
    client,
    tenantId,
    { organization: slug, email: account('qhse'), password },
    hashPassword,
  );
  const auditor = await insertUser(
    client,
    tenantId,
    { organization: slug, email: account('auditeur'), password },
    hashPassword,
  );

  const siteManagerRole = uuidv7();
  await client.query(
    `INSERT INTO roles (id, tenant_id, name, description) VALUES ($1, $2, $3, $4)`,
    [
      siteManagerRole,
      tenantId,
      SITE_MANAGER_ROLE.name,
      'Gère l’organisation, les documents et la classification des incidents de son site.',
    ],
  );
  for (const permission of SITE_MANAGER_ROLE.permissions) {
    await client.query(
      'INSERT INTO role_permissions (tenant_id, role_id, permission) VALUES ($1, $2, $3)',
      [tenantId, siteManagerRole, permission],
    );
  }
  await audit('role.created', 'role', siteManagerRole);

  const referenceRole = async (key: string) =>
    (await client.query<{ id: string }>('SELECT id FROM roles WHERE reference_key = $1', [key]))
      .rows[0]?.id ?? '';
  const assign = async (userId: string, roleId: string, siteId?: string) => {
    await client.query(
      siteId
        ? `INSERT INTO role_assignments (id, tenant_id, user_id, role_id, scope_type, site_id, scope_key)
           VALUES ($1, $2, $3, $4, 'SITE', $5, $6)`
        : 'INSERT INTO role_assignments (id, tenant_id, user_id, role_id) VALUES ($1, $2, $3, $4)',
      siteId
        ? [uuidv7(), tenantId, userId, roleId, siteId, siteId]
        : [uuidv7(), tenantId, userId, roleId],
    );
    await audit('role.assigned', 'user', userId);
  };
  await assign(siteManager.id, siteManagerRole, siteIds.S1);
  await assign(qhseManager.id, await referenceRole('qhse-manager'));
  await assign(auditor.id, await referenceRole('auditor'));

  // Documents, numbered like the API does (ADR 0004 § 2), without versions: the seed
  // does not write to the file storage.
  for (const document of DOCUMENTS) {
    const defaults = DOCUMENT_NUMBER_DEFAULTS[document.type];
    const drawn = await client.query<{ prefix: string; padding: number; last_value: number }>(
      `INSERT INTO number_sequences (tenant_id, sequence_key, prefix, padding, last_value)
       VALUES ($1::uuid, $2, $3, $4, 1)
       ON CONFLICT (tenant_id, sequence_key)
       DO UPDATE SET last_value = number_sequences.last_value + 1, updated_at = now()
       RETURNING prefix, padding, last_value`,
      [tenantId, `document.${document.type}`, defaults.prefix, defaults.padding],
    );
    const row = drawn.rows[0];
    if (!row) throw new Error('Number sequence not drawn');
    const id = uuidv7();
    await client.query(
      `INSERT INTO documents (id, tenant_id, number, type, title, company_id, site_id, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        tenantId,
        formatBusinessNumber({ prefix: row.prefix, padding: row.padding }, row.last_value),
        document.type,
        document.title,
        companyIds[document.company],
        document.site ? siteIds[document.site] : null,
        administrator.id,
      ],
    );
    await audit('document.created', 'document', id);
  }

  for (const value of CLASSIFICATION) {
    const id = uuidv7();
    await client.query(
      `INSERT INTO incident_classification_values
         (id, tenant_id, kind, code, labels, rank, site_id, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        tenantId,
        value.kind,
        value.code,
        JSON.stringify(value.labels),
        value.rank,
        value.site ? siteIds[value.site] : null,
        administrator.id,
      ],
    );
    await audit('incident_classification.value_created', 'incident_classification_value', id);
  }

  return {
    tenant,
    accounts: [
      { email: administrator.email, profile: 'administrator' },
      { email: siteManager.email, profile: 'site-manager-s1' },
      { email: qhseManager.email, profile: 'qhse-manager' },
      { email: auditor.email, profile: 'auditor' },
    ],
    counts: {
      companies: Object.keys(COMPANIES).length,
      sites: SITES.length,
      departments,
      documents: DOCUMENTS.length,
      classificationValues: CLASSIFICATION.length,
    },
  };
}
