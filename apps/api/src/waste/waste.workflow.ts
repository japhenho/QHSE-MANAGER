import {
  PERMISSIONS,
  WASTE_LOT_ACTIONS,
  WASTE_LOT_STATUSES,
  type WasteLotAction,
  type WasteLotStatus,
} from '@qhse/shared';
import { StateMachine } from '../workflow/state-machine.js';

/** No condition looks beyond the permission. */
export type WasteLotTransitionContext = Record<string, never>;

/**
 * Status of a waste lot (lot P4-05). The permission is checked on the lot's site.
 * Removal (`REMOVED`) is written by the removal of a manifest (lot P4-06), never by an
 * action of the lot; a lot in an active manifest is not cancelled. Cancelled or
 * removed, a lot accepts nothing more (database trigger).
 *
 * | From     | Action | To        | Permission     | Reason |
 * | -------- | ------ | --------- | -------------- | ------ |
 * | IN_STOCK | cancel | CANCELLED | `waste:manage` | yes    |
 */
export const WASTE_LOT_WORKFLOW = new StateMachine<
  WasteLotStatus,
  WasteLotAction,
  WasteLotTransitionContext
>('waste_lot', WASTE_LOT_STATUSES, WASTE_LOT_ACTIONS, [
  {
    from: 'IN_STOCK',
    action: 'cancel',
    to: 'CANCELLED',
    permission: PERMISSIONS.WASTE_MANAGE,
    requiresReason: true,
    event: 'cancelled',
  },
]);
