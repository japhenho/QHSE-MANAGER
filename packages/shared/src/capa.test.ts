import { describe, expect, it } from 'vitest';
import {
  CAPA_EDITABLE_STATUSES,
  CAPA_PENDING_STATUSES,
  calendarDateSchema,
  capaRequirements,
  capaAssignmentSchema,
  capaListQuerySchema,
  createCapaSchema,
  isOverdue,
  todayIn,
  updateCapaSchema,
} from './capa';
import { formatCalendarDate } from './format';

const SITE = '0193a000-0000-7000-8000-000000000001';
const OWNER = '0193a000-0000-7000-8000-000000000002';
const INCIDENT = '0193a000-0000-7000-8000-000000000003';

const standalone = {
  type: 'CORRECTIVE',
  priority: 'HIGH',
  title: 'DÉMO Remplacer le joint',
  siteId: SITE,
  ownerId: OWNER,
  dueDate: '2026-12-10',
};

describe('calendar dates', () => {
  it.each(['2026-12-10', '2028-02-29'])('accepts %s', (value) => {
    expect(calendarDateSchema.safeParse(value).success).toBe(true);
  });

  it.each(['2026-02-30', '2027-02-29', '2026-13-01', '10/12/2026', '2026-12-10T00:00', ''])(
    'rejects %s',
    (value) => {
      expect(calendarDateSchema.safeParse(value).success).toBe(false);
    },
  );

  it('formats the day itself, whatever the zone of the reader', () => {
    expect(formatCalendarDate('2026-12-10', 'fr')).toBe('10/12/2026');
    expect(formatCalendarDate('2026-12-10', 'en')).toBe('12/10/2026');
  });
});

describe('overdue actions', () => {
  // Kinshasa is UTC+1, Lubumbashi UTC+2.
  const due = { status: 'OPEN' as const, dueDate: '2026-12-10' };

  it('is not late on its due date, up to midnight on the clocks of the site', () => {
    const lastMinute = new Date('2026-12-10T22:59:00Z'); // 23:59 in Kinshasa
    expect(todayIn('Africa/Kinshasa', lastMinute)).toBe('2026-12-10');
    expect(isOverdue(due, 'Africa/Kinshasa', lastMinute)).toBe(false);
  });

  it('is late from midnight of the next day, site time', () => {
    const midnight = new Date('2026-12-10T23:00:00Z'); // 00:00 on the 11th in Kinshasa
    expect(isOverdue(due, 'Africa/Kinshasa', midnight)).toBe(true);
  });

  it('depends on the site: the same instant is the 11th in Lubumbashi, the 10th in UTC', () => {
    const instant = new Date('2026-12-10T22:30:00Z');
    expect(isOverdue(due, 'Africa/Lubumbashi', instant)).toBe(true);
    expect(isOverdue(due, 'UTC', instant)).toBe(false);
  });

  it('applies to an action in progress as well', () => {
    expect(
      isOverdue({ ...due, status: 'IN_PROGRESS' }, 'UTC', new Date('2026-12-12T00:00:00Z')),
    ).toBe(true);
  });
});

describe('creating an action', () => {
  it('accepts a standalone action on a site', () => {
    expect(createCapaSchema.parse(standalone)).toEqual(standalone);
  });

  it('accepts an action from a source, which gives the site', () => {
    const fromSource: Record<string, unknown> = {
      ...standalone,
      source: { type: 'INCIDENT', id: INCIDENT },
    };
    delete fromSource.siteId;
    expect(createCapaSchema.safeParse(fromSource).success).toBe(true);
  });

  it.each([
    { ...standalone, source: { type: 'INCIDENT', id: INCIDENT } },
    { ...standalone, siteId: undefined },
    { ...standalone, source: { type: 'INSPECTION', id: INCIDENT }, siteId: undefined },
    { ...standalone, priority: 'URGENT' },
    { ...standalone, title: '   ' },
    { ...standalone, dueDate: '2026-02-30' },
    { ...standalone, status: 'IN_PROGRESS' },
    { ...standalone, tenantId: SITE },
  ])('rejects %j', (input) => {
    expect(createCapaSchema.safeParse(input).success).toBe(false);
  });
});

describe('changing an action', () => {
  it('needs something to change besides the version', () => {
    expect(updateCapaSchema.safeParse({ version: 1 }).success).toBe(false);
    expect(updateCapaSchema.safeParse({ version: 1, description: null }).success).toBe(true);
  });

  it('never changes the owner or the due date without a reason', () => {
    expect(updateCapaSchema.safeParse({ version: 1, ownerId: OWNER }).success).toBe(false);
    const assignment = { version: 1, ownerId: OWNER, dueDate: '2026-12-20' };
    expect(capaAssignmentSchema.safeParse(assignment).success).toBe(false);
    expect(capaAssignmentSchema.safeParse({ ...assignment, reason: ' ' }).success).toBe(false);
    expect(capaAssignmentSchema.safeParse({ ...assignment, reason: 'Congé' }).success).toBe(true);
  });
});

describe('listing actions', () => {
  it('reads the flags and sorts by due date by default', () => {
    expect(capaListQuerySchema.parse({ overdue: 'true', mine: 'false' })).toMatchObject({
      overdue: true,
      mine: false,
      sort: 'dueDate',
      order: 'asc',
    });
  });

  it('filters on a source only with both its type and its identifier', () => {
    expect(capaListQuerySchema.safeParse({ sourceId: INCIDENT }).success).toBe(false);
    expect(
      capaListQuerySchema.safeParse({ sourceType: 'INCIDENT', sourceId: INCIDENT }).success,
    ).toBe(true);
  });
});

describe('capaRequirements (P2-07)', () => {
  const strict = {
    capaClosureWithoutEvidenceAllowed: false,
    capaClosureWithoutVerificationAllowed: false,
  };

  it('asks evidence and verification of a critical action on a strict site', () => {
    expect(capaRequirements('CRITICAL', strict)).toEqual({ evidence: true, verification: true });
  });

  it('asks nothing of an action that is not critical', () => {
    for (const priority of ['LOW', 'MEDIUM', 'HIGH'] as const) {
      expect(capaRequirements(priority, strict)).toEqual({ evidence: false, verification: false });
    }
  });

  it('lets a site relax each rule on its own', () => {
    expect(
      capaRequirements('CRITICAL', { ...strict, capaClosureWithoutEvidenceAllowed: true }),
    ).toEqual({ evidence: false, verification: true });
    expect(
      capaRequirements('CRITICAL', { ...strict, capaClosureWithoutVerificationAllowed: true }),
    ).toEqual({ evidence: true, verification: false });
  });
});

describe('CAPA statuses (P2-07)', () => {
  it('lets only open and started actions be late or change', () => {
    expect(CAPA_PENDING_STATUSES).toEqual(['OPEN', 'IN_PROGRESS']);
    expect(CAPA_EDITABLE_STATUSES).toEqual(['OPEN', 'IN_PROGRESS']);
    for (const status of ['COMPLETED', 'VERIFIED', 'CLOSED', 'CANCELLED'] as const) {
      expect(isOverdue({ status, dueDate: '2020-01-01' }, 'Africa/Brazzaville', new Date())).toBe(
        false,
      );
    }
  });
});
