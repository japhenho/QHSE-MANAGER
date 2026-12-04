import { describe, expect, it } from '@jest/globals';
import {
  CHECKLIST_ACTIONS,
  CHECKLIST_ACTIONS_REQUIRING_REASON,
  CHECKLIST_STATUSES,
  CHECKLIST_VERSION_ACTIONS,
  CHECKLIST_VERSION_ACTIONS_REQUIRING_REASON,
  CHECKLIST_VERSION_STATUSES,
} from '@qhse/shared';
import { AppException } from '../common/errors/app.exception.js';
import type { StateMachine } from '../workflow/state-machine.js';
import { CHECKLIST_VERSION_WORKFLOW, CHECKLIST_WORKFLOW } from './checklist.workflow.js';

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

describe('checklist template workflow', () => {
  checkTable(
    CHECKLIST_WORKFLOW as unknown as Machine,
    CHECKLIST_STATUSES,
    CHECKLIST_ACTIONS,
    {
      'ACTIVE:archive': { to: 'ARCHIVED', permission: 'checklist:manage', reason: true },
      'ARCHIVED:restore': { to: 'ACTIVE', permission: 'checklist:manage', reason: false },
    },
    CHECKLIST_ACTIONS_REQUIRING_REASON,
  );
});

describe('checklist version workflow', () => {
  checkTable(
    CHECKLIST_VERSION_WORKFLOW as unknown as Machine,
    CHECKLIST_VERSION_STATUSES,
    CHECKLIST_VERSION_ACTIONS,
    {
      'DRAFT:publish': { to: 'PUBLISHED', permission: 'checklist:manage', reason: false },
      'PUBLISHED:retire': { to: 'RETIRED', permission: 'checklist:manage', reason: true },
    },
    CHECKLIST_VERSION_ACTIONS_REQUIRING_REASON,
  );

  it('records a publication as checklist.version_published', () => {
    const rule = CHECKLIST_VERSION_WORKFLOW.rule('DRAFT', 'publish');
    if (!rule) throw new Error('no rule');
    expect(CHECKLIST_VERSION_WORKFLOW.auditEntry(rule, { type: 'checklist', id: 'x' }).action).toBe(
      'checklist.version_published',
    );
  });
});
