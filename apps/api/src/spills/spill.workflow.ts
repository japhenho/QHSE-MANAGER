import {
  PERMISSIONS,
  SPILL_ACTIONS,
  SPILL_STATUSES,
  type SpillAction,
  type SpillStatus,
} from '@qhse/shared';
import { StateMachine } from '../workflow/state-machine.js';

/** No condition looks beyond the permission; what the data requires is checked by the service. */
export type SpillTransitionContext = Record<string, never>;

const MANAGE = PERMISSIONS.SPILL_MANAGE;

/**
 * Status of a spill (lot P4-07). The permission is checked on the spill's site. What
 * each forward step requires (measures, recovered quantity) is checked by the service
 * with `spillBlockers` (409) and redone by the database trigger. Closed, a spill accepts
 * nothing more.
 *
 * | From      | Action  | To        | Permission     | Reason |
 * | --------- | ------- | --------- | -------------- | ------ |
 * | DECLARED  | contain | CONTAINED | `spill:manage` | no     |
 * | CONTAINED | clean   | CLEANED   | `spill:manage` | no     |
 * | CONTAINED | return  | DECLARED  | `spill:manage` | yes    |
 * | CLEANED   | close   | CLOSED    | `spill:manage` | no     |
 * | CLEANED   | return  | CONTAINED | `spill:manage` | yes    |
 */
export const SPILL_WORKFLOW = new StateMachine<SpillStatus, SpillAction, SpillTransitionContext>(
  'spill',
  SPILL_STATUSES,
  SPILL_ACTIONS,
  [
    {
      from: 'DECLARED',
      action: 'contain',
      to: 'CONTAINED',
      permission: MANAGE,
      requiresReason: false,
      event: 'contained',
    },
    {
      from: 'CONTAINED',
      action: 'clean',
      to: 'CLEANED',
      permission: MANAGE,
      requiresReason: false,
      event: 'cleaned',
    },
    {
      from: 'CONTAINED',
      action: 'return',
      to: 'DECLARED',
      permission: MANAGE,
      requiresReason: true,
      event: 'returned',
    },
    {
      from: 'CLEANED',
      action: 'close',
      to: 'CLOSED',
      permission: MANAGE,
      requiresReason: false,
      event: 'closed',
    },
    {
      from: 'CLEANED',
      action: 'return',
      to: 'CONTAINED',
      permission: MANAGE,
      requiresReason: true,
      event: 'returned',
    },
  ],
);
