import {
  CAPA_ACTIONS,
  CAPA_STATUSES,
  type CapaAction,
  type CapaStatus,
  PERMISSIONS,
} from '@qhse/shared';
import { StateMachine } from '../workflow/state-machine.js';

/** What the conditions of the CAPA transitions look at. */
export interface CapaTransitionContext {
  /** The caller owns the action. */
  isOwner: boolean;
}

const isOwner = (context: CapaTransitionContext) => context.isOwner;
/** Master prompt 5.3: the verifier is never the owner; no site setting lifts it. */
const isNotOwner = (context: CapaTransitionContext) => !context.isOwner;

/**
 * CAPA state machine (lots P2-06, P2-07). Anything this table does not list is refused
 * (409). The evidence and verification a critical action needs before completion or
 * closure are checked by the service (409 `evidence_required`, `verification_required`)
 * and by the database.
 *
 * | From        | Action             | To          | Permission  | Reason | Condition                       |
 * | ----------- | ------------------ | ----------- | ----------- | ------ | ------------------------------- |
 * | OPEN        | start              | IN_PROGRESS | —           | no     | the owner (`owner_only`)        |
 * | IN_PROGRESS | complete           | COMPLETED   | —           | yes    | the owner (`owner_only`)        |
 * | COMPLETED   | verify_effective   | VERIFIED    | capa:verify | yes    | not the owner (`verifier_is_owner`) |
 * | COMPLETED   | verify_ineffective | IN_PROGRESS | capa:verify | yes    | not the owner (`verifier_is_owner`) |
 * | COMPLETED   | close              | CLOSED      | capa:close  | no     |                                 |
 * | VERIFIED    | close              | CLOSED      | capa:close  | no     |                                 |
 * | OPEN        | cancel             | CANCELLED   | capa:manage | yes    |                                 |
 * | IN_PROGRESS | cancel             | CANCELLED   | capa:manage | yes    |                                 |
 * | COMPLETED   | cancel             | CANCELLED   | capa:manage | yes    |                                 |
 * | CLOSED      | reopen             | IN_PROGRESS | capa:reopen | yes    |                                 |
 * | CANCELLED   | reopen             | OPEN        | capa:reopen | yes    |                                 |
 */
export const CAPA_WORKFLOW = new StateMachine<CapaStatus, CapaAction, CapaTransitionContext>(
  'capa',
  CAPA_STATUSES,
  CAPA_ACTIONS,
  [
    {
      from: 'OPEN',
      action: 'start',
      to: 'IN_PROGRESS',
      permission: null,
      requiresReason: false,
      condition: isOwner,
      refusal: 'owner_only',
      event: 'started',
    },
    {
      from: 'IN_PROGRESS',
      action: 'complete',
      to: 'COMPLETED',
      permission: null,
      requiresReason: true,
      condition: isOwner,
      refusal: 'owner_only',
      event: 'completed',
    },
    {
      from: 'COMPLETED',
      action: 'verify_effective',
      to: 'VERIFIED',
      permission: PERMISSIONS.CAPA_VERIFY,
      requiresReason: true,
      condition: isNotOwner,
      refusal: 'verifier_is_owner',
      event: 'verified_effective',
    },
    {
      from: 'COMPLETED',
      action: 'verify_ineffective',
      to: 'IN_PROGRESS',
      permission: PERMISSIONS.CAPA_VERIFY,
      requiresReason: true,
      condition: isNotOwner,
      refusal: 'verifier_is_owner',
      event: 'verified_ineffective',
    },
    ...(['COMPLETED', 'VERIFIED'] as const).map((from) => ({
      from,
      action: 'close' as const,
      to: 'CLOSED' as const,
      permission: PERMISSIONS.CAPA_CLOSE,
      requiresReason: false,
      event: 'closed',
    })),
    ...(['OPEN', 'IN_PROGRESS', 'COMPLETED'] as const).map((from) => ({
      from,
      action: 'cancel' as const,
      to: 'CANCELLED' as const,
      permission: PERMISSIONS.CAPA_MANAGE,
      requiresReason: true,
      event: 'cancelled',
    })),
    {
      from: 'CLOSED',
      action: 'reopen',
      to: 'IN_PROGRESS',
      permission: PERMISSIONS.CAPA_REOPEN,
      requiresReason: true,
      event: 'reopened',
    },
    {
      from: 'CANCELLED',
      action: 'reopen',
      to: 'OPEN',
      permission: PERMISSIONS.CAPA_REOPEN,
      requiresReason: true,
      event: 'reopened',
    },
  ],
);
