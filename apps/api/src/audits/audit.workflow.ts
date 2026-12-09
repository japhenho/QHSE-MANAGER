import {
  AUDIT_ACTIONS,
  AUDIT_STATUSES,
  type AuditAction,
  type AuditStatus,
  PERMISSIONS,
} from '@qhse/shared';
import { StateMachine } from '../workflow/state-machine.js';

/** What the conditions of the audit transitions look at. */
export interface AuditTransitionContext {
  /** The caller is the audit's lead auditor. */
  isLead: boolean;
}

const isLead = (context: AuditTransitionContext) => context.isLead;

/**
 * Audit state machine (lot P3-09). Anything this table does not list is refused (409).
 * What depends on the data is checked by the service and by the database: starting needs
 * an independent team (409 `auditor_not_independent`, unless the site allows auditing its
 * own site) and a published grid; completing needs a conclusion (409 `audit_incomplete`).
 *
 * | From        | Action   | To          | Permission    | Reason | Condition                         |
 * | ----------- | -------- | ----------- | ------------- | ------ | --------------------------------- |
 * | PLANNED     | start    | IN_PROGRESS | audit:perform | no     | the lead (`not_lead_auditor`)     |
 * | IN_PROGRESS | complete | COMPLETED   | audit:perform | no     | the lead (`not_lead_auditor`)     |
 * | COMPLETED   | close    | CLOSED      | audit:manage  | no     |                                   |
 * | PLANNED     | cancel   | CANCELLED   | audit:manage  | yes    |                                   |
 * | IN_PROGRESS | cancel   | CANCELLED   | audit:manage  | yes    |                                   |
 */
export const AUDIT_WORKFLOW = new StateMachine<AuditStatus, AuditAction, AuditTransitionContext>(
  'audit',
  AUDIT_STATUSES,
  AUDIT_ACTIONS,
  [
    {
      from: 'PLANNED',
      action: 'start',
      to: 'IN_PROGRESS',
      permission: PERMISSIONS.AUDIT_PERFORM,
      requiresReason: false,
      condition: isLead,
      refusal: 'not_lead_auditor',
      event: 'started',
    },
    {
      from: 'IN_PROGRESS',
      action: 'complete',
      to: 'COMPLETED',
      permission: PERMISSIONS.AUDIT_PERFORM,
      requiresReason: false,
      condition: isLead,
      refusal: 'not_lead_auditor',
      event: 'completed',
    },
    {
      from: 'COMPLETED',
      action: 'close',
      to: 'CLOSED',
      permission: PERMISSIONS.AUDIT_MANAGE,
      requiresReason: false,
      event: 'closed',
    },
    ...(['PLANNED', 'IN_PROGRESS'] as const).map((from) => ({
      from,
      action: 'cancel' as const,
      to: 'CANCELLED' as const,
      permission: PERMISSIONS.AUDIT_MANAGE,
      requiresReason: true,
      event: 'cancelled',
    })),
  ],
);
