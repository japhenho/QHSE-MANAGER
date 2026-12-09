import { describe, expect, it } from 'vitest';
import {
  createPermitZoneSchema,
  permitsOverlap,
  simopsAccepted,
  simopsDecisionSchema,
  type SimopsPermitFacts,
  updatePermitZoneSchema,
} from './simops';
import { PERMIT_ERROR_REASONS } from './work-permits';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const now = new Date('2026-12-10T12:00:00.000Z');
const permit: SimopsPermitFacts = {
  id: id(1),
  zoneId: id(9),
  status: 'APPROVED',
  startsAt: '2026-12-10T08:00:00.000Z',
  endsAt: '2026-12-10T16:00:00.000Z',
};
const other = (changes: Partial<SimopsPermitFacts> = {}): SimopsPermitFacts => ({
  ...permit,
  id: id(2),
  status: 'ACTIVE',
  startsAt: '2026-12-10T14:00:00.000Z',
  endsAt: '2026-12-10T18:00:00.000Z',
  ...changes,
});

describe('permitsOverlap', () => {
  it('sees another permit of the zone whose period crosses this one', () => {
    expect(permitsOverlap(permit, other(), now)).toBe(true);
    expect(permitsOverlap(permit, other({ status: 'SUBMITTED' }), now)).toBe(true);
    expect(permitsOverlap(permit, other({ status: 'SUSPENDED' }), now)).toBe(true);
  });

  it('ignores the permit itself, another zone and permits without a zone', () => {
    expect(permitsOverlap(permit, { ...permit }, now)).toBe(false);
    expect(permitsOverlap(permit, other({ zoneId: id(8) }), now)).toBe(false);
    expect(permitsOverlap({ ...permit, zoneId: null }, other({ zoneId: null }), now)).toBe(false);
  });

  it('treats periods as half-open: one ending when the other starts does not overlap', () => {
    expect(permitsOverlap(permit, other({ startsAt: permit.endsAt }), now)).toBe(false);
    expect(
      permitsOverlap(
        permit,
        other({ startsAt: '2026-12-10T06:00:00.000Z', endsAt: permit.startsAt }),
        now,
      ),
    ).toBe(false);
  });

  it('ignores drafts, finished permits and permits past their end', () => {
    for (const status of ['DRAFT', 'COMPLETED', 'CLOSED', 'REJECTED', 'EXPIRED'] as const) {
      expect(permitsOverlap(permit, other({ status }), now)).toBe(false);
    }
    expect(
      permitsOverlap(
        permit,
        other({ startsAt: '2026-12-10T09:00:00.000Z', endsAt: '2026-12-10T12:00:00.000Z' }),
        now,
      ),
    ).toBe(false);
  });

  it('needs both periods', () => {
    expect(permitsOverlap({ ...permit, startsAt: null }, other(), now)).toBe(false);
    expect(permitsOverlap(permit, other({ endsAt: null }), now)).toBe(false);
  });
});

describe('simopsAccepted', () => {
  it('holds when every overlap is accepted, or there is none', () => {
    expect(simopsAccepted([])).toBe(true);
    expect(simopsAccepted([{ decision: 'ACCEPTED' }, { decision: 'ACCEPTED' }])).toBe(true);
    expect(simopsAccepted([{ decision: 'ACCEPTED' }, { decision: null }])).toBe(false);
    expect(simopsAccepted([{ decision: 'REFUSED' }])).toBe(false);
  });
});

describe('schemas', () => {
  it('reads a zone with an upper-case code', () => {
    expect(
      createPermitZoneSchema.parse({ siteId: id(3), code: 'unit_a', name: ' DÉMO Unité A ' }),
    ).toEqual({ siteId: id(3), code: 'UNIT_A', name: 'DÉMO Unité A' });
    expect(createPermitZoneSchema.safeParse({ siteId: id(3), code: 'A', name: 'x' }).success).toBe(
      false,
    );
    expect(updatePermitZoneSchema.safeParse({ version: 1, name: '  ' }).success).toBe(false);
    expect(updatePermitZoneSchema.safeParse({ version: 1, name: 'B', code: 'B_B' }).success).toBe(
      false,
    );
  });

  it('needs a reason with every decision', () => {
    expect(
      simopsDecisionSchema.safeParse({ otherPermitId: id(2), decision: 'ACCEPTED', reason: ' ' })
        .success,
    ).toBe(false);
    expect(
      simopsDecisionSchema.safeParse({ otherPermitId: id(2), decision: 'MAYBE', reason: 'x' })
        .success,
    ).toBe(false);
    expect(
      simopsDecisionSchema.parse({ otherPermitId: id(2), decision: 'REFUSED', reason: 'x' }),
    ).toEqual({ otherPermitId: id(2), decision: 'REFUSED', reason: 'x' });
  });

  it('gives its errors stable reasons', () => {
    for (const reason of ['simops_not_accepted', 'not_overlapping', 'zone_code_taken']) {
      expect(PERMIT_ERROR_REASONS).toContain(reason);
    }
  });
});
