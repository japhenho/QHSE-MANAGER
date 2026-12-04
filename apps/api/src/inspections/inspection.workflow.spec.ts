import {
  INSPECTION_ACTIONS_REQUIRING_REASON,
  type InspectionAction,
  type InspectionStatus,
} from '@qhse/shared';
import { AppException } from '../common/errors/app.exception.js';
import { INSPECTION_WORKFLOW, type InspectionTransitionContext } from './inspection.workflow.js';

/** The expected table, written out: any difference with the module fails. */
const EXPECTED: Record<
  string,
  { to: InspectionStatus; permission: string; reason: boolean; inspectorOnly: boolean }
> = {
  'PLANNED:start': {
    to: 'IN_PROGRESS',
    permission: 'inspection:perform',
    reason: false,
    inspectorOnly: true,
  },
  'IN_PROGRESS:complete': {
    to: 'COMPLETED',
    permission: 'inspection:perform',
    reason: false,
    inspectorOnly: true,
  },
  'COMPLETED:close': {
    to: 'CLOSED',
    permission: 'inspection:manage',
    reason: false,
    inspectorOnly: false,
  },
  'PLANNED:cancel': {
    to: 'CANCELLED',
    permission: 'inspection:manage',
    reason: true,
    inspectorOnly: false,
  },
  'IN_PROGRESS:cancel': {
    to: 'CANCELLED',
    permission: 'inspection:manage',
    reason: true,
    inspectorOnly: false,
  },
};

const inspector: InspectionTransitionContext = { isInspector: true };
const other: InspectionTransitionContext = { isInspector: false };

function refusal(
  from: InspectionStatus,
  action: InspectionAction,
  extra: Partial<{
    context: InspectionTransitionContext;
    holds: () => boolean;
    reason: string | undefined;
  }> = {},
): unknown {
  try {
    INSPECTION_WORKFLOW.authorize({
      from,
      action,
      reason: 'motif',
      context: inspector,
      holds: () => true,
      ...extra,
    });
    return undefined;
  } catch (error) {
    if (!(error instanceof AppException)) throw error;
    return { status: error.getStatus(), ...(error.details as object) };
  }
}

describe('inspection state machine (lot P2-11)', () => {
  const cells = INSPECTION_WORKFLOW.states.flatMap((from) =>
    INSPECTION_WORKFLOW.actions.map((action) => ({ from, action })),
  );

  it.each(cells)('$from × $action is exactly as the table says', ({ from, action }) => {
    const expected = EXPECTED[`${from}:${action}`];
    const rule = INSPECTION_WORKFLOW.rule(from, action);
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
      expected.inspectorOnly ? { status: 403, reason: 'not_inspector' } : undefined,
    );
  });

  it('lists every rule of the module in the expected table', () => {
    expect(INSPECTION_WORKFLOW.rules.map((rule) => `${rule.from}:${rule.action}`).sort()).toEqual(
      Object.keys(EXPECTED).sort(),
    );
  });

  it('the shared list of actions needing a reason is that of the table', () => {
    const fromTable = new Set(
      INSPECTION_WORKFLOW.rules.filter((rule) => rule.requiresReason).map((rule) => rule.action),
    );
    expect([...fromTable].sort()).toEqual([...INSPECTION_ACTIONS_REQUIRING_REASON].sort());
  });

  it('leaves the answering to the inspector alone, whatever the permissions held', () => {
    expect(INSPECTION_WORKFLOW.available('IN_PROGRESS', other, () => true)).toEqual(['cancel']);
    expect(INSPECTION_WORKFLOW.available('IN_PROGRESS', inspector, () => true).sort()).toEqual([
      'cancel',
      'complete',
    ]);
  });

  it('leaves nothing to do on a closed or cancelled inspection', () => {
    expect(INSPECTION_WORKFLOW.available('CLOSED', inspector, () => true)).toEqual([]);
    expect(INSPECTION_WORKFLOW.available('CANCELLED', inspector, () => true)).toEqual([]);
  });
});
