import { PERMISSIONS } from '@qhse/shared';
import { AppException } from '../common/errors/app.exception.js';
import { StateMachine, type TransitionRefusal } from './state-machine.js';

type State = 'OPEN' | 'REVIEW' | 'CLOSED';
type Action = 'send' | 'reject' | 'close';
interface Context {
  isAuthor: boolean;
}

const READ = PERMISSIONS.INCIDENT_READ;
const REPORT = PERMISSIONS.INCIDENT_REPORT;

const machine = new StateMachine<State, Action, Context>(
  'sample',
  ['OPEN', 'REVIEW', 'CLOSED'],
  ['send', 'reject', 'close'],
  [
    {
      from: 'OPEN',
      action: 'send',
      to: 'REVIEW',
      permission: REPORT,
      requiresReason: false,
      condition: (context) => context.isAuthor,
      event: 'sent',
    },
    {
      from: 'REVIEW',
      action: 'reject',
      to: 'OPEN',
      permission: READ,
      requiresReason: true,
      event: 'rejected',
    },
    {
      from: 'REVIEW',
      action: 'close',
      to: 'CLOSED',
      permission: READ,
      requiresReason: false,
      event: 'closed',
    },
  ],
);

function refusalOf(
  run: () => unknown,
):
  { status: number; reason: TransitionRefusal | 'separation_of_duties' | 'lead_only' } | undefined {
  try {
    run();
    return undefined;
  } catch (error) {
    if (!(error instanceof AppException)) throw error;
    return {
      status: error.getStatus(),
      reason: (error.details as { reason: TransitionRefusal }).reason,
    };
  }
}

const everything = { holds: () => true, context: { isAuthor: true }, reason: 'motif' };

describe('StateMachine', () => {
  it('allows exactly the listed transitions: every state × every action', () => {
    for (const from of machine.states) {
      for (const action of machine.actions) {
        const listed = machine.rule(from, action);
        const refusal = refusalOf(() => machine.authorize({ ...everything, from, action }));
        if (listed) expect(refusal).toBeUndefined();
        else expect(refusal).toEqual({ status: 409, reason: 'transition_not_allowed' });
      }
    }
  });

  it('leads from one state to another only through the table: every pair of states', () => {
    const pairs = machine.states.flatMap((from) => machine.states.map((to) => [from, to] as const));
    const reachable = pairs.filter(([from, to]) => machine.leads(from, to));
    expect(reachable).toEqual([
      ['OPEN', 'REVIEW'],
      ['REVIEW', 'OPEN'],
      ['REVIEW', 'CLOSED'],
    ]);
    // No state leads to itself, and nothing leaves CLOSED.
    for (const state of machine.states) expect(machine.leads(state, state)).toBe(false);
    expect(machine.states.some((to) => machine.leads('CLOSED', to))).toBe(false);
  });

  it('refuses a listed transition without its permission, or when its condition fails', () => {
    expect(
      refusalOf(() =>
        machine.authorize({
          ...everything,
          holds: (p) => p !== REPORT,
          from: 'OPEN',
          action: 'send',
        }),
      ),
    ).toEqual({ status: 403, reason: 'transition_forbidden' });
    expect(
      refusalOf(() =>
        machine.authorize({
          ...everything,
          context: { isAuthor: false },
          from: 'OPEN',
          action: 'send',
        }),
      ),
    ).toEqual({ status: 403, reason: 'transition_forbidden' });
  });

  it('gives the stated reason when a condition fails, never for a missing permission', () => {
    const strict = new StateMachine<State, Action, Context>(
      'sample',
      ['OPEN', 'REVIEW', 'CLOSED'],
      ['send', 'reject', 'close'],
      [
        {
          from: 'REVIEW',
          action: 'close',
          to: 'CLOSED',
          permission: READ,
          requiresReason: false,
          condition: (context) => !context.isAuthor,
          refusal: 'separation_of_duties',
          event: 'closed',
        },
      ],
    );
    const request = { ...everything, from: 'REVIEW', action: 'close' } as const;
    expect(refusalOf(() => strict.authorize(request))).toEqual({
      status: 403,
      reason: 'separation_of_duties',
    });
    expect(refusalOf(() => strict.authorize({ ...request, holds: () => false }))).toEqual({
      status: 403,
      reason: 'transition_forbidden',
    });
  });

  it('refuses a missing or blank reason where one is required', () => {
    for (const reason of [undefined, '', '   ']) {
      expect(
        refusalOf(() =>
          machine.authorize({ ...everything, reason, from: 'REVIEW', action: 'reject' }),
        ),
      ).toEqual({ status: 400, reason: 'reason_required' });
    }
  });

  it('lists the actions the caller may take now', () => {
    expect(machine.available('REVIEW', { isAuthor: false }, () => true)).toEqual([
      'reject',
      'close',
    ]);
    expect(machine.available('OPEN', { isAuthor: false }, () => true)).toEqual([]);
    expect(machine.available('CLOSED', { isAuthor: true }, () => true)).toEqual([]);
  });

  it('describes the audit event of a transition: before, after, reason', () => {
    const rule = machine.authorize({
      ...everything,
      from: 'REVIEW',
      action: 'reject',
      reason: ' Doublon ',
    });
    expect(machine.auditEntry(rule, { type: 'sample', id: 'x' }, ' Doublon ')).toEqual({
      action: 'sample.rejected',
      resource: { type: 'sample', id: 'x' },
      transition: { from: 'REVIEW', to: 'OPEN', reason: 'Doublon' },
      metadata: { action: 'reject' },
    });
  });

  it('lets a rule without permission be decided by its condition alone', () => {
    const byCondition = new StateMachine<State, Action, Context>(
      'sample',
      ['OPEN', 'REVIEW', 'CLOSED'],
      ['send', 'reject', 'close'],
      [
        {
          from: 'OPEN',
          action: 'send',
          to: 'REVIEW',
          permission: null,
          requiresReason: false,
          condition: (context) => context.isAuthor,
          refusal: 'lead_only',
          event: 'sent',
        },
      ],
    );
    const request = { ...everything, holds: () => false, from: 'OPEN', action: 'send' } as const;
    expect(refusalOf(() => byCondition.authorize(request))).toBeUndefined();
    expect(
      refusalOf(() => byCondition.authorize({ ...request, context: { isAuthor: false } })),
    ).toEqual({ status: 403, reason: 'lead_only' });
    expect(byCondition.available('OPEN', { isAuthor: true }, () => false)).toEqual(['send']);
    expect(byCondition.available('OPEN', { isAuthor: false }, () => true)).toEqual([]);
  });

  it('refuses an ill-formed table', () => {
    const rule = {
      from: 'OPEN',
      action: 'send',
      to: 'REVIEW',
      permission: READ,
      requiresReason: false,
      event: 'sent',
    } as const;
    expect(() => new StateMachine('bad', ['OPEN', 'REVIEW'], ['send'], [rule, rule])).toThrow(
      /two rules/,
    );
    expect(() => new StateMachine('bad', ['OPEN'], ['send'], [rule])).toThrow(/unknown state/);
    expect(() => new StateMachine('bad', ['OPEN', 'REVIEW'], ['other'], [rule])).toThrow(
      /unknown action/,
    );
    expect(
      () => new StateMachine('bad', ['OPEN', 'REVIEW'], ['send'], [{ ...rule, permission: null }]),
    ).toThrow(/neither permission nor condition/);
  });
});
