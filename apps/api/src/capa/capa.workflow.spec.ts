import { CAPA_ACTIONS_REQUIRING_REASON, type CapaAction, type CapaStatus } from '@qhse/shared';
import { AppException } from '../common/errors/app.exception.js';
import { CAPA_WORKFLOW, type CapaTransitionContext } from './capa.workflow.js';

/** The expected table, written out: any difference with the module fails. */
type Who = 'owner' | 'notOwner' | 'anyone';
const EXPECTED: Record<
  string,
  { to: CapaStatus; permission: string | null; reason: boolean; who: Who }
> = {
  'OPEN:start': { to: 'IN_PROGRESS', permission: null, reason: false, who: 'owner' },
  'IN_PROGRESS:complete': { to: 'COMPLETED', permission: null, reason: true, who: 'owner' },
  'COMPLETED:verify_effective': {
    to: 'VERIFIED',
    permission: 'capa:verify',
    reason: true,
    who: 'notOwner',
  },
  'COMPLETED:verify_ineffective': {
    to: 'IN_PROGRESS',
    permission: 'capa:verify',
    reason: true,
    who: 'notOwner',
  },
  'COMPLETED:close': { to: 'CLOSED', permission: 'capa:close', reason: false, who: 'anyone' },
  'VERIFIED:close': { to: 'CLOSED', permission: 'capa:close', reason: false, who: 'anyone' },
  'OPEN:cancel': { to: 'CANCELLED', permission: 'capa:manage', reason: true, who: 'anyone' },
  'IN_PROGRESS:cancel': {
    to: 'CANCELLED',
    permission: 'capa:manage',
    reason: true,
    who: 'anyone',
  },
  'COMPLETED:cancel': { to: 'CANCELLED', permission: 'capa:manage', reason: true, who: 'anyone' },
  'CLOSED:reopen': { to: 'IN_PROGRESS', permission: 'capa:reopen', reason: true, who: 'anyone' },
  'CANCELLED:reopen': { to: 'OPEN', permission: 'capa:reopen', reason: true, who: 'anyone' },
};

const owner: CapaTransitionContext = { isOwner: true };
const other: CapaTransitionContext = { isOwner: false };
const REFUSAL: Record<Who, string | undefined> = {
  owner: 'owner_only',
  notOwner: 'verifier_is_owner',
  anyone: undefined,
};

function refusal(
  from: CapaStatus,
  action: CapaAction,
  extra: Partial<{
    context: CapaTransitionContext;
    holds: () => boolean;
    reason: string | undefined;
  }> = {},
): unknown {
  try {
    CAPA_WORKFLOW.authorize({
      from,
      action,
      reason: 'motif',
      context: owner,
      holds: () => true,
      ...extra,
    });
    return undefined;
  } catch (error) {
    if (!(error instanceof AppException)) throw error;
    return { status: error.getStatus(), ...(error.details as object) };
  }
}

describe('CAPA state machine (lots P2-06, P2-07)', () => {
  const cells = CAPA_WORKFLOW.states.flatMap((from) =>
    CAPA_WORKFLOW.actions.map((action) => ({ from, action })),
  );

  it.each(cells)('$from × $action is exactly as the table says', ({ from, action }) => {
    const expected = EXPECTED[`${from}:${action}`];
    const rule = CAPA_WORKFLOW.rule(from, action);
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
    const allowed = expected.who === 'notOwner' ? other : owner;
    const refused = expected.who === 'notOwner' ? owner : other;
    expect(refusal(from, action, { context: allowed })).toBeUndefined();
    expect(refusal(from, action, { context: allowed, holds: () => false })).toEqual(
      expected.permission === null ? undefined : { status: 403, reason: 'transition_forbidden' },
    );
    expect(refusal(from, action, { context: allowed, reason: undefined })).toEqual(
      expected.reason ? { status: 400, reason: 'reason_required' } : undefined,
    );
    const condition = REFUSAL[expected.who];
    expect(refusal(from, action, { context: refused })).toEqual(
      condition ? { status: 403, reason: condition } : undefined,
    );
  });

  it('lists every rule of the module in the expected table', () => {
    expect(CAPA_WORKFLOW.rules.map((rule) => `${rule.from}:${rule.action}`).sort()).toEqual(
      Object.keys(EXPECTED).sort(),
    );
  });

  it('the shared list of actions needing a reason is that of the table', () => {
    const fromTable = new Set(
      CAPA_WORKFLOW.rules.filter((rule) => rule.requiresReason).map((rule) => rule.action),
    );
    expect([...fromTable].sort()).toEqual([...CAPA_ACTIONS_REQUIRING_REASON].sort());
  });

  it('only the owner starts the action, whatever the permissions held', () => {
    expect(refusal('OPEN', 'start', { context: { isOwner: false } })).toEqual({
      status: 403,
      reason: 'owner_only',
    });
    expect(CAPA_WORKFLOW.available('OPEN', { isOwner: false }, () => true)).toEqual(['cancel']);
  });

  it('never lets the owner verify their own action, whatever the permissions held', () => {
    expect(CAPA_WORKFLOW.available('COMPLETED', owner, () => true).sort()).toEqual([
      'cancel',
      'close',
    ]);
    expect(CAPA_WORKFLOW.available('COMPLETED', other, () => true).sort()).toEqual([
      'cancel',
      'close',
      'verify_effective',
      'verify_ineffective',
    ]);
  });

  it('leaves a closed action only to be reopened', () => {
    expect(CAPA_WORKFLOW.available('CLOSED', owner, () => true)).toEqual(['reopen']);
  });
});
