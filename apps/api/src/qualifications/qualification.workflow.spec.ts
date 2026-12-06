import { describe, expect, it } from '@jest/globals';
import { QUALIFICATION_ACTIONS_REQUIRING_REASON } from '@qhse/shared';
import { QUALIFICATION_WORKFLOW } from './qualification.workflow.js';

describe('qualification workflow', () => {
  it('lists the actions that need a reason exactly as the shared list says', () => {
    const fromTable = [
      ...new Set(
        QUALIFICATION_WORKFLOW.rules.filter((rule) => rule.requiresReason).map((r) => r.action),
      ),
    ].sort();
    expect(fromTable).toEqual([...QUALIFICATION_ACTIONS_REQUIRING_REASON].sort());
  });

  it('accepts nothing from a withdrawn qualification', () => {
    expect(QUALIFICATION_WORKFLOW.available('WITHDRAWN', {}, () => true)).toEqual([]);
    expect(QUALIFICATION_WORKFLOW.leads('WITHDRAWN', 'ACTIVE')).toBe(false);
  });
});
