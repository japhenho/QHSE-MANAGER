import { describe, expect, it } from '@jest/globals';
import {
  PERMIT_TYPE_ACTIONS,
  PERMIT_TYPE_ACTIONS_REQUIRING_REASON,
  PERMIT_TYPE_STATUSES,
  PERMIT_TYPE_VERSION_ACTIONS,
  PERMIT_TYPE_VERSION_ACTIONS_REQUIRING_REASON,
  PERMIT_TYPE_VERSION_STATUSES,
} from '@qhse/shared';
import { AppException } from '../common/errors/app.exception.js';
import type { StateMachine } from '../workflow/state-machine.js';
import { PERMIT_TYPE_VERSION_WORKFLOW, PERMIT_TYPE_WORKFLOW } from './permit-type.workflow.js';

type Machine = StateMachine<string, string, Record<string, never>>;

function refusal(
  machine: Machine,
  from: string,
  action: string,
  holds: boolean,
  reason: string | undefined = 'DÉMO motif',
): unknown {
  try {
    machine.authorize({ from, action, reason, context: {}, holds: () => holds });
    return null;
  } catch (error) {
    if (!(error instanceof AppException)) throw error;
    return (error.details as { reason?: string } | undefined)?.reason;
  }
}

/** Checks every pair (state, action) of a machine against the expected table, written out. */
function checkTable(
  machine: Machine,
  statuses: readonly string[],
  actions: readonly string[],
  expected: Record<string, { to: string; permission: string; reason: boolean }>,
  requiringReason: readonly string[],
) {
  const cases = statuses.flatMap((from) => actions.map((action) => [from, action] as const));

  it.each(cases)('%s → %s follows the expected table', (from, action) => {
    const want = expected[`${from}:${action}`];
    const rule = machine.rule(from, action);
    if (!want) {
      expect(rule).toBeUndefined();
      expect(refusal(machine, from, action, true)).toBe('transition_not_allowed');
      return;
    }
    expect(rule?.to).toBe(want.to);
    expect(rule?.permission).toBe(want.permission);
    expect(rule?.requiresReason).toBe(want.reason);
    expect(refusal(machine, from, action, true)).toBeNull();
    expect(refusal(machine, from, action, false)).toBe('transition_forbidden');
    expect(refusal(machine, from, action, true, '')).toBe(want.reason ? 'reason_required' : null);
  });

  it('lists the actions requiring a reason as the shared constant does', () => {
    const fromTable = machine.rules
      .filter((rule) => rule.requiresReason)
      .map((rule) => rule.action);
    expect([...new Set(fromTable)].sort()).toEqual([...requiringReason].sort());
  });
}

describe('permit type workflow', () => {
  checkTable(
    PERMIT_TYPE_WORKFLOW as unknown as Machine,
    PERMIT_TYPE_STATUSES,
    PERMIT_TYPE_ACTIONS,
    {
      'ACTIVE:archive': { to: 'ARCHIVED', permission: 'permit-type:manage', reason: true },
      'ARCHIVED:restore': { to: 'ACTIVE', permission: 'permit-type:manage', reason: false },
    },
    PERMIT_TYPE_ACTIONS_REQUIRING_REASON,
  );
});

describe('permit type version workflow', () => {
  checkTable(
    PERMIT_TYPE_VERSION_WORKFLOW as unknown as Machine,
    PERMIT_TYPE_VERSION_STATUSES,
    PERMIT_TYPE_VERSION_ACTIONS,
    {
      'DRAFT:publish': { to: 'PUBLISHED', permission: 'permit-type:manage', reason: false },
      'PUBLISHED:retire': { to: 'RETIRED', permission: 'permit-type:manage', reason: true },
    },
    PERMIT_TYPE_VERSION_ACTIONS_REQUIRING_REASON,
  );

  it('records a publication as permit_type.version_published', () => {
    const rule = PERMIT_TYPE_VERSION_WORKFLOW.rule('DRAFT', 'publish');
    if (!rule) throw new Error('no rule');
    expect(
      PERMIT_TYPE_VERSION_WORKFLOW.auditEntry(rule, { type: 'permit_type', id: 'x' }).action,
    ).toBe('permit_type.version_published');
  });
});
