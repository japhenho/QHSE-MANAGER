import { signDownloadToken, verifyDownloadToken } from './download-token.js';

const SECRET = 'unit-test-signing-key-not-a-secret-0123456789';
const OTHER = 'another-unit-test-key-not-a-secret-9876543210';
const claims = {
  tenantId: '01900000-0000-7000-8000-000000000001',
  fileId: '01900000-0000-7000-8000-000000000002',
  userId: '01900000-0000-7000-8000-000000000003',
  expiresAt: 1_000,
};

describe('download tokens', () => {
  it('round-trips before expiry', () => {
    expect(verifyDownloadToken(signDownloadToken(claims, SECRET), [SECRET], 999)).toEqual(claims);
  });

  it('refuses an expired token', () => {
    const token = signDownloadToken(claims, SECRET);
    expect(verifyDownloadToken(token, [SECRET], 1_000)).toBeNull();
    expect(verifyDownloadToken(token, [SECRET], 5_000)).toBeNull();
  });

  it('refuses a token signed with another key, and accepts the previous key in rotation', () => {
    const token = signDownloadToken(claims, OTHER);
    expect(verifyDownloadToken(token, [SECRET], 0)).toBeNull();
    expect(verifyDownloadToken(token, [SECRET, OTHER], 0)).toEqual(claims);
  });

  it('refuses any change to the payload', () => {
    const [, signature] = signDownloadToken(claims, SECRET).split('.');
    const forged = Buffer.from(
      JSON.stringify({ t: claims.tenantId, f: 'another-file', u: claims.userId, e: 1_000 }),
    ).toString('base64url');
    expect(verifyDownloadToken(`${forged}.${signature ?? ''}`, [SECRET], 0)).toBeNull();
  });

  it.each(['', 'abc', 'a.b.c', '.', 'eyJ0IjoxfQ.'])('refuses the malformed token %j', (token) => {
    expect(verifyDownloadToken(token, [SECRET], 0)).toBeNull();
  });
});
