import {
  INCIDENT_ACTIONS,
  INCIDENT_STATUSES,
  type IncidentAction,
  type IncidentStatus,
  PERMISSIONS,
} from '@qhse/shared';
import { StateMachine, type TransitionRule } from '../workflow/state-machine.js';

/** What the conditions of the incident transitions look at. */
export interface IncidentTransitionContext {
  /** The caller reported the incident. */
  isReporter: boolean;
  /** The site lets a reporter close their own incident (separation of duties, D-05). */
  selfClosureAllowed: boolean;
}

type Rule = TransitionRule<IncidentStatus, IncidentAction, IncidentTransitionContext>;

const QUALIFY = PERMISSIONS.INCIDENT_QUALIFY;
const CLOSE = PERMISSIONS.INCIDENT_CLOSE;
const REOPEN = PERMISSIONS.INCIDENT_REOPEN;

/** One rule per state an action starts from. */
function from(states: readonly IncidentStatus[], rule: Omit<Rule, 'from'>): Rule[] {
  return states.map((state) => ({ ...rule, from: state }));
}

/**
 * Incident state machine (lots P2-02, P2-03). Every permission is checked on the site of
 * the incident. Anything this table does not list is refused (409).
 *
 * | From                          | Action          | To              | Permission         | Reason | Condition                         |
 * | ----------------------------- | --------------- | --------------- | ------------------ | ------ | --------------------------------- |
 * | DRAFT                         | submit          | SUBMITTED       | `incident:report`  | no     | the reporter                      |
 * | SUBMITTED                     | review          | UNDER_REVIEW    | `incident:qualify` | no     |                                   |
 * | SUBMITTED, UNDER_REVIEW       | reject          | REJECTED        | `incident:qualify` | yes    |                                   |
 * | UNDER_REVIEW                  | investigate     | INVESTIGATING   | `incident:qualify` | no     | qualified (checked by the service)|
 * | UNDER_REVIEW, INVESTIGATING   | propose_closure | PENDING_CLOSURE | `incident:qualify` | no     | qualified (checked by the service)|
 * | PENDING_CLOSURE               | send_back       | UNDER_REVIEW    | `incident:close`   | yes    |                                   |
 * | PENDING_CLOSURE               | close           | CLOSED          | `incident:close`   | no     | not the reporter, unless the site allows it (`separation_of_duties`) |
 * | CLOSED, REJECTED              | reopen          | UNDER_REVIEW    | `incident:reopen`  | yes    |                                   |
 *
 * Reopening is a transition, not a state: the history shows it. A closed or rejected
 * incident accepts nothing else.
 */
export const INCIDENT_WORKFLOW = new StateMachine<
  IncidentStatus,
  IncidentAction,
  IncidentTransitionContext
>('incident', INCIDENT_STATUSES, INCIDENT_ACTIONS, [
  {
    from: 'DRAFT',
    action: 'submit',
    to: 'SUBMITTED',
    permission: PERMISSIONS.INCIDENT_REPORT,
    requiresReason: false,
    condition: (context) => context.isReporter,
    event: 'submitted',
  },
  {
    from: 'SUBMITTED',
    action: 'review',
    to: 'UNDER_REVIEW',
    permission: QUALIFY,
    requiresReason: false,
    event: 'review_started',
  },
  ...from(['SUBMITTED', 'UNDER_REVIEW'], {
    action: 'reject',
    to: 'REJECTED',
    permission: QUALIFY,
    requiresReason: true,
    event: 'rejected',
  }),
  {
    from: 'UNDER_REVIEW',
    action: 'investigate',
    to: 'INVESTIGATING',
    permission: QUALIFY,
    requiresReason: false,
    event: 'investigation_started',
  },
  ...from(['UNDER_REVIEW', 'INVESTIGATING'], {
    action: 'propose_closure',
    to: 'PENDING_CLOSURE',
    permission: QUALIFY,
    requiresReason: false,
    event: 'closure_proposed',
  }),
  {
    from: 'PENDING_CLOSURE',
    action: 'send_back',
    to: 'UNDER_REVIEW',
    permission: CLOSE,
    requiresReason: true,
    event: 'sent_back',
  },
  {
    from: 'PENDING_CLOSURE',
    action: 'close',
    to: 'CLOSED',
    permission: CLOSE,
    requiresReason: false,
    condition: (context) => context.selfClosureAllowed || !context.isReporter,
    refusal: 'separation_of_duties',
    event: 'closed',
  },
  ...from(['CLOSED', 'REJECTED'], {
    action: 'reopen',
    to: 'UNDER_REVIEW',
    permission: REOPEN,
    requiresReason: true,
    event: 'reopened',
  }),
]);

/** Actions that need a qualified incident (refused with 409 `not_qualified` otherwise). */
export const ACTIONS_NEEDING_QUALIFICATION: readonly IncidentAction[] = [
  'investigate',
  'propose_closure',
];
