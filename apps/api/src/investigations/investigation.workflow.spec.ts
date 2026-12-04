import {
  INVESTIGATION_ACTIONS_REQUIRING_REASON,
  type InvestigationAction,
  type InvestigationStatus,
  PERMISSIONS,
} from '@qhse/shared';
import { AppException } from '../common/errors/app.exception.js';
import {
  INVESTIGATION_WORKFLOW,
  type InvestigationTransitionContext,
} from './investigation.workflow.js';

const APPROVE = PERMISSIONS.INVESTIGATION_APPROVE;

/** The expected table, written out: any difference with the module fails. */
const EXPECTED: Record<
  string,
  { to: InvestigationStatus; permission: string | null; reason: boolean }
> = {
  'IN_PROGRESS:submit': { to: 'SUBMITTED', permission: null, reason: false },
  'SUBMITTED:approve': { to: 'APPROVED', permission: APPROVE, reason: false },
  'SUBMITTED:return': { to: 'IN_PROGRESS', permission: APPROVE, reason: true },
  'APPROVED:return': { to: 'IN_PROGRESS', permission: APPROVE, reason: true },
};

/** A caller for whom every condition holds: an approver off the team, the lead. */
const lead: InvestigationTransitionContext = {
  isLead: true,
  isOnTeam: true,
  selfApprovalAllowed: false,
  incidentInvestigating: true,
};
const approver: InvestigationTransitionContext = { ...lead, isLead: false, isOnTeam: false };

function refusal(
  from: InvestigationStatus,
  action: InvestigationAction,
  extra: Partial<{
    context: InvestigationTransitionContext;
    holds: () => boolean;
    reason: string | undefined;
  }> = {},
): unknown {
  try {
    INVESTIGATION_WORKFLOW.authorize({
      from,
      action,
      reason: 'motif',
      context: action === 'submit' ? lead : approver,
      holds: () => true,
      ...extra,
    });
    return undefined;
  } catch (error) {
    if (!(error instanceof AppException)) throw error;
    return { status: error.getStatus(), ...(error.details as object) };
  }
}

describe('investigation state machine (lot P2-05)', () => {
  const cells = INVESTIGATION_WORKFLOW.states.flatMap((from) =>
    INVESTIGATION_WORKFLOW.actions.map((action) => ({ from, action })),
  );

  it.each(cells)('$from × $action is exactly as the table says', ({ from, action }) => {
    const expected = EXPECTED[`${from}:${action}`];
    const rule = INVESTIGATION_WORKFLOW.rule(from, action);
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
    // Without its permission: 403 (a rule without permission ignores it). Without a
    // reason, where one is required: 400.
    expect(refusal(from, action, { holds: () => false })).toEqual(
      expected.permission === null ? undefined : { status: 403, reason: 'transition_forbidden' },
    );
    expect(refusal(from, action, { reason: undefined })).toEqual(
      expected.reason ? { status: 400, reason: 'reason_required' } : undefined,
    );
  });

  it('lists every rule of the module in the expected table', () => {
    expect(
      INVESTIGATION_WORKFLOW.rules.map((rule) => `${rule.from}:${rule.action}`).sort(),
    ).toEqual(Object.keys(EXPECTED).sort());
  });

  it('the shared list of actions needing a reason is that of the table', () => {
    const fromTable = new Set(
      INVESTIGATION_WORKFLOW.rules.filter((rule) => rule.requiresReason).map((rule) => rule.action),
    );
    expect([...fromTable].sort()).toEqual([...INVESTIGATION_ACTIONS_REQUIRING_REASON].sort());
  });

  it('only the lead submits, whatever the permissions held', () => {
    const member = { ...lead, isLead: false };
    expect(refusal('IN_PROGRESS', 'submit', { context: member })).toEqual({
      status: 403,
      reason: 'lead_only',
    });
  });

  it('separation of duties: the team approves only where the site allows it', () => {
    for (const context of [lead, { ...lead, isLead: false }]) {
      expect(refusal('SUBMITTED', 'approve', { context })).toEqual({
        status: 403,
        reason: 'separation_of_duties',
      });
      expect(
        refusal('SUBMITTED', 'approve', { context: { ...context, selfApprovalAllowed: true } }),
      ).toBeUndefined();
    }
  });

  it('an approved investigation is returned only while its incident is investigated', () => {
    expect(
      refusal('APPROVED', 'return', { context: { ...approver, incidentInvestigating: false } }),
    ).toEqual({ status: 403, reason: 'incident_moved_on' });
    expect(INVESTIGATION_WORKFLOW.available('APPROVED', approver, () => true)).toEqual(['return']);
  });
});
