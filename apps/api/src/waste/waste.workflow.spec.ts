import { describe, expect, it } from '@jest/globals';
import { PERMISSIONS, WASTE_LOT_ACTIONS_REQUIRING_REASON } from '@qhse/shared';
import { WASTE_LOT_WORKFLOW } from './waste.workflow.js';

const manager = (permission: string) => permission === PERMISSIONS.WASTE_MANAGE;

describe('waste lot workflow', () => {
  it('lists the actions that need a reason exactly as the shared list says', () => {
    const fromTable = [
      ...new Set(
        WASTE_LOT_WORKFLOW.rules.filter((rule) => rule.requiresReason).map((rule) => rule.action),
      ),
    ].sort();
    expect(fromTable).toEqual([...WASTE_LOT_ACTIONS_REQUIRING_REASON].sort());
  });

  it('cancels a lot in stock, and nothing once cancelled', () => {
    expect(WASTE_LOT_WORKFLOW.available('IN_STOCK', {}, manager)).toEqual(['cancel']);
    expect(WASTE_LOT_WORKFLOW.available('CANCELLED', {}, manager)).toEqual([]);
    expect(WASTE_LOT_WORKFLOW.available('REMOVED', {}, manager)).toEqual([]);
  });

  it('offers nothing without waste:manage', () => {
    expect(
      WASTE_LOT_WORKFLOW.available('IN_STOCK', {}, (p) => p === PERMISSIONS.WASTE_READ),
    ).toEqual([]);
  });
});
