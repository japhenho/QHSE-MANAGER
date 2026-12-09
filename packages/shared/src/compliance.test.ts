import { describe, expect, it } from 'vitest';
import {
  COMPLIANCE_REQUIREMENTS_MAX,
  complianceDefinitionSchema,
  complianceGaps,
  complianceSummary,
  createComplianceAssessmentSchema,
  createComplianceFrameworkSchema,
  updateComplianceFrameworkSchema,
} from './compliance';

const R1 = '0193a000-0000-7000-8000-000000000001';
const R2 = '0193a000-0000-7000-8000-000000000002';
const SITE_FW = '0193a000-0000-7000-8000-000000000003';

describe('compliance framework content', () => {
  it('accepts requirements with stable identifiers, refuses duplicates', () => {
    expect(
      complianceDefinitionSchema.safeParse({
        requirements: [
          { id: R1, clause: ' 4.1 ', text: 'DÉMO Exigence' },
          { id: R2, clause: '', text: '' },
        ],
      }).success,
    ).toBe(true);
    expect(
      complianceDefinitionSchema.safeParse({
        requirements: [
          { id: R1, clause: '4.1', text: 'a' },
          { id: R1, clause: '4.2', text: 'b' },
        ],
      }).success,
    ).toBe(false);
  });

  it('caps the number of requirements', () => {
    const many = Array.from({ length: COMPLIANCE_REQUIREMENTS_MAX + 1 }, (_, index) => ({
      id: `0193a000-0000-7000-8000-${String(index).padStart(12, '0')}`,
      clause: String(index),
      text: 'x',
    }));
    expect(complianceDefinitionSchema.safeParse({ requirements: many }).success).toBe(false);
  });

  it('lists what a draft lacks before publication', () => {
    expect(complianceGaps('', { requirements: [] })).toEqual([
      { kind: 'label' },
      { kind: 'no_requirements' },
    ]);
    expect(
      complianceGaps('2026', {
        requirements: [
          { id: R1, clause: '4.1', text: 'DÉMO' },
          { id: R2, clause: ' ', text: '' },
        ],
      }),
    ).toEqual([
      { kind: 'clause', requirement: 2 },
      { kind: 'text', requirement: 2 },
    ]);
    expect(
      complianceGaps('2026', { requirements: [{ id: R1, clause: '4.1', text: 'DÉMO' }] }),
    ).toEqual([]);
  });
});

describe('compliance summary', () => {
  it('counts each current state, "not assessed" included', () => {
    expect(complianceSummary(['COMPLIANT', null, 'PARTIAL', 'COMPLIANT', null])).toEqual({
      COMPLIANT: 2,
      PARTIAL: 1,
      NON_COMPLIANT: 0,
      NOT_APPLICABLE: 0,
      NOT_ASSESSED: 2,
    });
  });
});

describe('compliance requests', () => {
  it('normalises a framework code to capitals and refuses other characters', () => {
    expect(
      createComplianceFrameworkSchema.parse({ code: ' demo-int ', kind: 'INTERNAL', title: 'T' })
        .code,
    ).toBe('DEMO-INT');
    expect(
      createComplianceFrameworkSchema.safeParse({ code: '4 1', kind: 'INTERNAL', title: 'T' })
        .success,
    ).toBe(false);
  });

  it('changes at least one field of a framework', () => {
    expect(updateComplianceFrameworkSchema.safeParse({ version: 1 }).success).toBe(false);
    expect(updateComplianceFrameworkSchema.safeParse({ version: 1, title: 'T' }).success).toBe(
      true,
    );
  });

  it('asks a justification for every assessment, links optional', () => {
    const base = {
      frameworkId: SITE_FW,
      requirementId: R1,
      status: 'NOT_APPLICABLE',
      assessedOn: '2026-12-09',
    };
    expect(createComplianceAssessmentSchema.safeParse({ ...base, evidence: ' ' }).success).toBe(
      false,
    );
    expect(
      createComplianceAssessmentSchema.parse({ ...base, evidence: 'DÉMO Aucun stockage' }),
    ).toMatchObject({ auditFindingId: null, capaActionId: null });
    expect(
      createComplianceAssessmentSchema.safeParse({ ...base, evidence: 'x', assessedOn: '09/12' })
        .success,
    ).toBe(false);
  });
});
