import { describe, expect, it } from '@jest/globals';
import { TRAINING_SESSION_ACTIONS_REQUIRING_REASON } from '@qhse/shared';
import { TRAINING_SESSION_WORKFLOW } from './training-session.workflow.js';

describe('training session workflow', () => {
  it('lists the actions that need a reason exactly as the shared list says', () => {
    const fromTable = [
      ...new Set(
        TRAINING_SESSION_WORKFLOW.rules
          .filter((rule) => rule.requiresReason)
          .map((rule) => rule.action),
      ),
    ].sort();
    expect(fromTable).toEqual([...TRAINING_SESSION_ACTIONS_REQUIRING_REASON].sort());
  });

  it('accepts nothing from a validated or cancelled session', () => {
    for (const status of ['VALIDATED', 'CANCELLED'] as const) {
      expect(TRAINING_SESSION_WORKFLOW.available(status, {}, () => true)).toEqual([]);
    }
    expect(TRAINING_SESSION_WORKFLOW.leads('VALIDATED', 'PLANNED')).toBe(false);
  });
});
