import { fireEvent, render, screen } from '@testing-library/react-native';
import App, { type AppDeps } from '../App';
import { DeviceSession } from './auth/device-session';
import { fr } from './i18n/messages';
import { openEncryptedDatabase } from './storage/encrypted-database';
import { createQueue } from './sync/queue';
import { fakeFetch, sessionAnswer, TENANT, USER } from './test/fake-fetch';
import { fakeRandomBytes, memorySecrets, nodeSqlDriver } from './test/node-sql';

const SITE = {
  id: '0190a1b2-0000-7000-8000-000000000051',
  name: 'DÉMO Site',
  companyName: 'DÉMO',
  timeZone: 'Africa/Douala',
};
let uuids = 0;
const newUuid = () => {
  uuids += 1;
  return `0190a1b2-0000-7000-8000-${String(900 + uuids).padStart(12, '0')}`;
};

function deps(overrides: Partial<AppDeps> & Pick<AppDeps, 'fetch'>): AppDeps {
  return {
    driver: nodeSqlDriver({ cipher: true }),
    secrets: memorySecrets(),
    randomBytes: fakeRandomBytes,
    newUuid,
    allowInsecure: false,
    appVersion: '0.1.0',
    deviceLabel: 'DÉMO Terminal',
    initialLocale: 'fr',
    ...overrides,
  };
}

describe('application', () => {
  it('refuses to start without SQLCipher: no login screen, nothing asked of the server', async () => {
    const { fetch, calls } = fakeFetch({});
    const secrets = memorySecrets();
    await render(<App deps={deps({ fetch, secrets, driver: nodeSqlDriver({ cipher: false }) })} />);
    expect(await screen.findByText(fr.blocked.encryption)).toBeOnTheScreen();
    expect(screen.queryByLabelText(fr.login.password)).toBeNull();
    expect(calls).toHaveLength(0);
    expect(secrets.values.size).toBe(0);
  });

  it('signs in, opens the account, and warns before signing out with entries still queued', async () => {
    const { fetch, calls } = fakeFetch({
      'POST /auth/device/login': () => sessionAnswer(),
      'POST /auth/device/logout': () => ({ status: 204 }),
      'GET /offline/sites': () => ({ status: 200, body: { items: [SITE] } }),
    });
    const driver = nodeSqlDriver({ cipher: true });
    const secrets = memorySecrets();
    const appDeps = deps({ fetch, driver, secrets });
    await render(<App deps={appDeps} />);
    await fireEvent.changeText(
      await screen.findByLabelText(fr.login.server),
      'https://qhse.example.test',
    );
    await fireEvent.changeText(screen.getByLabelText(fr.login.organization), 'demo');
    await fireEvent.changeText(screen.getByLabelText(fr.login.email), USER.email);
    await fireEvent.changeText(screen.getByLabelText(fr.login.password), 'mot de passe');
    await fireEvent.press(screen.getByRole('button', { name: fr.login.submit }));

    expect(await screen.findByText(TENANT.name)).toBeOnTheScreen();
    expect(await screen.findByText(`${SITE.name} · ${SITE.companyName}`)).toBeOnTheScreen();
    // The login registered the device drawn once and kept in the secure store.
    expect((calls[0]?.body as { device: { id: string } }).device.id).toBe(
      secrets.values.get('device.id'),
    );

    // An entry made offline sits in the account's encrypted database.
    const connection = await openEncryptedDatabase(appDeps, {
      tenantId: TENANT.id,
      userId: USER.id,
    });
    await createQueue({
      connection,
      fetch,
      apiBase: 'https://qhse.example.test/api/v1',
      deviceId: 'd',
      accessToken: async () => 't',
      newId: newUuid,
    }).add({ kind: 'incident.create', request: { method: 'POST', path: '/incidents', body: {} } });

    await fireEvent.press(screen.getByRole('button', { name: fr.home.logout }));
    expect(await screen.findByText(/^1 saisie\(s\) ne sont pas encore envoyées/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: fr.logout.confirm }));
    expect(await screen.findByLabelText(fr.login.password)).toBeOnTheScreen();
    expect(secrets.values.has('session.refresh')).toBe(false);
    // The database and its key stay: the same account finds its entry again.
    expect(secrets.values.has(`db-key.${TENANT.id}.${USER.id}`)).toBe(true);
    expect(calls.map((call) => `${call.method} ${new URL(call.url).pathname}`)).toContain(
      'POST /api/v1/auth/device/logout',
    );
  });

  it('a kept session opens offline on the data of the device', async () => {
    const secrets = memorySecrets();
    const online = fakeFetch({ 'POST /auth/device/login': () => sessionAnswer() });
    await new DeviceSession({
      fetch: online.fetch,
      secrets,
      allowInsecure: false,
      device: { id: '0190a1b2-0000-7000-8000-0000000000dd', label: 'x', appVersion: '0.1.0' },
    }).login({
      serverAddress: 'https://qhse.example.test',
      organization: 'demo',
      email: USER.email,
      password: 'p',
    });

    const { fetch } = fakeFetch({
      'POST /auth/device/refresh': () => 'offline',
      'GET /offline/sites': () => 'offline',
    });
    await render(<App deps={deps({ fetch, secrets })} />);
    expect(await screen.findByText(TENANT.name)).toBeOnTheScreen();
    expect(await screen.findByText(fr.home.offline)).toBeOnTheScreen();
    expect(screen.getByText(fr.home.sitesEmpty)).toBeOnTheScreen();
  });
});
