import { describe, expect, it } from 'vitest';
import {
  deviceListQuerySchema,
  deviceLoginRequestSchema,
  deviceRefreshRequestSchema,
  revokeDeviceSchema,
} from './devices';

const device = {
  id: '0193a000-0000-7000-8000-000000000001',
  label: '  Tablette DÉMO ',
  platform: 'ANDROID',
  appVersion: '1.0.0',
};
const login = { organization: 'demo', email: 'a@demo.test', password: 'x', device };

describe('device login', () => {
  it('trims the label and keeps the password as typed', () => {
    const parsed = deviceLoginRequestSchema.parse({ ...login, password: ' secret ' });
    expect(parsed.device.label).toBe('Tablette DÉMO');
    expect(parsed.password).toBe(' secret ');
  });

  it.each([
    { ...device, id: '00000000-0000-0000-0000-000000000000' },
    { ...device, platform: 'IOS' },
    { ...device, label: '   ' },
    { ...device, appVersion: '' },
    { ...device, extra: true },
  ])('refuses the device %j', (bad) => {
    expect(deviceLoginRequestSchema.safeParse({ ...login, device: bad }).success).toBe(false);
  });
});

describe('device refresh token', () => {
  it('accepts a tenant-prefixed token only', () => {
    const token = `0193a000-0000-7000-8000-000000000001.${'a'.repeat(43)}`;
    expect(deviceRefreshRequestSchema.safeParse({ refreshToken: token }).success).toBe(true);
    expect(deviceRefreshRequestSchema.safeParse({ refreshToken: 'a'.repeat(43) }).success).toBe(
      false,
    );
  });
});

describe('device revocation and list', () => {
  it('requires a reason and a version', () => {
    expect(revokeDeviceSchema.safeParse({ version: 1, reason: ' ' }).success).toBe(false);
    expect(revokeDeviceSchema.safeParse({ reason: 'Perdu' }).success).toBe(false);
    expect(revokeDeviceSchema.parse({ version: 2, reason: ' Perdu ' }).reason).toBe('Perdu');
  });

  it('filters by status and user', () => {
    expect(deviceListQuerySchema.parse({ status: 'REVOKED' })).toMatchObject({ page: 1 });
    expect(deviceListQuerySchema.safeParse({ status: 'LOST' }).success).toBe(false);
  });
});
