import { describe, expect, it } from '@jest/globals';
import { PERMIT_ACTIONS_REQUIRING_REASON } from '@qhse/shared';
import { PERMIT_WORKFLOW } from './permit.workflow.js';

describe('permit workflow', () => {
  const all = () => true;

  it('lists the actions that need a reason exactly as the shared list says', () => {
    const fromTable = [
      ...new Set(PERMIT_WORKFLOW.rules.filter((rule) => rule.requiresReason).map((r) => r.action)),
    ].sort();
    expect(fromTable).toEqual([...PERMIT_ACTIONS_REQUIRING_REASON].sort());
  });

  it('lets only an approver of the pending step approve or reject', () => {
    expect(PERMIT_WORKFLOW.available('SUBMITTED', { mayApprove: false }, all)).toEqual([]);
    expect(PERMIT_WORKFLOW.available('SUBMITTED', { mayApprove: true }, all)).toEqual([
      'approve',
      'reject',
    ]);
  });

  it('never makes an expired permit active again: it is only closed', () => {
    expect(PERMIT_WORKFLOW.available('EXPIRED', { mayApprove: true }, all)).toEqual(['close']);
    expect(PERMIT_WORKFLOW.leads('EXPIRED', 'ACTIVE')).toBe(false);
    for (const to of ['APPROVED', 'ACTIVE', 'SUSPENDED'] as const) {
      expect(
        PERMIT_WORKFLOW.rules.some(
          (rule) => rule.to === 'EXPIRED' || (rule.from === 'EXPIRED' && rule.to === to),
        ),
      ).toBe(false);
    }
  });

  it('accepts nothing once closed or rejected', () => {
    expect(PERMIT_WORKFLOW.available('CLOSED', { mayApprove: true }, all)).toEqual([]);
    expect(PERMIT_WORKFLOW.available('REJECTED', { mayApprove: true }, all)).toEqual([]);
  });
});
