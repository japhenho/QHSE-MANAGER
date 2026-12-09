import { describe, expect, it } from '@jest/globals';
import { CONTRACTOR_ACTIONS_REQUIRING_REASON, PERMISSIONS } from '@qhse/shared';
import { CONTRACTOR_WORKFLOW } from './contractor.workflow.js';

describe('contractor workflow', () => {
  it('lists the actions that need a reason exactly as the shared list says', () => {
    const fromTable = [
      ...new Set(
        CONTRACTOR_WORKFLOW.rules.filter((rule) => rule.requiresReason).map((rule) => rule.action),
      ),
    ].sort();
    expect(fromTable).toEqual([...CONTRACTOR_ACTIONS_REQUIRING_REASON].sort());
  });

  it('keeps the prequalification decisions to contractor:qualify', () => {
    const holds = (permission: string) => permission === PERMISSIONS.CONTRACTOR_QUALIFY;
    expect(CONTRACTOR_WORKFLOW.available('PENDING', {}, holds).sort()).toEqual([
      'qualify',
      'reject',
    ]);
    expect(CONTRACTOR_WORKFLOW.available('SUSPENDED', {}, holds)).toEqual(['reinstate']);
    expect(CONTRACTOR_WORKFLOW.available('REJECTED', {}, holds)).toEqual([]);
    expect(
      CONTRACTOR_WORKFLOW.available('REJECTED', {}, (p) => p === PERMISSIONS.CONTRACTOR_MANAGE),
    ).toEqual(['reopen']);
  });
});
