import { describe, expect, it } from '@jest/globals';
import {
  RISK_MATRIX_ACTIONS,
  RISK_MATRIX_ACTIONS_REQUIRING_REASON,
  RISK_MATRIX_VERSION_STATUSES,
  type RiskMatrixAction,
  type RiskMatrixVersionStatus,
} from '@qhse/shared';
import { AppException } from '../common/errors/app.exception.js';
import { RISK_MATRIX_WORKFLOW } from './risk-matrix.workflow.js';

/** The expected table, written out: any difference with the module fails. */
const EXPECTED: Record<string, { to: RiskMatrixVersionStatus; reason: boolean }> = {
  'DRAFT:publish': { to: 'PUBLISHED', reason: false },
  'PUBLISHED:retire': { to: 'RETIRED', reason: true },
};

function refusal(
  from: RiskMatrixVersionStatus,
  action: RiskMatrixAction,
  holds: boolean,
  reason: string | undefined = 'DÉMO motif',
): unknown {
  try {
    RISK_MATRIX_WORKFLOW.authorize({ from, action, reason, context: {}, holds: () => holds });
    return null;
  } catch (error) {
    if (!(error instanceof AppException)) throw error;
    return (error.details as { reason?: string } | undefined)?.reason;
  }
}

describe('risk matrix workflow', () => {
  const cases = RISK_MATRIX_VERSION_STATUSES.flatMap((from) =>
    RISK_MATRIX_ACTIONS.map((action) => [from, action] as const),
  );

  it.each(cases)('%s → %s follows the expected table', (from, action) => {
    const expected = EXPECTED[`${from}:${action}`];
    const rule = RISK_MATRIX_WORKFLOW.rule(from, action);
    if (!expected) {
      expect(rule).toBeUndefined();
      expect(refusal(from, action, true)).toBe('transition_not_allowed');
      return;
    }
    expect(rule?.to).toBe(expected.to);
    expect(rule?.permission).toBe('risk-matrix:manage');
    expect(rule?.requiresReason).toBe(expected.reason);
    expect(refusal(from, action, true)).toBeNull();
    expect(refusal(from, action, false)).toBe('transition_forbidden');
    expect(refusal(from, action, true, '')).toBe(expected.reason ? 'reason_required' : null);
  });

  it('lists the actions requiring a reason as the shared constant does', () => {
    const fromTable = RISK_MATRIX_WORKFLOW.rules
      .filter((rule) => rule.requiresReason)
      .map((rule) => rule.action);
    expect([...new Set(fromTable)].sort()).toEqual(
      [...RISK_MATRIX_ACTIONS_REQUIRING_REASON].sort(),
    );
  });

  it('never goes back: a retired version stays retired', () => {
    expect(RISK_MATRIX_WORKFLOW.available('RETIRED', {}, () => true)).toEqual([]);
    expect(RISK_MATRIX_WORKFLOW.leads('PUBLISHED', 'DRAFT')).toBe(false);
  });

  it('audits under the risk_matrix domain', () => {
    const rule = RISK_MATRIX_WORKFLOW.rule('PUBLISHED', 'retire');
    if (!rule) throw new Error('missing rule');
    expect(
      RISK_MATRIX_WORKFLOW.auditEntry(rule, { type: 'risk_matrix', id: 'm' }, ' DÉMO ', {
        versionNumber: 2,
      }),
    ).toEqual({
      action: 'risk_matrix.version_retired',
      resource: { type: 'risk_matrix', id: 'm' },
      transition: { from: 'PUBLISHED', to: 'RETIRED', reason: 'DÉMO' },
      metadata: { action: 'retire', versionNumber: 2 },
    });
  });
});
