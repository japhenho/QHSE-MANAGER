import {
  EQUIPMENT_ACTIONS,
  EQUIPMENT_STATUSES,
  type EquipmentAction,
  type EquipmentStatus,
  PERMISSIONS,
} from '@qhse/shared';
import { StateMachine } from '../workflow/state-machine.js';

/** No condition looks beyond the permission. */
export type EquipmentTransitionContext = Record<string, never>;

/**
 * Status of a piece of equipment (lot P4-01). The permission is checked on the
 * equipment's site. Decommissioned, it accepts nothing more (database trigger).
 *
 * | From           | Action              | To             | Permission         | Reason |
 * | -------------- | ------------------- | -------------- | ------------------ | ------ |
 * | IN_SERVICE     | take_out_of_service | OUT_OF_SERVICE | `equipment:manage` | yes    |
 * | OUT_OF_SERVICE | return_to_service   | IN_SERVICE     | `equipment:manage` | yes    |
 * | IN_SERVICE     | decommission        | DECOMMISSIONED | `equipment:manage` | yes    |
 * | OUT_OF_SERVICE | decommission        | DECOMMISSIONED | `equipment:manage` | yes    |
 */
export const EQUIPMENT_WORKFLOW = new StateMachine<
  EquipmentStatus,
  EquipmentAction,
  EquipmentTransitionContext
>('equipment', EQUIPMENT_STATUSES, EQUIPMENT_ACTIONS, [
  {
    from: 'IN_SERVICE',
    action: 'take_out_of_service',
    to: 'OUT_OF_SERVICE',
    permission: PERMISSIONS.EQUIPMENT_MANAGE,
    requiresReason: true,
    event: 'taken_out_of_service',
  },
  {
    from: 'OUT_OF_SERVICE',
    action: 'return_to_service',
    to: 'IN_SERVICE',
    permission: PERMISSIONS.EQUIPMENT_MANAGE,
    requiresReason: true,
    event: 'returned_to_service',
  },
  {
    from: 'IN_SERVICE',
    action: 'decommission',
    to: 'DECOMMISSIONED',
    permission: PERMISSIONS.EQUIPMENT_MANAGE,
    requiresReason: true,
    event: 'decommissioned',
  },
  {
    from: 'OUT_OF_SERVICE',
    action: 'decommission',
    to: 'DECOMMISSIONED',
    permission: PERMISSIONS.EQUIPMENT_MANAGE,
    requiresReason: true,
    event: 'decommissioned',
  },
]);
