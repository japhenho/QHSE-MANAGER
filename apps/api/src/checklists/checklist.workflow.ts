import {
  CHECKLIST_ACTIONS,
  CHECKLIST_STATUSES,
  CHECKLIST_VERSION_ACTIONS,
  CHECKLIST_VERSION_STATUSES,
  type ChecklistAction,
  type ChecklistStatus,
  type ChecklistVersionAction,
  type ChecklistVersionStatus,
  PERMISSIONS,
} from '@qhse/shared';
import { StateMachine } from '../workflow/state-machine.js';

/** A checklist template (lot P2-10): archived with a reason, restored. */
export const CHECKLIST_WORKFLOW = new StateMachine<
  ChecklistStatus,
  ChecklistAction,
  Record<string, never>
>('checklist', CHECKLIST_STATUSES, CHECKLIST_ACTIONS, [
  {
    from: 'ACTIVE',
    action: 'archive',
    to: 'ARCHIVED',
    permission: PERMISSIONS.CHECKLIST_MANAGE,
    requiresReason: true,
    event: 'archived',
  },
  {
    from: 'ARCHIVED',
    action: 'restore',
    to: 'ACTIVE',
    permission: PERMISSIONS.CHECKLIST_MANAGE,
    requiresReason: false,
    event: 'restored',
  },
]);

/**
 * A version of a template (lot P2-10). Publishing a draft also retires the version
 * published before it, in the same unit of work (`ChecklistsService.transitionVersion`).
 * Whether a draft is complete enough is checked by the service (`checklist_incomplete`),
 * and by the database for "at least one control point".
 */
export const CHECKLIST_VERSION_WORKFLOW = new StateMachine<
  ChecklistVersionStatus,
  ChecklistVersionAction,
  Record<string, never>
>('checklist', CHECKLIST_VERSION_STATUSES, CHECKLIST_VERSION_ACTIONS, [
  {
    from: 'DRAFT',
    action: 'publish',
    to: 'PUBLISHED',
    permission: PERMISSIONS.CHECKLIST_MANAGE,
    requiresReason: false,
    event: 'version_published',
  },
  {
    from: 'PUBLISHED',
    action: 'retire',
    to: 'RETIRED',
    permission: PERMISSIONS.CHECKLIST_MANAGE,
    requiresReason: true,
    event: 'version_retired',
  },
]);
