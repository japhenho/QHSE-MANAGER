import { describe, expect, it } from '@jest/globals';
import { TASK_ANALYSIS_ACTIONS_REQUIRING_REASON } from '@qhse/shared';
import { TASK_ANALYSIS_WORKFLOW } from './task-analysis.workflow.js';

describe('task analysis workflow', () => {
  it('lists the actions that need a reason exactly as the shared list says', () => {
    const fromTable = [
      ...new Set(
        TASK_ANALYSIS_WORKFLOW.rules.filter((rule) => rule.requiresReason).map((r) => r.action),
      ),
    ].sort();
    expect(fromTable).toEqual([...TASK_ANALYSIS_ACTIONS_REQUIRING_REASON].sort());
  });

  it('keeps the validation from the author, and accepts nothing once retired', () => {
    const all = () => true;
    expect(TASK_ANALYSIS_WORKFLOW.available('SUBMITTED', { isAuthor: true }, all)).toEqual([
      'return',
    ]);
    expect(TASK_ANALYSIS_WORKFLOW.available('SUBMITTED', { isAuthor: false }, all)).toEqual([
      'return',
      'validate',
    ]);
    expect(TASK_ANALYSIS_WORKFLOW.available('RETIRED', { isAuthor: false }, all)).toEqual([]);
  });
});
