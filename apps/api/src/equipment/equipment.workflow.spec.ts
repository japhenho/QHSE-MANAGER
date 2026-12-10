import { describe, expect, it } from '@jest/globals';
import { EQUIPMENT_ACTIONS_REQUIRING_REASON, PERMISSIONS } from '@qhse/shared';
import { EQUIPMENT_WORKFLOW } from './equipment.workflow.js';

const manager = (permission: string) => permission === PERMISSIONS.EQUIPMENT_MANAGE;

describe('equipment workflow', () => {
  it('lists the actions that need a reason exactly as the shared list says', () => {
    const fromTable = [
      ...new Set(
        EQUIPMENT_WORKFLOW.rules.filter((rule) => rule.requiresReason).map((rule) => rule.action),
      ),
    ].sort();
    expect(fromTable).toEqual([...EQUIPMENT_ACTIONS_REQUIRING_REASON].sort());
  });

  it('offers each status its moves, and nothing once decommissioned', () => {
    expect(EQUIPMENT_WORKFLOW.available('IN_SERVICE', {}, manager).sort()).toEqual([
      'decommission',
      'take_out_of_service',
    ]);
    expect(EQUIPMENT_WORKFLOW.available('OUT_OF_SERVICE', {}, manager).sort()).toEqual([
      'decommission',
      'return_to_service',
    ]);
    expect(EQUIPMENT_WORKFLOW.available('DECOMMISSIONED', {}, manager)).toEqual([]);
  });

  it('offers nothing without equipment:manage', () => {
    expect(
      EQUIPMENT_WORKFLOW.available('IN_SERVICE', {}, (p) => p === PERMISSIONS.EQUIPMENT_READ),
    ).toEqual([]);
  });
});
