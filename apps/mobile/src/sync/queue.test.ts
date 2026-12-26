import { localTimeWithOffset } from './queue';

describe('local time of an entry', () => {
  it('carries the offset of the device and designates the same instant', () => {
    const at = new Date('2026-12-26T08:15:30.250Z');
    const text = localTimeWithOffset(at);
    expect(text).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}[+-]\d{2}:\d{2}$/);
    expect(new Date(text).getTime()).toBe(at.getTime());
  });
});
