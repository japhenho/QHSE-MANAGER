import {
  PERMISSIONS,
  QUALIFICATION_ACTIONS,
  QUALIFICATION_STATUSES,
  type QualificationAction,
  type QualificationStatus,
} from '@qhse/shared';
import { StateMachine } from '../workflow/state-machine.js';

/** No condition looks at anything beyond the permission. */
export type QualificationTransitionContext = Record<string, never>;

/**
 * Qualification state machine (lot P3-02). The permission is checked on the site of the
 * person. A withdrawn qualification accepts nothing: grant a new one instead.
 *
 * | From   | Action   | To        | Permission             | Reason |
 * | ------ | -------- | --------- | ---------------------- | ------ |
 * | ACTIVE | withdraw | WITHDRAWN | `qualification:manage` | yes    |
 */
export const QUALIFICATION_WORKFLOW = new StateMachine<
  QualificationStatus,
  QualificationAction,
  QualificationTransitionContext
>('qualification', QUALIFICATION_STATUSES, QUALIFICATION_ACTIONS, [
  {
    from: 'ACTIVE',
    action: 'withdraw',
    to: 'WITHDRAWN',
    permission: PERMISSIONS.QUALIFICATION_MANAGE,
    requiresReason: true,
    event: 'withdrawn',
  },
]);
