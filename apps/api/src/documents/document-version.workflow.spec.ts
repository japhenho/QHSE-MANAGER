import { describe, expect, it } from '@jest/globals';
import { DOCUMENT_ACTIONS_REQUIRING_REASON, PERMISSIONS } from '@qhse/shared';
import { DOCUMENT_VERSION_WORKFLOW } from './document-version.workflow.js';

const nobody = { isReviewer: false, isApprover: false };

describe('document version workflow', () => {
  it('lists the actions that need a reason exactly as the shared list says', () => {
    const fromTable = [
      ...new Set(
        DOCUMENT_VERSION_WORKFLOW.rules
          .filter((rule) => rule.requiresReason)
          .map((rule) => rule.action),
      ),
    ].sort();
    expect(fromTable).toEqual([...DOCUMENT_ACTIONS_REQUIRING_REASON].sort());
  });

  it('gives the draft to its manager, each later step to the person named for it', () => {
    const approve = (permission: string) => permission === PERMISSIONS.DOCUMENT_APPROVE;
    const manage = (permission: string) => permission === PERMISSIONS.DOCUMENT_MANAGE;
    expect(DOCUMENT_VERSION_WORKFLOW.available('DRAFT', nobody, manage).sort()).toEqual([
      'abandon',
      'submit',
    ]);
    expect(DOCUMENT_VERSION_WORKFLOW.available('IN_REVIEW', nobody, approve)).toEqual([]);
    expect(
      DOCUMENT_VERSION_WORKFLOW.available(
        'IN_REVIEW',
        { isReviewer: true, isApprover: false },
        approve,
      ).sort(),
    ).toEqual(['return', 'review']);
    expect(
      DOCUMENT_VERSION_WORKFLOW.available(
        'IN_APPROVAL',
        { isReviewer: true, isApprover: false },
        approve,
      ),
    ).toEqual([]);
    expect(
      DOCUMENT_VERSION_WORKFLOW.available(
        'IN_APPROVAL',
        { isReviewer: false, isApprover: true },
        approve,
      ).sort(),
    ).toEqual(['approve', 'return']);
  });

  it('leaves nothing to do on a published or abandoned version', () => {
    const all = () => true;
    const everyone = { isReviewer: true, isApprover: true };
    expect(DOCUMENT_VERSION_WORKFLOW.available('PUBLISHED', everyone, all)).toEqual([]);
    expect(DOCUMENT_VERSION_WORKFLOW.available('ABANDONED', everyone, all)).toEqual([]);
  });
});
