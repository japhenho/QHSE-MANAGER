import {
  INVESTIGATION_ACTIONS,
  INVESTIGATION_STATUSES,
  type InvestigationAction,
  type InvestigationStatus,
  PERMISSIONS,
} from '@qhse/shared';
import { StateMachine } from '../workflow/state-machine.js';

/** What the conditions of the investigation transitions look at. */
export interface InvestigationTransitionContext {
  /** The caller leads the investigation. */
  isLead: boolean;
  /** The caller leads it, or is or was a member of its team. */
  isOnTeam: boolean;
  /** The site lets the team approve its own investigation (separation of duties, D-05). */
  selfApprovalAllowed: boolean;
  /** The incident is still under investigation. */
  incidentInvestigating: boolean;
}

const APPROVE = PERMISSIONS.INVESTIGATION_APPROVE;

/**
 * Investigation state machine (lot P2-05). Permissions are checked on the site of the
 * incident. Anything this table does not list is refused (409).
 *
 * | From        | Action  | To          | Permission              | Reason | Condition                                                   |
 * | ----------- | ------- | ----------- | ----------------------- | ------ | ----------------------------------------------------------- |
 * | IN_PROGRESS | submit  | SUBMITTED   | —                       | no     | the lead (`lead_only`); complete (checked by the service)   |
 * | SUBMITTED   | approve | APPROVED    | `investigation:approve` | no     | not on the team, unless the site allows it (`separation_of_duties`) |
 * | SUBMITTED   | return  | IN_PROGRESS | `investigation:approve` | yes    |                                                             |
 * | APPROVED    | return  | IN_PROGRESS | `investigation:approve` | yes    | the incident is still investigated (`incident_moved_on`)    |
 *
 * Returning is a transition, not a state: the history shows it.
 */
export const INVESTIGATION_WORKFLOW = new StateMachine<
  InvestigationStatus,
  InvestigationAction,
  InvestigationTransitionContext
>('investigation', INVESTIGATION_STATUSES, INVESTIGATION_ACTIONS, [
  {
    from: 'IN_PROGRESS',
    action: 'submit',
    to: 'SUBMITTED',
    permission: null,
    requiresReason: false,
    condition: (context) => context.isLead,
    refusal: 'lead_only',
    event: 'submitted',
  },
  {
    from: 'SUBMITTED',
    action: 'approve',
    to: 'APPROVED',
    permission: APPROVE,
    requiresReason: false,
    condition: (context) => context.selfApprovalAllowed || !context.isOnTeam,
    refusal: 'separation_of_duties',
    event: 'approved',
  },
  {
    from: 'SUBMITTED',
    action: 'return',
    to: 'IN_PROGRESS',
    permission: APPROVE,
    requiresReason: true,
    event: 'returned',
  },
  {
    from: 'APPROVED',
    action: 'return',
    to: 'IN_PROGRESS',
    permission: APPROVE,
    requiresReason: true,
    condition: (context) => context.incidentInvestigating,
    refusal: 'incident_moved_on',
    event: 'returned',
  },
]);
