import {
  PERMISSIONS,
  WASTE_MANIFEST_ACTIONS,
  WASTE_MANIFEST_STATUSES,
  type WasteManifestAction,
  type WasteManifestStatus,
} from '@qhse/shared';
import { StateMachine } from '../workflow/state-machine.js';

/** No condition looks beyond the permission; data blockers are checked by the service. */
export type WasteManifestTransitionContext = Record<string, never>;

/**
 * Status of a removal manifest (lot P4-06). The permission is checked on the manifest's
 * site. What the data must hold before each step (lots and a qualified collector before
 * removal, the receipt before reception, a receipt file before closure) is checked by
 * the service (409) and redone by the database trigger.
 *
 * | From     | Action  | To        | Permission     | Reason |
 * | -------- | ------- | --------- | -------------- | ------ |
 * | DRAFT    | remove  | REMOVED   | `waste:manage` | no     |
 * | DRAFT    | cancel  | CANCELLED | `waste:manage` | yes    |
 * | REMOVED  | receive | RECEIVED  | `waste:manage` | no     |
 * | RECEIVED | close   | CLOSED    | `waste:manage` | no     |
 */
export const WASTE_MANIFEST_WORKFLOW = new StateMachine<
  WasteManifestStatus,
  WasteManifestAction,
  WasteManifestTransitionContext
>('waste_manifest', WASTE_MANIFEST_STATUSES, WASTE_MANIFEST_ACTIONS, [
  {
    from: 'DRAFT',
    action: 'remove',
    to: 'REMOVED',
    permission: PERMISSIONS.WASTE_MANAGE,
    requiresReason: false,
    event: 'removed',
  },
  {
    from: 'DRAFT',
    action: 'cancel',
    to: 'CANCELLED',
    permission: PERMISSIONS.WASTE_MANAGE,
    requiresReason: true,
    event: 'cancelled',
  },
  {
    from: 'REMOVED',
    action: 'receive',
    to: 'RECEIVED',
    permission: PERMISSIONS.WASTE_MANAGE,
    requiresReason: false,
    event: 'received',
  },
  {
    from: 'RECEIVED',
    action: 'close',
    to: 'CLOSED',
    permission: PERMISSIONS.WASTE_MANAGE,
    requiresReason: false,
    event: 'closed',
  },
]);
