import {
  PERMISSIONS,
  PERMIT_ACTIONS,
  PERMIT_STATUSES,
  type PermitAction,
  type PermitStatus,
} from '@qhse/shared';
import { StateMachine } from '../workflow/state-machine.js';

export interface PermitTransitionContext {
  /**
   * The caller holds the permission of the step waiting for approvals and breaks no
   * separation of duties (`approvalConflict`). Holding the permission is checked first by
   * the service: without it, approving is simply forbidden.
   */
  mayApprove: boolean;
}

/**
 * Work permit state machine (lot P3-06). Permissions are checked on the permit's site.
 * `EXPIRED` is derived (planned end reached while approved, active or suspended): the
 * service starts from the status at the server's instant, so an expired permit is only
 * closed. What activation and resumption need from the version (window, task analysis,
 * checklist, lockout, performers) is checked by the service (`409` with the condition's
 * code) and again by the database trigger, like the approvals.
 *
 * `approve` records one approval of the pending step; the permit becomes `APPROVED` with
 * the last one, and stays `SUBMITTED` (event `approval_recorded`) before it. `extend`
 * keeps the permit active with a later end.
 *
 * | From      | Action   | To        | Permission       | Condition        | Reason |
 * | --------- | -------- | --------- | ---------------- | ---------------- | ------ |
 * | DRAFT     | submit   | SUBMITTED | `permit:manage`  | —                | no     |
 * | SUBMITTED | approve  | APPROVED  | — (step's)       | may approve      | no     |
 * | SUBMITTED | reject   | REJECTED  | — (step's)       | may approve      | yes    |
 * | APPROVED  | activate | ACTIVE    | `permit:manage`  | —                | no     |
 * | ACTIVE    | suspend  | SUSPENDED | `permit:manage`  | —                | yes    |
 * | SUSPENDED | resume   | ACTIVE    | `permit:manage`  | —                | no     |
 * | ACTIVE    | extend   | ACTIVE    | `permit:manage`  | —                | yes    |
 * | ACTIVE    | complete | COMPLETED | `permit:manage`  | —                | no     |
 * | SUSPENDED | complete | COMPLETED | `permit:manage`  | —                | no     |
 * | COMPLETED | close    | CLOSED    | `permit:approve` | —                | yes    |
 * | EXPIRED   | close    | CLOSED    | `permit:approve` | —                | yes    |
 */
export const PERMIT_WORKFLOW = new StateMachine<
  PermitStatus,
  PermitAction,
  PermitTransitionContext
>('permit', PERMIT_STATUSES, PERMIT_ACTIONS, [
  {
    from: 'DRAFT',
    action: 'submit',
    to: 'SUBMITTED',
    permission: PERMISSIONS.PERMIT_MANAGE,
    requiresReason: false,
    event: 'submitted',
  },
  {
    from: 'SUBMITTED',
    action: 'approve',
    to: 'APPROVED',
    permission: null,
    condition: (context) => context.mayApprove,
    refusal: 'separation_of_duties',
    requiresReason: false,
    event: 'approved',
  },
  {
    from: 'SUBMITTED',
    action: 'reject',
    to: 'REJECTED',
    permission: null,
    condition: (context) => context.mayApprove,
    refusal: 'separation_of_duties',
    requiresReason: true,
    event: 'rejected',
  },
  {
    from: 'APPROVED',
    action: 'activate',
    to: 'ACTIVE',
    permission: PERMISSIONS.PERMIT_MANAGE,
    requiresReason: false,
    event: 'activated',
  },
  {
    from: 'ACTIVE',
    action: 'suspend',
    to: 'SUSPENDED',
    permission: PERMISSIONS.PERMIT_MANAGE,
    requiresReason: true,
    event: 'suspended',
  },
  {
    from: 'SUSPENDED',
    action: 'resume',
    to: 'ACTIVE',
    permission: PERMISSIONS.PERMIT_MANAGE,
    requiresReason: false,
    event: 'resumed',
  },
  {
    from: 'ACTIVE',
    action: 'extend',
    to: 'ACTIVE',
    permission: PERMISSIONS.PERMIT_MANAGE,
    requiresReason: true,
    event: 'extended',
  },
  {
    from: 'ACTIVE',
    action: 'complete',
    to: 'COMPLETED',
    permission: PERMISSIONS.PERMIT_MANAGE,
    requiresReason: false,
    event: 'completed',
  },
  {
    from: 'SUSPENDED',
    action: 'complete',
    to: 'COMPLETED',
    permission: PERMISSIONS.PERMIT_MANAGE,
    requiresReason: false,
    event: 'completed',
  },
  {
    from: 'COMPLETED',
    action: 'close',
    to: 'CLOSED',
    permission: PERMISSIONS.PERMIT_APPROVE,
    requiresReason: true,
    event: 'closed',
  },
  {
    from: 'EXPIRED',
    action: 'close',
    to: 'CLOSED',
    permission: PERMISSIONS.PERMIT_APPROVE,
    requiresReason: true,
    event: 'closed',
  },
]);
