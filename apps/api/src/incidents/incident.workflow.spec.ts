import {
  INCIDENT_ACTIONS_REQUIRING_REASON,
  type IncidentAction,
  type IncidentStatus,
  PERMISSIONS,
} from '@qhse/shared';
import { AppException } from '../common/errors/app.exception.js';
import { INCIDENT_WORKFLOW } from './incident.workflow.js';

/** The expected table, written out: any difference with the module fails. */
const EXPECTED: Record<string, { to: IncidentStatus; permission: string; reason: boolean }> = {
  'DRAFT:submit': { to: 'SUBMITTED', permission: PERMISSIONS.INCIDENT_REPORT, reason: false },
  'SUBMITTED:review': {
    to: 'UNDER_REVIEW',
    permission: PERMISSIONS.INCIDENT_QUALIFY,
    reason: false,
  },
  'SUBMITTED:reject': { to: 'REJECTED', permission: PERMISSIONS.INCIDENT_QUALIFY, reason: true },
  'UNDER_REVIEW:reject': { to: 'REJECTED', permission: PERMISSIONS.INCIDENT_QUALIFY, reason: true },
  'UNDER_REVIEW:investigate': {
    to: 'INVESTIGATING',
    permission: PERMISSIONS.INCIDENT_QUALIFY,
    reason: false,
  },
  'UNDER_REVIEW:propose_closure': {
    to: 'PENDING_CLOSURE',
    permission: PERMISSIONS.INCIDENT_QUALIFY,
    reason: false,
  },
  'INVESTIGATING:propose_closure': {
    to: 'PENDING_CLOSURE',
    permission: PERMISSIONS.INCIDENT_QUALIFY,
    reason: false,
  },
  'PENDING_CLOSURE:send_back': {
    to: 'UNDER_REVIEW',
    permission: PERMISSIONS.INCIDENT_CLOSE,
    reason: true,
  },
  'PENDING_CLOSURE:close': { to: 'CLOSED', permission: PERMISSIONS.INCIDENT_CLOSE, reason: false },
  'CLOSED:reopen': { to: 'UNDER_REVIEW', permission: PERMISSIONS.INCIDENT_REOPEN, reason: true },
  'REJECTED:reopen': { to: 'UNDER_REVIEW', permission: PERMISSIONS.INCIDENT_REOPEN, reason: true },
};

const context = { isReporter: false, selfClosureAllowed: false };

function refusal(from: IncidentStatus, action: IncidentAction, extra = {}): unknown {
  try {
    INCIDENT_WORKFLOW.authorize({
      from,
      action,
      reason: 'motif',
      context,
      holds: () => true,
      ...extra,
    });
    return undefined;
  } catch (error) {
    if (!(error instanceof AppException)) throw error;
    return { status: error.getStatus(), ...(error.details as object) };
  }
}

describe('incident state machine (lots P2-02, P2-03)', () => {
  const cells = INCIDENT_WORKFLOW.states.flatMap((from) =>
    INCIDENT_WORKFLOW.actions.map((action) => ({ from, action })),
  );

  it.each(cells)('$from × $action is exactly as the table says', ({ from, action }) => {
    const expected = EXPECTED[`${from}:${action}`];
    const rule = INCIDENT_WORKFLOW.rule(from, action);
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
    // Without its permission: 403. Without a reason, where one is required: 400.
    const ctx = action === 'submit' ? { isReporter: true, selfClosureAllowed: false } : context;
    expect(refusal(from, action, { context: ctx, holds: () => false })).toEqual({
      status: 403,
      reason: 'transition_forbidden',
    });
    expect(refusal(from, action, { context: ctx, reason: undefined })).toEqual(
      expected.reason ? { status: 400, reason: 'reason_required' } : undefined,
    );
  });

  it('lists every rule of the module in the expected table', () => {
    expect(INCIDENT_WORKFLOW.rules.map((rule) => `${rule.from}:${rule.action}`).sort()).toEqual(
      Object.keys(EXPECTED).sort(),
    );
  });

  it('the shared list of actions needing a reason is that of the table', () => {
    const fromTable = new Set(
      INCIDENT_WORKFLOW.rules.filter((rule) => rule.requiresReason).map((rule) => rule.action),
    );
    expect([...fromTable].sort()).toEqual([...INCIDENT_ACTIONS_REQUIRING_REASON].sort());
  });

  it('a closed or rejected incident only reopens', () => {
    for (const state of ['CLOSED', 'REJECTED'] as const) {
      expect(INCIDENT_WORKFLOW.available(state, context, () => true)).toEqual(['reopen']);
    }
  });

  it('submits a draft for its reporter only', () => {
    expect(refusal('DRAFT', 'submit')).toEqual({ status: 403, reason: 'transition_forbidden' });
  });

  it('separation of duties: the reporter closes only where the site allows it', () => {
    const reporter = { isReporter: true, selfClosureAllowed: false };
    expect(refusal('PENDING_CLOSURE', 'close', { context: reporter })).toEqual({
      status: 403,
      reason: 'separation_of_duties',
    });
    expect(
      refusal('PENDING_CLOSURE', 'close', { context: { ...reporter, selfClosureAllowed: true } }),
    ).toBeUndefined();
    expect(refusal('PENDING_CLOSURE', 'close')).toBeUndefined();
  });
});
