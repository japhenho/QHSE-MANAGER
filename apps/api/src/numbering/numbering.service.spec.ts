import { formatBusinessNumber } from './numbering.service.js';

describe('formatBusinessNumber', () => {
  it('pads the value to the minimum number of digits', () => {
    expect(formatBusinessNumber({ prefix: 'PRO', padding: 4 }, 42)).toBe('PRO-0042');
    expect(formatBusinessNumber({ prefix: 'INC', padding: 6 }, 1)).toBe('INC-000001');
  });

  it('never truncates a number longer than the padding', () => {
    expect(formatBusinessNumber({ prefix: 'DOC', padding: 2 }, 12345)).toBe('DOC-12345');
  });
});
