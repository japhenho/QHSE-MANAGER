import { CAPA_ACTIONS, CAPA_STATUSES, type CapaAction, type CapaStatus } from '@qhse/shared';
import { StateMachine } from '../workflow/state-machine.js';

/** What the conditions of the CAPA transitions look at. */
export interface CapaTransitionContext {
  /** The caller owns the action. */
  isOwner: boolean;
}

/**
 * CAPA state machine, lot P2-06 part (P2-07 adds completion, verification, closure,
 * cancellation and reopening). Anything this table does not list is refused (409).
 *
 * | From | Action | To          | Permission | Reason | Condition                 |
 * | ---- | ------ | ----------- | ---------- | ------ | ------------------------- |
 * | OPEN | start  | IN_PROGRESS | —          | no     | the owner (`owner_only`)  |
 */
export const CAPA_WORKFLOW = new StateMachine<CapaStatus, CapaAction, CapaTransitionContext>(
  'capa',
  CAPA_STATUSES,
  CAPA_ACTIONS,
  [
    {
      from: 'OPEN',
      action: 'start',
      to: 'IN_PROGRESS',
      permission: null,
      requiresReason: false,
      condition: (context) => context.isOwner,
      refusal: 'owner_only',
      event: 'started',
    },
  ],
);
