import {
  PERMISSIONS,
  RISK_ACTIONS,
  RISK_ASSESSMENT_ACTIONS,
  RISK_ASSESSMENT_STATUSES,
  RISK_STATUSES,
  type RiskAction,
  type RiskAssessmentAction,
  type RiskAssessmentStatus,
  type RiskStatus,
} from '@qhse/shared';
import { StateMachine } from '../workflow/state-machine.js';

/** A risk of the register (lot P2-09): archived with a reason, restored. */
export const RISK_WORKFLOW = new StateMachine<RiskStatus, RiskAction, Record<string, never>>(
  'risk',
  RISK_STATUSES,
  RISK_ACTIONS,
  [
    {
      from: 'ACTIVE',
      action: 'archive',
      to: 'ARCHIVED',
      permission: PERMISSIONS.RISK_MANAGE,
      requiresReason: true,
      event: 'archived',
    },
    {
      from: 'ARCHIVED',
      action: 'restore',
      to: 'ACTIVE',
      permission: PERMISSIONS.RISK_MANAGE,
      requiresReason: false,
      event: 'restored',
    },
  ],
);

/**
 * An assessment of a risk (lot P2-09). Validating a draft supersedes, in the same unit
 * of work, the assessment in force (`RisksService.transitionAssessment`): superseding is
 * not an action of its own. Whether a draft can be validated (matrix, ratings, measures)
 * is checked by the service, and again by the database.
 */
export const RISK_ASSESSMENT_WORKFLOW = new StateMachine<
  RiskAssessmentStatus,
  RiskAssessmentAction,
  Record<string, never>
>('risk', RISK_ASSESSMENT_STATUSES, RISK_ASSESSMENT_ACTIONS, [
  {
    from: 'DRAFT',
    action: 'validate',
    to: 'VALIDATED',
    permission: PERMISSIONS.RISK_VALIDATE,
    requiresReason: false,
    event: 'assessment_validated',
  },
]);
