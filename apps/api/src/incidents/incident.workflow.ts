import {
  INCIDENT_ACTIONS,
  INCIDENT_STATUSES,
  type IncidentAction,
  type IncidentStatus,
  PERMISSIONS,
} from '@qhse/shared';
import { StateMachine } from '../workflow/state-machine.js';

/** What the conditions of the incident transitions look at. */
export interface IncidentTransitionContext {
  /** The caller reported the incident. */
  isReporter: boolean;
}

/**
 * Incident state machine. Lot P2-02: a draft is submitted by its reporter, who still
 * holds `incident:report` on the site. Lot P2-03 adds review, investigation, closure.
 *
 * | From  | Action | To        | Permission        | Reason | Condition    |
 * | ----- | ------ | --------- | ----------------- | ------ | ------------ |
 * | DRAFT | submit | SUBMITTED | `incident:report` | no     | the reporter |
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
]);
