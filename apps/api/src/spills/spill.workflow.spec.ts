import { describe, expect, it } from '@jest/globals';
import { PERMISSIONS, SPILL_ACTIONS_REQUIRING_REASON } from '@qhse/shared';
import { SPILL_WORKFLOW } from './spill.workflow.js';

const manager = (permission: string) => permission === PERMISSIONS.SPILL_MANAGE;

describe('spill workflow', () => {
  it('lists the actions that need a reason exactly as the shared list says', () => {
    const fromTable = [
      ...new Set(
        SPILL_WORKFLOW.rules.filter((rule) => rule.requiresReason).map((rule) => rule.action),
      ),
    ].sort();
    expect(fromTable).toEqual([...SPILL_ACTIONS_REQUIRING_REASON].sort());
  });

  it('moves forward one step at a time, and sends back with a reason', () => {
    expect(SPILL_WORKFLOW.available('DECLARED', {}, manager)).toEqual(['contain']);
    expect(SPILL_WORKFLOW.available('CONTAINED', {}, manager)).toEqual(['clean', 'return']);
    expect(SPILL_WORKFLOW.available('CLEANED', {}, manager)).toEqual(['close', 'return']);
    expect(SPILL_WORKFLOW.available('CLOSED', {}, manager)).toEqual([]);
    expect(() =>
      SPILL_WORKFLOW.authorize({
        from: 'CLEANED',
        action: 'return',
        context: {},
        holds: manager,
      }),
    ).toThrow();
  });

  it('offers nothing to whoever only declares or reads', () => {
    for (const permission of [PERMISSIONS.SPILL_READ, PERMISSIONS.SPILL_REPORT]) {
      expect(SPILL_WORKFLOW.available('DECLARED', {}, (p) => p === permission)).toEqual([]);
    }
  });
});
