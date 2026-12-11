import { describe, expect, it } from '@jest/globals';
import { PERMISSIONS, WASTE_MANIFEST_ACTIONS_REQUIRING_REASON } from '@qhse/shared';
import { WASTE_MANIFEST_WORKFLOW } from './waste-manifest.workflow.js';

const manager = (permission: string) => permission === PERMISSIONS.WASTE_MANAGE;

describe('waste manifest workflow', () => {
  it('lists the actions that need a reason exactly as the shared list says', () => {
    const fromTable = [
      ...new Set(
        WASTE_MANIFEST_WORKFLOW.rules
          .filter((rule) => rule.requiresReason)
          .map((rule) => rule.action),
      ),
    ].sort();
    expect(fromTable).toEqual([...WASTE_MANIFEST_ACTIONS_REQUIRING_REASON].sort());
  });

  it('goes from draft to removed, received and closed; a draft only is cancelled', () => {
    expect(WASTE_MANIFEST_WORKFLOW.available('DRAFT', {}, manager)).toEqual(['remove', 'cancel']);
    expect(WASTE_MANIFEST_WORKFLOW.available('REMOVED', {}, manager)).toEqual(['receive']);
    expect(WASTE_MANIFEST_WORKFLOW.available('RECEIVED', {}, manager)).toEqual(['close']);
    expect(WASTE_MANIFEST_WORKFLOW.available('CLOSED', {}, manager)).toEqual([]);
    expect(WASTE_MANIFEST_WORKFLOW.available('CANCELLED', {}, manager)).toEqual([]);
  });

  it('offers nothing to a reader', () => {
    expect(
      WASTE_MANIFEST_WORKFLOW.available('DRAFT', {}, (p) => p === PERMISSIONS.WASTE_READ),
    ).toEqual([]);
  });
});
