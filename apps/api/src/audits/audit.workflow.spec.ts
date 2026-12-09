import { AUDIT_ACTIONS_REQUIRING_REASON, type AuditAction, type AuditStatus } from '@qhse/shared';
import { AppException } from '../common/errors/app.exception.js';
import { AUDIT_WORKFLOW, type AuditTransitionContext } from './audit.workflow.js';

/** The expected table, written out: any difference with the module fails. */
const EXPECTED: Record<
  string,
  { to: AuditStatus; permission: string; reason: boolean; leadOnly: boolean }
> = {
  'PLANNED:start': {
    to: 'IN_PROGRESS',
    permission: 'audit:perform',
    reason: false,
    leadOnly: true,
  },
  'IN_PROGRESS:complete': {
    to: 'COMPLETED',
    permission: 'audit:perform',
    reason: false,
    leadOnly: true,
  },
  'COMPLETED:close': {
    to: 'CLOSED',
    permission: 'audit:manage',
    reason: false,
    leadOnly: false,
  },
  'PLANNED:cancel': {
    to: 'CANCELLED',
    permission: 'audit:manage',
    reason: true,
    leadOnly: false,
  },
  'IN_PROGRESS:cancel': {
    to: 'CANCELLED',
    permission: 'audit:manage',
    reason: true,
    leadOnly: false,
  },
};

const lead: AuditTransitionContext = { isLead: true };
const other: AuditTransitionContext = { isLead: false };

function refusal(
  from: AuditStatus,
  action: AuditAction,
  extra: Partial<{
    context: AuditTransitionContext;
    holds: () => boolean;
    reason: string | undefined;
  }> = {},
): unknown {
  try {
    AUDIT_WORKFLOW.authorize({
      from,
      action,
      reason: 'motif',
      context: lead,
      holds: () => true,
      ...extra,
    });
    return undefined;
  } catch (error) {
    if (!(error instanceof AppException)) throw error;
    return { status: error.getStatus(), ...(error.details as object) };
  }
}

describe('audit state machine (lot P3-09)', () => {
  const cells = AUDIT_WORKFLOW.states.flatMap((from) =>
    AUDIT_WORKFLOW.actions.map((action) => ({ from, action })),
  );

  it.each(cells)('$from × $action is exactly as the table says', ({ from, action }) => {
    const expected = EXPECTED[`${from}:${action}`];
    const rule = AUDIT_WORKFLOW.rule(from, action);
    if (!expected) {
      expect(rule).toBeUndefined();
      expect(refusal(from, action)).toEqual({ status: 409, reason: 'transition_not_allowed' });
      return;
    }
    expect(rule).toMatchObject({
      to: expected.to,
      permission: expected.permission,
      requiresReason: expected.reason,
    });
    expect(refusal(from, action)).toBeUndefined();
    expect(refusal(from, action, { holds: () => false })).toEqual({
      status: 403,
      reason: 'transition_forbidden',
    });
    expect(refusal(from, action, { reason: undefined })).toEqual(
      expected.reason ? { status: 400, reason: 'reason_required' } : undefined,
    );
    expect(refusal(from, action, { context: other })).toEqual(
      expected.leadOnly ? { status: 403, reason: 'not_lead_auditor' } : undefined,
    );
  });

  it('lists every rule of the module in the expected table', () => {
    expect(AUDIT_WORKFLOW.rules.map((rule) => `${rule.from}:${rule.action}`).sort()).toEqual(
      Object.keys(EXPECTED).sort(),
    );
  });

  it('the shared list of actions needing a reason is that of the table', () => {
    const fromTable = new Set(
      AUDIT_WORKFLOW.rules.filter((rule) => rule.requiresReason).map((rule) => rule.action),
    );
    expect([...fromTable].sort()).toEqual([...AUDIT_ACTIONS_REQUIRING_REASON].sort());
  });

  it('leaves completing to the lead alone, whatever the permissions held', () => {
    expect(AUDIT_WORKFLOW.available('IN_PROGRESS', other, () => true)).toEqual(['cancel']);
    expect(AUDIT_WORKFLOW.available('IN_PROGRESS', lead, () => true).sort()).toEqual([
      'cancel',
      'complete',
    ]);
  });

  it('leaves nothing to do on a closed or cancelled audit', () => {
    expect(AUDIT_WORKFLOW.available('CLOSED', lead, () => true)).toEqual([]);
    expect(AUDIT_WORKFLOW.available('CANCELLED', lead, () => true)).toEqual([]);
  });
});
