import { describe, expect, it } from '@jest/globals';
import { PPE_ISSUE_ACTIONS_REQUIRING_REASON } from '@qhse/shared';
import { PPE_ISSUE_WORKFLOW } from './ppe-issue.workflow.js';

describe('ppe issue workflow', () => {
  it('lists the actions that need a reason exactly as the shared list says', () => {
    const fromTable = [
      ...new Set(
        PPE_ISSUE_WORKFLOW.rules
          .filter((rule) => rule.requiresReason)
          .map((rule) => rule.action),
      ),
    ].sort();
    expect(fromTable).toEqual([...PPE_ISSUE_ACTIONS_REQUIRING_REASON].sort());
  });

  it('accepts nothing once returned or lost', () => {
    for (const status of ['RETURNED', 'LOST'] as const) {
      expect(PPE_ISSUE_WORKFLOW.available(status, {}, () => true)).toEqual([]);
    }
    expect(PPE_ISSUE_WORKFLOW.leads('LOST', 'ISSUED')).toBe(false);
  });
});
