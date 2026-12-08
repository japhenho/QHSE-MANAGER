import {
  PERMISSIONS,
  TASK_ANALYSIS_ACTIONS,
  TASK_ANALYSIS_STATUSES,
  type TaskAnalysisAction,
  type TaskAnalysisStatus,
} from '@qhse/shared';
import { StateMachine } from '../workflow/state-machine.js';

export interface TaskAnalysisTransitionContext {
  /** Whether the caller wrote or submitted the analysis. */
  isAuthor: boolean;
}

/**
 * Task analysis state machine (lot P3-04). Permissions are checked on the analysis's site.
 * What the submission needs from the content (nothing missing on the matrix in force) is
 * checked by the service (`409 blockers`) and again by the database trigger, like the
 * separation of duties of the validation.
 *
 * | From      | Action   | To        | Permission               | Condition         | Reason |
 * | --------- | -------- | --------- | ------------------------ | ----------------- | ------ |
 * | DRAFT     | submit   | SUBMITTED | `task-analysis:manage`   | —                 | no     |
 * | SUBMITTED | return   | DRAFT     | `task-analysis:validate` | —                 | yes    |
 * | SUBMITTED | validate | VALIDATED | `task-analysis:validate` | not the author    | no     |
 * | VALIDATED | retire   | RETIRED   | `task-analysis:manage`   | —                 | yes    |
 */
export const TASK_ANALYSIS_WORKFLOW = new StateMachine<
  TaskAnalysisStatus,
  TaskAnalysisAction,
  TaskAnalysisTransitionContext
>('task_analysis', TASK_ANALYSIS_STATUSES, TASK_ANALYSIS_ACTIONS, [
  {
    from: 'DRAFT',
    action: 'submit',
    to: 'SUBMITTED',
    permission: PERMISSIONS.TASK_ANALYSIS_MANAGE,
    requiresReason: false,
    event: 'submitted',
  },
  {
    from: 'SUBMITTED',
    action: 'return',
    to: 'DRAFT',
    permission: PERMISSIONS.TASK_ANALYSIS_VALIDATE,
    requiresReason: true,
    event: 'returned',
  },
  {
    from: 'SUBMITTED',
    action: 'validate',
    to: 'VALIDATED',
    permission: PERMISSIONS.TASK_ANALYSIS_VALIDATE,
    condition: (context) => !context.isAuthor,
    refusal: 'separation_of_duties',
    requiresReason: false,
    event: 'validated',
  },
  {
    from: 'VALIDATED',
    action: 'retire',
    to: 'RETIRED',
    permission: PERMISSIONS.TASK_ANALYSIS_MANAGE,
    requiresReason: true,
    event: 'retired',
  },
]);
