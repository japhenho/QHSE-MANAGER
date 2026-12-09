import { describe, expect, it } from 'vitest';
import {
  auditBlockers,
  auditConclusionSchema,
  auditListQuerySchema,
  createAuditFindingSchema,
  createAuditSchema,
  dependentAuditors,
  updateAuditFindingSchema,
  updateAuditSchema,
} from './audits';
import { CAPA_SOURCE_TYPES } from './capa';
import { PERMISSIONS, REFERENCE_ROLES } from './permissions';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const plan = {
  siteId: id(1),
  templateId: id(2),
  title: ' DÉMO Audit sécurité ',
  scope: 'Atelier',
  plannedDate: '2027-03-15',
  leadAuditorId: id(3),
};

describe('audit requests', () => {
  it('plans an audit with its team, trimmed, members default to none', () => {
    const parsed = createAuditSchema.parse(plan);
    expect(parsed.title).toBe('DÉMO Audit sécurité');
    expect(parsed.memberIds).toEqual([]);
    expect(createAuditSchema.safeParse({ ...plan, memberIds: [id(4), id(5)] }).success).toBe(true);
  });

  it('refuses a lead also listed as a member, a member twice, or too many', () => {
    expect(createAuditSchema.safeParse({ ...plan, memberIds: [id(3)] }).success).toBe(false);
    expect(createAuditSchema.safeParse({ ...plan, memberIds: [id(4), id(4)] }).success).toBe(false);
    const many = Array.from({ length: 11 }, (_, n) => id(10 + n));
    expect(createAuditSchema.safeParse({ ...plan, memberIds: many }).success).toBe(false);
  });

  it('refuses an empty title, scope or a malformed date, and unknown fields', () => {
    expect(createAuditSchema.safeParse({ ...plan, title: '  ' }).success).toBe(false);
    expect(createAuditSchema.safeParse({ ...plan, scope: '' }).success).toBe(false);
    expect(createAuditSchema.safeParse({ ...plan, plannedDate: '2027-02-30' }).success).toBe(false);
    expect(createAuditSchema.safeParse({ ...plan, tenantId: id(9) }).success).toBe(false);
  });

  it('changes at least one field of a planned audit', () => {
    expect(updateAuditSchema.safeParse({ version: 1 }).success).toBe(false);
    expect(updateAuditSchema.safeParse({ version: 1, memberIds: [] }).success).toBe(true);
  });

  it('takes a conclusion, empty meaning none', () => {
    expect(auditConclusionSchema.parse({ version: 2, conclusion: '  ' }).conclusion).toBeNull();
    expect(auditConclusionSchema.parse({ version: 2, conclusion: ' Bon ' }).conclusion).toBe('Bon');
  });

  it('records a classified finding, on a point or on the audit as a whole', () => {
    const finding = createAuditFindingSchema.parse({
      classification: 'MINOR_NONCONFORMITY',
      description: 'Extincteur non vérifié',
    });
    expect(finding.pointId).toBeNull();
    expect(finding.requirement).toBeNull();
    expect(
      createAuditFindingSchema.safeParse({ classification: 'SEVERE', description: 'x' }).success,
    ).toBe(false);
    expect(updateAuditFindingSchema.safeParse({ version: 1 }).success).toBe(false);
    expect(updateAuditFindingSchema.safeParse({ version: 1, pointId: null }).success).toBe(true);
  });

  it('reads the year of the annual programme', () => {
    expect(auditListQuerySchema.parse({ year: '2027' }).year).toBe(2027);
    expect(auditListQuerySchema.safeParse({ year: '1999' }).success).toBe(false);
  });
});

describe('audit rules', () => {
  it('needs a conclusion to complete', () => {
    expect(auditBlockers({ conclusion: null })).toEqual([{ kind: 'conclusion' }]);
    expect(auditBlockers({ conclusion: ' ' })).toEqual([{ kind: 'conclusion' }]);
    expect(auditBlockers({ conclusion: 'Satisfaisant' })).toEqual([]);
  });

  it('refuses auditors working on the audited site unless the site allows it', () => {
    const people = new Map([
      [id(3), id(1)],
      [id(4), id(2)],
    ]);
    const site = { id: id(1), auditOwnSiteAllowed: false };
    expect(dependentAuditors([id(3), id(4), id(5), id(3)], people, site)).toEqual([id(3)]);
    expect(dependentAuditors([id(3)], people, { ...site, auditOwnSiteAllowed: true })).toEqual([]);
  });

  it('makes audit findings a source of corrective actions', () => {
    expect(CAPA_SOURCE_TYPES).toContain('AUDIT_FINDING');
  });

  it('gives the audit permissions to the QHSE manager', () => {
    const manager = REFERENCE_ROLES.find((role) => role.key === 'qhse-manager');
    expect(manager?.permissions).toEqual(
      expect.arrayContaining([
        PERMISSIONS.AUDIT_READ,
        PERMISSIONS.AUDIT_MANAGE,
        PERMISSIONS.AUDIT_PERFORM,
      ]),
    );
  });
});
