import { describe, expect, it } from '@jest/globals';
import { ISOLATION_POINT_ACTIONS_REQUIRING_REASON, PERMISSIONS } from '@qhse/shared';
import { ISOLATION_POINT_WORKFLOW } from './permit-isolation.workflow.js';

describe('isolation point workflow', () => {
  const all = () => true;

  it('lists the actions that need a reason exactly as the shared list says', () => {
    const fromTable = [
      ...new Set(
        ISOLATION_POINT_WORKFLOW.rules.filter((rule) => rule.requiresReason).map((r) => r.action),
      ),
    ].sort();
    expect(fromTable).toEqual([...ISOLATION_POINT_ACTIONS_REQUIRING_REASON].sort());
  });

  it('never lets the person who applied a point verify it', () => {
    expect(ISOLATION_POINT_WORKFLOW.available('APPLIED', { notApplier: false }, all)).toEqual([
      'remove',
    ]);
    expect(ISOLATION_POINT_WORKFLOW.available('APPLIED', { notApplier: true }, all)).toEqual([
      'verify',
      'remove',
    ]);
  });

  it('applies, verifies and removes with the lockout permission only', () => {
    const lockoutOnly = (permission: string) => permission === PERMISSIONS.PERMIT_LOCKOUT;
    expect(
      ISOLATION_POINT_WORKFLOW.available('PLANNED', { notApplier: true }, lockoutOnly),
    ).toEqual(['apply']);
    const manageOnly = (permission: string) => permission === PERMISSIONS.PERMIT_MANAGE;
    expect(ISOLATION_POINT_WORKFLOW.available('PLANNED', { notApplier: true }, manageOnly)).toEqual(
      ['cancel'],
    );
    expect(
      ISOLATION_POINT_WORKFLOW.available('VERIFIED', { notApplier: true }, manageOnly),
    ).toEqual([]);
  });

  it('accepts nothing once removed or cancelled', () => {
    expect(ISOLATION_POINT_WORKFLOW.available('REMOVED', { notApplier: true }, all)).toEqual([]);
    expect(ISOLATION_POINT_WORKFLOW.available('CANCELLED', { notApplier: true }, all)).toEqual([]);
  });
});
