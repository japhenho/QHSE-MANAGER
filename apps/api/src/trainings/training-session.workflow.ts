import {
  PERMISSIONS,
  TRAINING_SESSION_ACTIONS,
  TRAINING_SESSION_STATUSES,
  type TrainingSessionAction,
  type TrainingSessionStatus,
} from '@qhse/shared';
import { StateMachine } from '../workflow/state-machine.js';

/** No condition looks at anything beyond the permission: data checks are the service's. */
export type TrainingSessionTransitionContext = Record<string, never>;

/**
 * Training session state machine (lot P3-03). Permissions are checked on the session's
 * site. What the validation needs from the data (session over, attendance and results
 * known, at least one participant) is checked by the service (`409`), and again by the
 * database trigger. A validated or cancelled session accepts nothing more.
 *
 * | From    | Action   | To        | Permission          | Reason |
 * | ------- | -------- | --------- | ------------------- | ------ |
 * | PLANNED | validate | VALIDATED | `training:validate` | no     |
 * | PLANNED | cancel   | CANCELLED | `training:manage`   | yes    |
 */
export const TRAINING_SESSION_WORKFLOW = new StateMachine<
  TrainingSessionStatus,
  TrainingSessionAction,
  TrainingSessionTransitionContext
>('training_session', TRAINING_SESSION_STATUSES, TRAINING_SESSION_ACTIONS, [
  {
    from: 'PLANNED',
    action: 'validate',
    to: 'VALIDATED',
    permission: PERMISSIONS.TRAINING_VALIDATE,
    requiresReason: false,
    event: 'validated',
  },
  {
    from: 'PLANNED',
    action: 'cancel',
    to: 'CANCELLED',
    permission: PERMISSIONS.TRAINING_MANAGE,
    requiresReason: true,
    event: 'cancelled',
  },
]);
