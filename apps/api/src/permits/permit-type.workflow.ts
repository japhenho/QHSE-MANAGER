import {
  PERMIT_TYPE_ACTIONS,
  PERMIT_TYPE_STATUSES,
  PERMIT_TYPE_VERSION_ACTIONS,
  PERMIT_TYPE_VERSION_STATUSES,
  type PermitTypeAction,
  type PermitTypeStatus,
  type PermitTypeVersionAction,
  type PermitTypeVersionStatus,
  PERMISSIONS,
} from '@qhse/shared';
import { StateMachine } from '../workflow/state-machine.js';

/** A permit type (lot P3-05): archived with a reason, restored. */
export const PERMIT_TYPE_WORKFLOW = new StateMachine<
  PermitTypeStatus,
  PermitTypeAction,
  Record<string, never>
>('permit_type', PERMIT_TYPE_STATUSES, PERMIT_TYPE_ACTIONS, [
  {
    from: 'ACTIVE',
    action: 'archive',
    to: 'ARCHIVED',
    permission: PERMISSIONS.PERMIT_TYPE_MANAGE,
    requiresReason: true,
    event: 'archived',
  },
  {
    from: 'ARCHIVED',
    action: 'restore',
    to: 'ACTIVE',
    permission: PERMISSIONS.PERMIT_TYPE_MANAGE,
    requiresReason: false,
    event: 'restored',
  },
]);

/**
 * A version of a permit type (lot P3-05). Publishing a draft also retires the version
 * published before it, in the same unit of work (`PermitTypesService.transitionVersion`).
 * Whether a draft is complete enough is checked by the service (`permit_type_incomplete`),
 * and by the database for "a duration and an approval".
 */
export const PERMIT_TYPE_VERSION_WORKFLOW = new StateMachine<
  PermitTypeVersionStatus,
  PermitTypeVersionAction,
  Record<string, never>
>('permit_type', PERMIT_TYPE_VERSION_STATUSES, PERMIT_TYPE_VERSION_ACTIONS, [
  {
    from: 'DRAFT',
    action: 'publish',
    to: 'PUBLISHED',
    permission: PERMISSIONS.PERMIT_TYPE_MANAGE,
    requiresReason: false,
    event: 'version_published',
  },
  {
    from: 'PUBLISHED',
    action: 'retire',
    to: 'RETIRED',
    permission: PERMISSIONS.PERMIT_TYPE_MANAGE,
    requiresReason: true,
    event: 'version_retired',
  },
]);
