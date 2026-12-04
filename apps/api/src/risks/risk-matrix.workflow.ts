import {
  PERMISSIONS,
  RISK_MATRIX_ACTIONS,
  RISK_MATRIX_VERSION_STATUSES,
  type RiskMatrixAction,
  type RiskMatrixVersionStatus,
} from '@qhse/shared';
import { StateMachine } from '../workflow/state-machine.js';

/**
 * Life of a risk matrix version (lot P2-08). Publishing a draft also retires the version
 * published before it, in the same unit of work (`RiskMatricesService.transition`).
 * Whether a draft is complete enough to be published is checked by the service
 * (`matrix_incomplete`), and by the database for the grid.
 */
export const RISK_MATRIX_WORKFLOW = new StateMachine<
  RiskMatrixVersionStatus,
  RiskMatrixAction,
  Record<string, never>
>('risk_matrix', RISK_MATRIX_VERSION_STATUSES, RISK_MATRIX_ACTIONS, [
  {
    from: 'DRAFT',
    action: 'publish',
    to: 'PUBLISHED',
    permission: PERMISSIONS.RISK_MATRIX_MANAGE,
    requiresReason: false,
    event: 'version_published',
  },
  {
    from: 'PUBLISHED',
    action: 'retire',
    to: 'RETIRED',
    permission: PERMISSIONS.RISK_MATRIX_MANAGE,
    requiresReason: true,
    event: 'version_retired',
  },
]);
