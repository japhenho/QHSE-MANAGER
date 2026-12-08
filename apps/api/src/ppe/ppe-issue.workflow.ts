import {
  PERMISSIONS,
  PPE_ISSUE_ACTIONS,
  PPE_ISSUE_STATUSES,
  type PpeIssueAction,
  type PpeIssueStatus,
} from '@qhse/shared';
import { StateMachine } from '../workflow/state-machine.js';

/** No condition looks at anything beyond the permission: dates are the service's. */
export type PpeIssueTransitionContext = Record<string, never>;

/**
 * PPE issue state machine (lot P3-11). The permission is checked on the issue's site.
 * The day of the return or the loss (not before the issue, not after today on the site's
 * calendar) is checked by the service. Returned or lost, an issue accepts nothing more
 * (database trigger).
 *
 * | From   | Action       | To       | Permission   | Reason |
 * | ------ | ------------ | -------- | ------------ | ------ |
 * | ISSUED | return       | RETURNED | `ppe:manage` | no     |
 * | ISSUED | declare_lost | LOST     | `ppe:manage` | yes    |
 */
export const PPE_ISSUE_WORKFLOW = new StateMachine<
  PpeIssueStatus,
  PpeIssueAction,
  PpeIssueTransitionContext
>('ppe_issue', PPE_ISSUE_STATUSES, PPE_ISSUE_ACTIONS, [
  {
    from: 'ISSUED',
    action: 'return',
    to: 'RETURNED',
    permission: PERMISSIONS.PPE_MANAGE,
    requiresReason: false,
    event: 'returned',
  },
  {
    from: 'ISSUED',
    action: 'declare_lost',
    to: 'LOST',
    permission: PERMISSIONS.PPE_MANAGE,
    requiresReason: true,
    event: 'lost',
  },
]);
