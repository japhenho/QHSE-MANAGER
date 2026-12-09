import {
  ISOLATION_POINT_ACTIONS,
  ISOLATION_POINT_STATUSES,
  PERMISSIONS,
  type IsolationPointAction,
  type IsolationPointStatus,
} from '@qhse/shared';
import { StateMachine } from '../workflow/state-machine.js';

export interface IsolationPointContext {
  /** The caller is not the person who applied the point. */
  notApplier: boolean;
}

/**
 * Isolation point state machine (lot P3-07), recorded in the history of its permit
 * (`permit.isolation_*`). Permissions are checked on the permit's site. Whether the
 * permit's status allows the action (`isolationAllowedOnPermit`) is checked by the
 * service first (`409 isolation_not_allowed`) and again by the database trigger.
 *
 * | From     | Action | To        | Permission       | Condition       | Reason |
 * | -------- | ------ | --------- | ---------------- | --------------- | ------ |
 * | PLANNED  | apply  | APPLIED   | `permit:lockout` | —               | no     |
 * | APPLIED  | verify | VERIFIED  | `permit:lockout` | not the applier | no     |
 * | APPLIED  | remove | REMOVED   | `permit:lockout` | —               | no     |
 * | VERIFIED | remove | REMOVED   | `permit:lockout` | —               | no     |
 * | PLANNED  | cancel | CANCELLED | `permit:manage`  | —               | yes    |
 */
export const ISOLATION_POINT_WORKFLOW = new StateMachine<
  IsolationPointStatus,
  IsolationPointAction,
  IsolationPointContext
>('permit', ISOLATION_POINT_STATUSES, ISOLATION_POINT_ACTIONS, [
  {
    from: 'PLANNED',
    action: 'apply',
    to: 'APPLIED',
    permission: PERMISSIONS.PERMIT_LOCKOUT,
    requiresReason: false,
    event: 'isolation_applied',
  },
  {
    from: 'APPLIED',
    action: 'verify',
    to: 'VERIFIED',
    permission: PERMISSIONS.PERMIT_LOCKOUT,
    condition: (context) => context.notApplier,
    refusal: 'separation_of_duties',
    requiresReason: false,
    event: 'isolation_verified',
  },
  {
    from: 'APPLIED',
    action: 'remove',
    to: 'REMOVED',
    permission: PERMISSIONS.PERMIT_LOCKOUT,
    requiresReason: false,
    event: 'isolation_removed',
  },
  {
    from: 'VERIFIED',
    action: 'remove',
    to: 'REMOVED',
    permission: PERMISSIONS.PERMIT_LOCKOUT,
    requiresReason: false,
    event: 'isolation_removed',
  },
  {
    from: 'PLANNED',
    action: 'cancel',
    to: 'CANCELLED',
    permission: PERMISSIONS.PERMIT_MANAGE,
    requiresReason: true,
    event: 'isolation_cancelled',
  },
]);
