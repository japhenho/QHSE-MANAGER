import { ApiFailure, apiBaseOf } from '../api/http';
import { memorySecrets } from '../test/node-sql';
import { fakeFetch, sessionAnswer, TENANT } from '../test/fake-fetch';
import { DeviceSession, deviceIdOf } from './device-session';

const DEVICE = {
  id: '0190a1b2-0000-7000-8000-0000000000dd',
  label: 'DÉMO Terminal',
  appVersion: '0.1.0',
};
const CREDENTIALS = {
  serverAddress: 'https://qhse.example.test/',
  organization: ' DEMO ',
  email: 'demo.terrain@example.test',
  password: '  exactly as typed ',
};

describe('device session', () => {
  it('a login registers the device; the refresh token goes to the secure store, the access token stays in memory', async () => {
    const { fetch, calls } = fakeFetch({ 'POST /auth/device/login': () => sessionAnswer() });
    const secrets = memorySecrets();
    const session = new DeviceSession({ fetch, secrets, device: DEVICE, allowInsecure: false });
    const profile = await session.login(CREDENTIALS);
    expect(profile).toMatchObject({ apiBase: 'https://qhse.example.test/api/v1', tenant: TENANT });
    expect(calls[0]?.body).toEqual({
      organization: 'demo',
      email: 'demo.terrain@example.test',
      password: '  exactly as typed ',
      device: { ...DEVICE, platform: 'ANDROID' },
    });
    expect(secrets.values.get('session.refresh')).toMatch(new RegExp(`^${TENANT.id}\\.`));
    expect([...secrets.values.values()].join(' ')).not.toContain('access-');
    await expect(session.accessToken()).resolves.toMatch(/^access-/);
  });

  it('an expiring token is renewed once for concurrent callers, and the new refresh token is kept', async () => {
    let now = 0;
    const { fetch, calls } = fakeFetch({
      'POST /auth/device/login': () => sessionAnswer(60),
      'POST /auth/device/refresh': () => sessionAnswer(60),
    });
    const secrets = memorySecrets();
    const session = new DeviceSession({
      fetch,
      secrets,
      device: DEVICE,
      allowInsecure: false,
      now: () => now,
    });
    await session.login(CREDENTIALS);
    const before = secrets.values.get('session.refresh');
    now = 45_000;
    const [a, b] = await Promise.all([session.accessToken(), session.accessToken()]);
    expect(a).toBe(b);
    expect(calls.filter((call) => call.url.endsWith('/refresh'))).toHaveLength(1);
    expect(calls.at(-1)?.body).toEqual({ refreshToken: before });
    expect(secrets.values.get('session.refresh')).not.toBe(before);
  });

  it('a refused renewal (revoked device) ends the session on the device; no network keeps it for later', async () => {
    let answer: 'refuse' | 'offline' = 'offline';
    const { fetch } = fakeFetch({
      'POST /auth/device/login': () => sessionAnswer(),
      'POST /auth/device/refresh': () =>
        answer === 'offline'
          ? 'offline'
          : {
              status: 401,
              body: { code: 'UNAUTHENTICATED', details: { reason: 'device_revoked' } },
            },
    });
    const secrets = memorySecrets();
    await new DeviceSession({ fetch, secrets, device: DEVICE, allowInsecure: false }).login(
      CREDENTIALS,
    );

    const offline = new DeviceSession({ fetch, secrets, device: DEVICE, allowInsecure: false });
    await expect(offline.resume()).resolves.toMatchObject({
      online: false,
      profile: { tenant: TENANT },
    });
    expect(secrets.values.has('session.refresh')).toBe(true);

    answer = 'refuse';
    const revoked = new DeviceSession({ fetch, secrets, device: DEVICE, allowInsecure: false });
    await expect(revoked.resume()).resolves.toBeNull();
    expect(secrets.values.has('session.refresh')).toBe(false);
    expect(secrets.values.has('session.profile')).toBe(false);
  });

  it('logging out forgets the session even when the server cannot be told', async () => {
    const { fetch, calls } = fakeFetch({
      'POST /auth/device/login': () => sessionAnswer(),
      'POST /auth/device/logout': () => 'offline',
    });
    const secrets = memorySecrets();
    const session = new DeviceSession({ fetch, secrets, device: DEVICE, allowInsecure: false });
    await session.login(CREDENTIALS);
    const refresh = secrets.values.get('session.refresh');
    await session.logout();
    expect(calls.at(-1)?.body).toEqual({ refreshToken: refresh });
    expect(secrets.values.has('session.refresh')).toBe(false);
    await expect(session.accessToken()).rejects.toBeInstanceOf(ApiFailure);
  });

  it('the device id is drawn once; the server address must be https outside development', async () => {
    const secrets = memorySecrets();
    let drawn = 0;
    const draw = () => {
      drawn += 1;
      return DEVICE.id;
    };
    expect(await deviceIdOf(secrets, draw)).toBe(DEVICE.id);
    expect(await deviceIdOf(secrets, draw)).toBe(DEVICE.id);
    expect(drawn).toBe(1);
    expect(apiBaseOf('https://qhse.example.test/qhse/', false)).toBe(
      'https://qhse.example.test/qhse/api/v1',
    );
    expect(() => apiBaseOf('http://qhse.example.test', false)).toThrow(ApiFailure);
    expect(apiBaseOf('http://10.0.2.2:3000', true)).toBe('http://10.0.2.2:3000/api/v1');
    expect(() => apiBaseOf('not an address', true)).toThrow(ApiFailure);
    expect(() => apiBaseOf('https://user:pw@qhse.example.test', false)).toThrow(ApiFailure);
  });
});
