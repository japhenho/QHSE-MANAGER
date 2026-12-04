import { PERMISSIONS } from '@qhse/shared';
import { INCIDENT_WORKFLOW } from './incident.workflow.js';

describe('incident state machine (lot P2-02)', () => {
  const pairs = INCIDENT_WORKFLOW.states.flatMap((from) =>
    INCIDENT_WORKFLOW.states.map((to) => ({ from, to })),
  );

  it.each(pairs)('$from → $to is possible only if the table lists it', ({ from, to }) => {
    const expected = from === 'DRAFT' && to === 'SUBMITTED';
    expect(INCIDENT_WORKFLOW.leads(from, to)).toBe(expected);
  });

  it('submits a draft for its reporter holding incident:report, and nobody else', () => {
    const holds = (permission: string) => permission === PERMISSIONS.INCIDENT_REPORT;
    expect(INCIDENT_WORKFLOW.available('DRAFT', { isReporter: true }, holds)).toEqual(['submit']);
    expect(INCIDENT_WORKFLOW.available('DRAFT', { isReporter: false }, holds)).toEqual([]);
    expect(INCIDENT_WORKFLOW.available('DRAFT', { isReporter: true }, () => false)).toEqual([]);
    expect(INCIDENT_WORKFLOW.available('SUBMITTED', { isReporter: true }, holds)).toEqual([]);
  });
});
