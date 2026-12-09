import {
  CONTRACTOR_ACTIONS,
  CONTRACTOR_STATUSES,
  type ContractorAction,
  type ContractorStatus,
  PERMISSIONS,
} from '@qhse/shared';
import { StateMachine } from '../workflow/state-machine.js';

/**
 * The prequalification of a contractor (lot P3-12). Whether the required documents are
 * valid on the day is checked by the service (`documents_incomplete`) and by the database
 * (`contractors_guard`), not by a condition of this table.
 */
export const CONTRACTOR_WORKFLOW = new StateMachine<
  ContractorStatus,
  ContractorAction,
  Record<string, never>
>('contractor', CONTRACTOR_STATUSES, CONTRACTOR_ACTIONS, [
  {
    from: 'PENDING',
    action: 'qualify',
    to: 'QUALIFIED',
    permission: PERMISSIONS.CONTRACTOR_QUALIFY,
    requiresReason: false,
    event: 'qualified',
  },
  {
    from: 'PENDING',
    action: 'reject',
    to: 'REJECTED',
    permission: PERMISSIONS.CONTRACTOR_QUALIFY,
    requiresReason: true,
    event: 'rejected',
  },
  {
    from: 'QUALIFIED',
    action: 'suspend',
    to: 'SUSPENDED',
    permission: PERMISSIONS.CONTRACTOR_QUALIFY,
    requiresReason: true,
    event: 'suspended',
  },
  {
    from: 'SUSPENDED',
    action: 'reinstate',
    to: 'QUALIFIED',
    permission: PERMISSIONS.CONTRACTOR_QUALIFY,
    requiresReason: true,
    event: 'reinstated',
  },
  {
    from: 'REJECTED',
    action: 'reopen',
    to: 'PENDING',
    permission: PERMISSIONS.CONTRACTOR_MANAGE,
    requiresReason: false,
    event: 'reopened',
  },
]);
