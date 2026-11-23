import { canonicalJson, requestHash } from './request-hash.js';

const base = {
  method: 'POST',
  path: '/api/v1/companies',
  userId: 'u1',
  body: { code: 'A', name: 'B' },
};

describe('requestHash', () => {
  it('does not depend on the order of the keys of the body', () => {
    expect(requestHash(base)).toBe(requestHash({ ...base, body: { name: 'B', code: 'A' } }));
    expect(canonicalJson({ b: 1, a: { d: [2, { y: 1, x: 2 }], c: null } })).toBe(
      '{"a":{"c":null,"d":[2,{"x":2,"y":1}]},"b":1}',
    );
  });

  it.each([
    ['another body', { body: { code: 'A', name: 'C' } }],
    ['another path', { path: '/api/v1/sites' }],
    ['another method', { method: 'PATCH' }],
    ['another user', { userId: 'u2' }],
  ])('changes with %s', (_label, change) => {
    expect(requestHash({ ...base, ...change })).not.toBe(requestHash(base));
  });

  it('is a SHA-256 in hexadecimal', () => {
    expect(requestHash(base)).toMatch(/^[0-9a-f]{64}$/);
  });
});
