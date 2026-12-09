import { describe, expect, it } from 'vitest';
import type { PermitTypeDefinition } from './permits';
import {
  approvalConflict,
  PERMIT_ACTIONS_REQUIRING_REASON,
  PERMIT_ACTIVATION_CONDITIONS,
  PERMIT_ACTIVATION_REFUSALS,
  PERMIT_ERROR_REASONS,
  PERMIT_STORED_STATUSES,
  permitBlockers,
  permitExtensionAllowed,
  permitStatusAt,
  permitTransitionSchema,
  pendingApprovalStep,
  updatePermitSchema,
} from './work-permits';

const id = (n: number) => `0193a000-0000-7000-8000-${String(n).padStart(12, '0')}`;

const definition = (overrides: Partial<PermitTypeDefinition> = {}): PermitTypeDefinition => ({
  maxDurationHours: 12,
  extensions: { maxCount: 2, maxHours: 4 },
  approvals: {
    steps: [
      { id: id(1), permission: 'permit:approve', count: 1 },
      { id: id(2), permission: 'permit:manage', count: 2 },
    ],
    separationOfDuties: true,
  },
  qualificationTypeIds: [],
  taskAnalysisRequired: false,
  checklistTemplateId: null,
  lockoutRequired: false,
  contractorsClearedRequired: false,
  ...overrides,
});

const draft = {
  location: 'DÉMO Zone A',
  description: 'DÉMO soudure',
  startsAt: '2026-12-10T07:00:00.000Z',
  endsAt: '2026-12-10T15:00:00.000Z',
  responsiblePersonId: id(30),
  workerIds: [id(31)],
  taskAnalysisId: null,
  zoneId: null,
};

describe('permitStatusAt', () => {
  const now = new Date('2026-12-10T12:00:00.000Z');

  it('derives EXPIRED once the planned end of an approved, active or suspended permit is reached', () => {
    expect(permitStatusAt('ACTIVE', '2026-12-10T12:00:00.000Z', now)).toBe('EXPIRED');
    expect(permitStatusAt('APPROVED', '2026-12-10T11:59:00.000Z', now)).toBe('EXPIRED');
    expect(permitStatusAt('SUSPENDED', '2026-12-10T11:00:00.000Z', now)).toBe('EXPIRED');
    expect(permitStatusAt('ACTIVE', '2026-12-10T12:01:00.000Z', now)).toBe('ACTIVE');
  });

  it('leaves the other statuses as stored', () => {
    for (const status of ['DRAFT', 'SUBMITTED', 'COMPLETED', 'CLOSED', 'REJECTED'] as const) {
      expect(permitStatusAt(status, '2026-12-01T00:00:00.000Z', now)).toBe(status);
    }
    expect(PERMIT_STORED_STATUSES).not.toContain('EXPIRED');
  });
});

describe('permitBlockers', () => {
  it('finds nothing missing in a complete draft', () => {
    expect(permitBlockers(definition(), draft)).toEqual([]);
  });

  it('lists what a draft lacks, in reading order', () => {
    expect(
      permitBlockers(null, {
        ...draft,
        location: ' ',
        description: '',
        startsAt: null,
        endsAt: null,
        responsiblePersonId: null,
        workerIds: [],
      }).map((blocker) => blocker.kind),
    ).toEqual([
      'type_unavailable',
      'location',
      'description',
      'starts_at',
      'ends_at',
      'responsible',
      'no_worker',
    ]);
  });

  it('refuses an end before the start, and a permit longer than the type allows', () => {
    expect(permitBlockers(definition(), { ...draft, endsAt: draft.startsAt })).toEqual([
      { kind: 'ends_before_start' },
    ]);
    expect(permitBlockers(definition(), { ...draft, endsAt: '2026-12-10T19:00:01.000Z' })).toEqual([
      { kind: 'too_long', maxHours: 12 },
    ]);
    expect(permitBlockers(definition(), { ...draft, endsAt: '2026-12-10T19:00:00.000Z' })).toEqual(
      [],
    );
  });

  it('needs a task analysis only when the type requires one', () => {
    expect(permitBlockers(definition({ taskAnalysisRequired: true }), draft)).toEqual([
      { kind: 'task_analysis' },
    ]);
    expect(
      permitBlockers(definition({ taskAnalysisRequired: true }), {
        ...draft,
        taskAnalysisId: id(40),
      }),
    ).toEqual([]);
  });

  it('needs a zone only once the site has an active one', () => {
    expect(permitBlockers(definition(), draft, true)).toEqual([{ kind: 'zone' }]);
    expect(permitBlockers(definition(), { ...draft, zoneId: id(41) }, true)).toEqual([]);
    expect(permitBlockers(definition(), draft, false)).toEqual([]);
  });
});

describe('approvals', () => {
  const steps = definition().approvals.steps;

  it('waits on the first step that lacks approvers', () => {
    expect(pendingApprovalStep(steps, [])).toMatchObject({ index: 0, given: 0 });
    const first = [{ stepId: id(1), approverId: id(50) }];
    expect(pendingApprovalStep(steps, first)).toMatchObject({ index: 1, given: 0 });
    const second = [...first, { stepId: id(2), approverId: id(51) }];
    expect(pendingApprovalStep(steps, second)).toMatchObject({ index: 1, given: 1 });
    expect(pendingApprovalStep(steps, [...second, { stepId: id(2), approverId: id(52) }])).toBe(
      null,
    );
  });

  it('keeps the requester and the approvers of another step out, under separation of duties', () => {
    const approvals = [{ stepId: id(1), approverId: id(50) }];
    const base = { requesterIds: [id(60)], pendingStepId: id(2), approvals };
    expect(approvalConflict({ ...base, userId: id(60), separationOfDuties: true })).toBe(
      'requester',
    );
    expect(approvalConflict({ ...base, userId: id(50), separationOfDuties: true })).toBe(
      'other_step',
    );
    expect(approvalConflict({ ...base, userId: id(51), separationOfDuties: true })).toBe(null);
    expect(approvalConflict({ ...base, userId: id(60), separationOfDuties: false })).toBe(null);
    expect(approvalConflict({ ...base, userId: id(50), separationOfDuties: false })).toBe(null);
  });

  it('never counts the same approver twice in a step', () => {
    const approvals = [{ stepId: id(2), approverId: id(51) }];
    expect(
      approvalConflict({
        userId: id(51),
        requesterIds: [],
        separationOfDuties: false,
        pendingStepId: id(2),
        approvals,
      }),
    ).toBe('already_approved');
  });
});

describe('permitExtensionAllowed', () => {
  const base = {
    definition: definition(),
    extensionCount: 0,
    currentEnd: '2026-12-10T15:00:00.000Z',
    newEnd: '2026-12-10T19:00:00.000Z',
    now: new Date('2026-12-10T14:00:00.000Z'),
  };

  it('admits an extension within the count and the length of the type', () => {
    expect(permitExtensionAllowed(base)).toBe(true);
  });

  it('refuses one too many, too long, backwards, into the past, or not admitted', () => {
    expect(permitExtensionAllowed({ ...base, extensionCount: 2 })).toBe(false);
    expect(permitExtensionAllowed({ ...base, newEnd: '2026-12-10T19:00:01.000Z' })).toBe(false);
    expect(permitExtensionAllowed({ ...base, newEnd: base.currentEnd })).toBe(false);
    expect(
      permitExtensionAllowed({
        ...base,
        currentEnd: '2026-12-10T10:00:00.000Z',
        newEnd: '2026-12-10T13:00:00.000Z',
      }),
    ).toBe(false);
    expect(
      permitExtensionAllowed({
        ...base,
        definition: definition({ extensions: { maxCount: 0, maxHours: null } }),
      }),
    ).toBe(false);
  });
});

describe('schemas and codes', () => {
  it('asks a new end of an extension, and only of it', () => {
    const base = { version: 1 };
    expect(permitTransitionSchema.safeParse({ ...base, action: 'extend' }).success).toBe(false);
    expect(
      permitTransitionSchema.safeParse({
        ...base,
        action: 'extend',
        endsAtLocal: '2026-12-10T19:00',
        reason: 'DÉMO',
      }).success,
    ).toBe(true);
    expect(
      permitTransitionSchema.safeParse({
        ...base,
        action: 'close',
        endsAtLocal: '2026-12-10T19:00',
      }).success,
    ).toBe(false);
    expect(
      permitTransitionSchema.safeParse({ ...base, action: 'suspend', inspectionId: id(1) }).success,
    ).toBe(false);
  });

  it('refuses an update that changes nothing, and twice the same worker', () => {
    expect(updatePermitSchema.safeParse({ version: 1 }).success).toBe(false);
    expect(updatePermitSchema.safeParse({ version: 1, workerIds: [id(1), id(1)] }).success).toBe(
      false,
    );
  });

  it('gives every unmet condition a stable reason, and every action needing a reason exists', () => {
    for (const condition of PERMIT_ACTIVATION_CONDITIONS) {
      expect(PERMIT_ERROR_REASONS).toContain(PERMIT_ACTIVATION_REFUSALS[condition]);
    }
    expect(PERMIT_ACTIONS_REQUIRING_REASON).toEqual(['reject', 'suspend', 'extend', 'close']);
  });
});
