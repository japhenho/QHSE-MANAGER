import {
  DOCUMENT_VERSION_ACTIONS,
  DOCUMENT_VERSION_STATUSES,
  type DocumentVersionAction,
  type DocumentVersionStatus,
  PERMISSIONS,
} from '@qhse/shared';
import { StateMachine } from '../workflow/state-machine.js';

/** Who the caller is for this version: its named reviewer, its named approver. */
export interface DocumentVersionContext {
  isReviewer: boolean;
  isApprover: boolean;
}

/**
 * The validation circuit of a document version (lot P3-13). The author submits the draft
 * naming a reviewer and an approver; the reviewer passes it to approval, the approver
 * publishes it; either sends it back to the draft with a reason. Whether the people named
 * may act (permission on the document, two people, neither the author) is checked by the
 * service and again by the database (`document_versions_refuse_change`).
 */
export const DOCUMENT_VERSION_WORKFLOW = new StateMachine<
  DocumentVersionStatus,
  DocumentVersionAction,
  DocumentVersionContext
>('document', DOCUMENT_VERSION_STATUSES, DOCUMENT_VERSION_ACTIONS, [
  {
    from: 'DRAFT',
    action: 'submit',
    to: 'IN_REVIEW',
    permission: PERMISSIONS.DOCUMENT_MANAGE,
    requiresReason: false,
    event: 'version_submitted',
  },
  {
    from: 'DRAFT',
    action: 'abandon',
    to: 'ABANDONED',
    permission: PERMISSIONS.DOCUMENT_MANAGE,
    requiresReason: true,
    event: 'version_abandoned',
  },
  {
    from: 'IN_REVIEW',
    action: 'review',
    to: 'IN_APPROVAL',
    permission: PERMISSIONS.DOCUMENT_APPROVE,
    requiresReason: false,
    condition: (context) => context.isReviewer,
    refusal: 'not_assignee',
    event: 'version_reviewed',
  },
  {
    from: 'IN_REVIEW',
    action: 'return',
    to: 'DRAFT',
    permission: PERMISSIONS.DOCUMENT_APPROVE,
    requiresReason: true,
    condition: (context) => context.isReviewer,
    refusal: 'not_assignee',
    event: 'version_returned',
  },
  {
    from: 'IN_APPROVAL',
    action: 'approve',
    to: 'PUBLISHED',
    permission: PERMISSIONS.DOCUMENT_APPROVE,
    requiresReason: false,
    condition: (context) => context.isApprover,
    refusal: 'not_assignee',
    event: 'version_published',
  },
  {
    from: 'IN_APPROVAL',
    action: 'return',
    to: 'DRAFT',
    permission: PERMISSIONS.DOCUMENT_APPROVE,
    requiresReason: true,
    condition: (context) => context.isApprover,
    refusal: 'not_assignee',
    event: 'version_returned',
  },
]);
