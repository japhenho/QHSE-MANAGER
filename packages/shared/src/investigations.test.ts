import { describe, expect, it } from 'vitest';
import {
  INVESTIGATION_MEMBER_LIMIT,
  investigationTeamSchema,
  investigationTransitionSchema,
  missingInvestigationFields,
  openInvestigationSchema,
  updateInvestigationSchema,
} from './investigations';

const LEAD = '0193a000-0000-7000-8000-000000000001';
const MEMBER = '0193a000-0000-7000-8000-000000000002';
const INCIDENT = '0193a000-0000-7000-8000-000000000003';

describe('opening an investigation', () => {
  it('needs an incident and a lead; members default to none', () => {
    expect(openInvestigationSchema.parse({ incidentId: INCIDENT, leadId: LEAD })).toEqual({
      incidentId: INCIDENT,
      leadId: LEAD,
      memberIds: [],
    });
  });

  it.each([
    { incidentId: INCIDENT },
    { incidentId: INCIDENT, leadId: LEAD, memberIds: [LEAD] },
    { incidentId: INCIDENT, leadId: LEAD, memberIds: [MEMBER, MEMBER] },
    { incidentId: INCIDENT, leadId: LEAD, status: 'APPROVED' },
    { incidentId: INCIDENT, leadId: LEAD, tenantId: LEAD },
  ])('rejects %j', (input) => {
    expect(openInvestigationSchema.safeParse(input).success).toBe(false);
  });

  it('caps the team', () => {
    const many = Array.from(
      { length: INVESTIGATION_MEMBER_LIMIT + 1 },
      (_, index) => `0193a000-0000-7000-8000-${String(index + 10).padStart(12, '0')}`,
    );
    expect(
      investigationTeamSchema.safeParse({ version: 1, leadId: LEAD, memberIds: many }).success,
    ).toBe(false);
    expect(
      investigationTeamSchema.safeParse({ version: 1, leadId: LEAD, memberIds: many.slice(1) })
        .success,
    ).toBe(true);
  });
});

describe('content of an investigation', () => {
  it('trims texts and requires a change besides the version', () => {
    expect(
      updateInvestigationSchema.parse({
        version: 2,
        timeline: [{ atLocal: '2026-11-30T08:15', text: '  Fuite constatée ' }],
        rootCauses: [' Procédure absente '],
      }),
    ).toEqual({
      version: 2,
      timeline: [{ atLocal: '2026-11-30T08:15', text: 'Fuite constatée' }],
      rootCauses: ['Procédure absente'],
    });
    expect(updateInvestigationSchema.safeParse({ version: 2 }).success).toBe(false);
  });

  it.each([
    { version: 1, timeline: [{ atLocal: '30/11/2026 08:15', text: 'x' }] },
    { version: 1, immediateCauses: ['  '] },
    { version: 1, conclusions: '' },
    { version: 1, status: 'APPROVED' },
  ])('rejects %j', (input) => {
    expect(updateInvestigationSchema.safeParse(input).success).toBe(false);
  });

  it('accepts null to empty the conclusions', () => {
    expect(updateInvestigationSchema.parse({ version: 1, conclusions: null })).toEqual({
      version: 1,
      conclusions: null,
    });
  });

  it('lists what a submission still lacks, in form order', () => {
    const empty = { timeline: [], immediateCauses: [], rootCauses: [], conclusions: null };
    expect(missingInvestigationFields(empty)).toEqual([
      'timeline',
      'immediateCauses',
      'rootCauses',
      'conclusions',
    ]);
    expect(
      missingInvestigationFields({
        timeline: [{}],
        immediateCauses: ['a'],
        rootCauses: ['b'],
        conclusions: 'c',
      }),
    ).toEqual([]);
  });
});

describe('transitions', () => {
  it('accepts a known action only', () => {
    expect(investigationTransitionSchema.safeParse({ action: 'return', version: 3 }).success).toBe(
      true,
    );
    expect(investigationTransitionSchema.safeParse({ action: 'close', version: 3 }).success).toBe(
      false,
    );
  });
});
