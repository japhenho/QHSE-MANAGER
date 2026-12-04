import {
  INSPECTION_ACTIONS,
  INSPECTION_STATUSES,
  type InspectionAction,
  type InspectionStatus,
  PERMISSIONS,
} from '@qhse/shared';
import { StateMachine } from '../workflow/state-machine.js';

/** What the conditions of the inspection transitions look at. */
export interface InspectionTransitionContext {
  /** The caller is the inspection's inspector. */
  isInspector: boolean;
}

const isInspector = (context: InspectionTransitionContext) => context.isInspector;

/**
 * Inspection state machine (lot P2-11). Anything this table does not list is refused
 * (409). What completing needs (every required point answered, and photographed when the
 * point asks for it) depends on the data: checked by the service (409
 * `inspection_incomplete`) and by the database.
 *
 * | From        | Action   | To          | Permission         | Reason | Condition                      |
 * | ----------- | -------- | ----------- | ------------------ | ------ | ------------------------------ |
 * | PLANNED     | start    | IN_PROGRESS | inspection:perform | no     | the inspector (`not_inspector`) |
 * | IN_PROGRESS | complete | COMPLETED   | inspection:perform | no     | the inspector (`not_inspector`) |
 * | COMPLETED   | close    | CLOSED      | inspection:manage  | no     |                                |
 * | PLANNED     | cancel   | CANCELLED   | inspection:manage  | yes    |                                |
 * | IN_PROGRESS | cancel   | CANCELLED   | inspection:manage  | yes    |                                |
 */
export const INSPECTION_WORKFLOW = new StateMachine<
  InspectionStatus,
  InspectionAction,
  InspectionTransitionContext
>('inspection', INSPECTION_STATUSES, INSPECTION_ACTIONS, [
  {
    from: 'PLANNED',
    action: 'start',
    to: 'IN_PROGRESS',
    permission: PERMISSIONS.INSPECTION_PERFORM,
    requiresReason: false,
    condition: isInspector,
    refusal: 'not_inspector',
    event: 'started',
  },
  {
    from: 'IN_PROGRESS',
    action: 'complete',
    to: 'COMPLETED',
    permission: PERMISSIONS.INSPECTION_PERFORM,
    requiresReason: false,
    condition: isInspector,
    refusal: 'not_inspector',
    event: 'completed',
  },
  {
    from: 'COMPLETED',
    action: 'close',
    to: 'CLOSED',
    permission: PERMISSIONS.INSPECTION_MANAGE,
    requiresReason: false,
    event: 'closed',
  },
  ...(['PLANNED', 'IN_PROGRESS'] as const).map((from) => ({
    from,
    action: 'cancel' as const,
    to: 'CANCELLED' as const,
    permission: PERMISSIONS.INSPECTION_MANAGE,
    requiresReason: true,
    event: 'cancelled',
  })),
]);
