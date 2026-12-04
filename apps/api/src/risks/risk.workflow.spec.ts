import { describe, expect, it } from '@jest/globals';
import {
  RISK_ACTIONS,
  RISK_ACTIONS_REQUIRING_REASON,
  RISK_ASSESSMENT_ACTIONS,
  RISK_ASSESSMENT_ACTIONS_REQUIRING_REASON,
  RISK_ASSESSMENT_STATUSES,
  RISK_STATUSES,
} from '@qhse/shared';
import { AppException } from '../common/errors/app.exception.js';
import type { StateMachine } from '../workflow/state-machine.js';
import { RISK_ASSESSMENT_WORKFLOW, RISK_WORKFLOW } from './risk.workflow.js';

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

describe('risk workflow', () => {
  checkTable(
    RISK_WORKFLOW as unknown as Machine,
    RISK_STATUSES,
    RISK_ACTIONS,
    {
      'ACTIVE:archive': { to: 'ARCHIVED', permission: 'risk:manage', reason: true },
      'ARCHIVED:restore': { to: 'ACTIVE', permission: 'risk:manage', reason: false },
    },
    RISK_ACTIONS_REQUIRING_REASON,
  );
});

describe('risk assessment workflow', () => {
  checkTable(
    RISK_ASSESSMENT_WORKFLOW as unknown as Machine,
    RISK_ASSESSMENT_STATUSES,
    RISK_ASSESSMENT_ACTIONS,
    { 'DRAFT:validate': { to: 'VALIDATED', permission: 'risk:validate', reason: false } },
    RISK_ASSESSMENT_ACTIONS_REQUIRING_REASON,
  );

  it('records the validation as risk.assessment_validated', () => {
    const rule = RISK_ASSESSMENT_WORKFLOW.rule('DRAFT', 'validate');
    if (!rule) throw new Error('no rule');
    expect(RISK_ASSESSMENT_WORKFLOW.auditEntry(rule, { type: 'risk', id: 'x' }).action).toBe(
      'risk.assessment_validated',
    );
  });
});
