import { type DeviceView, type Paginated, PERMISSIONS } from '@qhse/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { identityWith, jsonResponse, renderApp, TEST_IDENTITY } from '../../test/render-app';

const fr = translations.fr;
const en = translations.en;

interface Call {
  method: string;
  path: string;
  search: string;
  body: unknown;
  idempotencyKey: string | null;
}

function stubApi(handlers: Record<string, (call: Call) => Response>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input));
      const headers = new Headers(init.headers);
      const call = {
        method: init.method ?? 'GET',
        path: url.pathname.replace('/api/v1', ''),
        search: url.search,
        body: init.body ? JSON.parse(String(init.body)) : undefined,
        idempotencyKey: headers.get('Idempotency-Key'),
      };
      calls.push(call);
      const handler = handlers[`${call.method} ${call.path}`];
      if (!handler) throw new Error(`Unexpected API call: ${call.method} ${call.path}`);
      return handler(call);
    }),
  );
  return calls;
}

const device = (overrides: Partial<DeviceView> = {}): DeviceView => ({
  id: '0193a000-0000-7000-8000-0000000000d1',
  user: { id: TEST_IDENTITY.user.id, email: TEST_IDENTITY.user.email },
  label: 'DÉMO Tablette de quart',
  platform: 'ANDROID',
  appVersion: '0.1.0',
  status: 'ACTIVE',
  createdAt: '2026-12-01T08:00:00.000Z',
  lastSeenAt: '2026-12-18T08:00:00.000Z',
  revokedAt: null,
  revokedReason: null,
  version: 1,
  ...overrides,
});
const page = (items: DeviceView[]): Paginated<DeviceView> => ({
  items,
  page: 1,
  pageSize: 25,
  total: items.length,
});
const error = (status: number, code: string, details: object) =>
  jsonResponse({ code, message: 'developer text', details }, status);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('my devices (account page)', () => {
  it('lists my devices and revokes one with a reason', async () => {
    const active = device();
    const revoked = device({
      id: '0193a000-0000-7000-8000-0000000000d2',
      label: 'DÉMO Ancien téléphone',
      status: 'REVOKED',
      revokedAt: '2026-12-10T08:00:00.000Z',
      revokedReason: 'Perdu',
      version: 2,
    });
    let current = [active, revoked];
    const calls = stubApi({
      'GET /devices/mine': () => jsonResponse(current),
      [`POST /devices/mine/${active.id}/revoke`]: () => {
        current = [{ ...active, status: 'REVOKED', version: 2 }, revoked];
        return jsonResponse(current[0]);
      },
    });
    const { user } = renderApp('/account');

    const card = (await screen.findByRole('heading', { name: fr.devices.mine.title })).closest(
      'section, div',
    ) as HTMLElement;
    expect(await screen.findByText(active.label)).toBeInTheDocument();
    expect(screen.getByText(revoked.label)).toBeInTheDocument();
    // Only the active device can be revoked.
    const buttons = within(card.parentElement ?? card).getAllByRole('button', {
      name: fr.devices.revoke.open,
    });
    expect(buttons).toHaveLength(1);

    await user.click(buttons[0] as HTMLElement);
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: fr.devices.revoke.confirm }));
    expect(await within(dialog).findByText(fr.devices.revoke.reasonMissing)).toBeInTheDocument();
    expect(calls.some((call) => call.method === 'POST')).toBe(false);

    await user.type(within(dialog).getByLabelText(fr.devices.revoke.reason), '  Remplacé ');
    await user.click(within(dialog).getByRole('button', { name: fr.devices.revoke.confirm }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    const post = calls.find((call) => call.method === 'POST');
    expect(post).toMatchObject({
      path: `/devices/mine/${active.id}/revoke`,
      body: { version: 1, reason: 'Remplacé' },
    });
    expect(post?.idempotencyKey).toBeTruthy();
    await waitFor(() =>
      expect(screen.queryAllByRole('button', { name: fr.devices.revoke.open })).toHaveLength(0),
    );
  });

  it('says so when no device is registered', async () => {
    stubApi({ 'GET /devices/mine': () => jsonResponse([]) });
    renderApp('/account');
    expect(await screen.findByText(fr.devices.mine.emptyTitle)).toBeInTheDocument();
  });
});

describe('devices of the tenant', () => {
  const manager = {
    status: 'authenticated' as const,
    identity: identityWith([PERMISSIONS.DEVICE_MANAGE]),
  };

  it('is reached from the navigation with device:manage, and filtered by state and text', async () => {
    const calls = stubApi({
      'GET /devices': () => jsonResponse(page([device()])),
    });
    const { user } = renderApp('/', manager);
    await user.click(await screen.findByRole('link', { name: fr.nav.devices }));
    expect(
      await screen.findByRole('heading', { level: 1, name: fr.devices.list.title }),
    ).toBeInTheDocument();
    expect(await screen.findByText(TEST_IDENTITY.user.email)).toBeInTheDocument();

    await user.selectOptions(
      screen.getByLabelText(fr.devices.list.filterStatus),
      fr.devices.statuses.REVOKED,
    );
    await waitFor(() =>
      expect(calls.some((call) => call.search.includes('status=REVOKED'))).toBe(true),
    );
    await user.type(screen.getByLabelText(fr.devices.list.search), 'agent');
    await user.click(screen.getByRole('button', { name: fr.devices.list.searchSubmit }));
    await waitFor(() =>
      expect(calls.some((call) => call.search.includes('search=agent'))).toBe(true),
    );
  });

  it('is hidden without device:manage', async () => {
    stubApi({});
    renderApp('/', { status: 'authenticated', identity: identityWith([]) });
    await screen.findByRole('link', { name: new RegExp(fr.account.myAccount) });
    expect(screen.queryByRole('link', { name: fr.nav.devices })).not.toBeInTheDocument();
  });

  it('explains a stale version and reloads the list', async () => {
    const calls = stubApi({
      'GET /devices': () => jsonResponse(page([device()])),
      [`POST /devices/${device().id}/revoke`]: () =>
        error(409, 'CONFLICT', { reason: 'stale_version' }),
    });
    const { user } = renderApp('/devices', manager);
    await user.click(await screen.findByRole('button', { name: fr.devices.revoke.open }));
    const dialog = await screen.findByRole('alertdialog');
    await user.type(within(dialog).getByLabelText(fr.devices.revoke.reason), 'Perdu');
    await user.click(within(dialog).getByRole('button', { name: fr.devices.revoke.confirm }));
    expect(await within(dialog).findByText(fr.devices.errors.stale_version)).toBeInTheDocument();
    await waitFor(() =>
      expect(calls.filter((call) => call.method === 'GET').length).toBeGreaterThan(1),
    );
  });

  it('has every text in English too', () => {
    expect(Object.keys(en.devices.list.columns)).toEqual(Object.keys(fr.devices.list.columns));
    expect(en.devices.errors.device_conflict).not.toBe(fr.devices.errors.device_conflict);
  });
});
