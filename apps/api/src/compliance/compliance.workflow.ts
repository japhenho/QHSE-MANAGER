import {
  COMPLIANCE_FRAMEWORK_ACTIONS,
  COMPLIANCE_FRAMEWORK_STATUSES,
  COMPLIANCE_VERSION_ACTIONS,
  COMPLIANCE_VERSION_STATUSES,
  type ComplianceFrameworkAction,
  type ComplianceFrameworkStatus,
  type ComplianceVersionAction,
  type ComplianceVersionStatus,
  PERMISSIONS,
} from '@qhse/shared';
import { StateMachine } from '../workflow/state-machine.js';

/** A compliance framework (lot P3-10): archived with a reason, restored. */
export const COMPLIANCE_FRAMEWORK_WORKFLOW = new StateMachine<
  ComplianceFrameworkStatus,
  ComplianceFrameworkAction,
  Record<string, never>
>('compliance', COMPLIANCE_FRAMEWORK_STATUSES, COMPLIANCE_FRAMEWORK_ACTIONS, [
  {
    from: 'ACTIVE',
    action: 'archive',
    to: 'ARCHIVED',
    permission: PERMISSIONS.COMPLIANCE_FRAMEWORK_MANAGE,
    requiresReason: true,
    event: 'framework_archived',
  },
  {
    from: 'ARCHIVED',
    action: 'restore',
    to: 'ACTIVE',
    permission: PERMISSIONS.COMPLIANCE_FRAMEWORK_MANAGE,
    requiresReason: false,
    event: 'framework_restored',
  },
]);

/**
 * A version of a framework (lot P3-10). Publishing a draft retires the version published
 * before it, in the same unit of work (`ComplianceFrameworksService.transitionVersion`):
 * retiring is never asked for on its own. Whether a draft is complete is checked by the
 * service (`framework_incomplete`), and "at least one requirement" by the database.
 */
export const COMPLIANCE_VERSION_WORKFLOW = new StateMachine<
  ComplianceVersionStatus,
  ComplianceVersionAction,
  Record<string, never>
>('compliance', COMPLIANCE_VERSION_STATUSES, COMPLIANCE_VERSION_ACTIONS, [
  {
    from: 'DRAFT',
    action: 'publish',
    to: 'PUBLISHED',
    permission: PERMISSIONS.COMPLIANCE_FRAMEWORK_MANAGE,
    requiresReason: false,
    event: 'version_published',
  },
]);
