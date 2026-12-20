import { type Paginated, PERMISSIONS, type SyncReceiptView } from '@qhse/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { identityWith, jsonResponse, renderApp, TEST_IDENTITY } from '../../test/render-app';

const fr = translations.fr;
const en = translations.en;
const DEVICE_ID = '0193a000-0000-7000-8000-0000000000d1';

interface Call {
  method: string;
  path: string;
  search: URLSearchParams;
}

function stubApi(handlers: Record<string, (call: Call) => Response>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input));
      const call = {
        method: init.method ?? 'GET',
        path: url.pathname.replace('/api/v1', ''),
        search: url.searchParams,
      };
      calls.push(call);
      const handler = handlers[`${call.method} ${call.path}`];
      if (!handler) throw new Error(`Unexpected API call: ${call.method} ${call.path}`);
      return handler(call);
    }),
  );
  return calls;
}

const receipt = (overrides: Partial<SyncReceiptView> = {}): SyncReceiptView => ({
  id: '0193a000-0000-7000-8000-0000000000e1',
  user: { id: TEST_IDENTITY.user.id, email: TEST_IDENTITY.user.email },
  device: { id: DEVICE_ID, label: 'DÉMO Tablette de quart' },
  eventKey: 'demo-event-key-0001',
  method: 'POST',
  route: '/api/v1/incidents',
  clientRecordedAt: '2026-12-18T07:55:00.000Z',
  receivedAt: '2026-12-18T08:00:00.000Z',
  outcome: 'ACCEPTED',
  httpStatus: 201,
  errorCode: null,
  errorReason: null,
  ...overrides,
});
const page = (items: SyncReceiptView[]): Paginated<SyncReceiptView> => ({
  items,
  page: 1,
  pageSize: 25,
  total: items.length,
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('sync log', () => {
  const reader = {
    status: 'authenticated' as const,
    identity: identityWith([PERMISSIONS.SYNC_LOG_READ]),
  };

  it('is reached from the navigation with sync-log:read and shows each outcome', async () => {
    stubApi({
      'GET /sync-receipts': () =>
        jsonResponse(
          page([
            receipt(),
            receipt({
              id: '0193a000-0000-7000-8000-0000000000e2',
              outcome: 'CONFLICT',
              httpStatus: 409,
              errorCode: 'CONFLICT',
              errorReason: 'id_taken',
              clientRecordedAt: null,
            }),
          ]),
        ),
    });
    const { user } = renderApp('/', reader);
    await user.click(await screen.findByRole('link', { name: fr.nav.syncLog }));
    expect(
      await screen.findByRole('heading', { level: 1, name: fr.syncLog.title }),
    ).toBeInTheDocument();
    const table = await screen.findByRole('table');
    expect(await within(table).findByText(fr.syncLog.outcomes.ACCEPTED)).toBeInTheDocument();
    expect(within(table).getByText(fr.syncLog.outcomes.CONFLICT)).toBeInTheDocument();
    expect(screen.getByText('CONFLICT · id_taken')).toBeInTheDocument();
    expect(screen.getByText(fr.syncLog.notDeclared)).toBeInTheDocument();
    expect(screen.getAllByText('POST /api/v1/incidents')).toHaveLength(2);
    // Reading does not give the export.
    expect(screen.queryByRole('button', { name: fr.exports.csvLabel })).not.toBeInTheDocument();
  });

  it('filters by outcome and period, and refuses a reversed period', async () => {
    const calls = stubApi({ 'GET /sync-receipts': () => jsonResponse(page([receipt()])) });
    const { user } = renderApp('/sync-log', reader);
    await screen.findByRole('table');

    await user.selectOptions(
      screen.getByLabelText(fr.syncLog.filterOutcome),
      fr.syncLog.outcomes.REFUSED,
    );
    await waitFor(() => expect(calls.at(-1)?.search.get('outcome')).toBe('REFUSED'));
    await user.type(screen.getByLabelText(fr.syncLog.filterFrom), '2026-12-18');
    await waitFor(() => expect(calls.at(-1)?.search.get('receivedFrom')).toBe('2026-12-18'));

    const before = calls.length;
    await user.type(screen.getByLabelText(fr.syncLog.filterTo), '2026-12-01');
    expect(await screen.findByText(fr.syncLog.periodInvalid)).toBeInTheDocument();
    expect(calls.slice(before).some((call) => call.search.get('receivedTo') === '2026-12-01')).toBe(
      false,
    );
  });

  it('reads a device from the address, from the devices list, and can drop it', async () => {
    const calls = stubApi({
      'GET /devices': () =>
        jsonResponse({
          items: [
            {
              id: DEVICE_ID,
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
            },
          ],
          page: 1,
          pageSize: 25,
          total: 1,
        }),
      'GET /sync-receipts': () => jsonResponse(page([receipt()])),
    });
    const { user } = renderApp('/devices', {
      status: 'authenticated',
      identity: identityWith([PERMISSIONS.DEVICE_MANAGE, PERMISSIONS.SYNC_LOG_READ]),
    });
    await user.click(
      await screen.findByRole('link', {
        name: fr.devices.syncLogOf.replace('{{label}}', 'DÉMO Tablette de quart'),
      }),
    );
    expect(await screen.findByText(fr.syncLog.deviceFilter)).toBeInTheDocument();
    await waitFor(() =>
      expect(
        calls
          .filter((call) => call.path === '/sync-receipts')
          .at(-1)
          ?.search.get('deviceId'),
      ).toBe(DEVICE_ID),
    );
    await user.click(screen.getByRole('button', { name: fr.syncLog.clearFilter }));
    await waitFor(() => expect(calls.at(-1)?.search.has('deviceId')).toBe(false));
  });

  it('offers the export with sync-log:export', async () => {
    stubApi({ 'GET /sync-receipts': () => jsonResponse(page([receipt()])) });
    renderApp('/sync-log', {
      status: 'authenticated',
      identity: identityWith([PERMISSIONS.SYNC_LOG_READ, PERMISSIONS.SYNC_LOG_EXPORT]),
    });
    expect(await screen.findByRole('button', { name: fr.exports.csvLabel })).toBeInTheDocument();
  });

  it('is hidden without sync-log:read, and no devices link offers it', async () => {
    stubApi({
      'GET /devices': () => jsonResponse({ items: [], page: 1, pageSize: 25, total: 0 }),
    });
    renderApp('/', {
      status: 'authenticated',
      identity: identityWith([PERMISSIONS.DEVICE_MANAGE]),
    });
    await screen.findByRole('link', { name: fr.nav.devices });
    expect(screen.queryByRole('link', { name: fr.nav.syncLog })).not.toBeInTheDocument();
  });

  it('has every text in English too', () => {
    expect(Object.keys(en.syncLog.columns)).toEqual(Object.keys(fr.syncLog.columns));
    expect(Object.keys(en.syncLog.outcomes)).toEqual(Object.keys(fr.syncLog.outcomes));
    expect(en.syncLog.title).not.toBe(fr.syncLog.title);
  });
});
