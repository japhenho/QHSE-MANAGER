import { SYNC_REASON_TEXTS } from '@qhse/shared';
import type { SyncEvent, SyncRunReport } from '@qhse/sync';
import { fireEvent, screen } from '@testing-library/react-native';
import { en, fr } from '../i18n/messages';
import { renderIn } from '../test/render';
import { QueueScreen } from './QueueScreen';

function event(id: string, overrides: Partial<SyncEvent>): SyncEvent {
  return {
    id,
    sequence: Number(id.slice(-1)),
    kind: 'incident.create',
    request: { method: 'POST', path: '/incidents', body: {} },
    dependsOn: [],
    recordedAt: '2026-12-26T09:15:00.000+01:00',
    status: 'PENDING',
    released: true,
    attempts: 0,
    lastAttemptAt: null,
    nextAttemptAt: null,
    result: null,
    discarded: null,
    ...overrides,
  };
}

const refused = (reason: string | null, code = 'BAD_REQUEST') => ({
  httpStatus: 422,
  code,
  reason,
  replayed: false,
  body: null,
  receivedAt: '2026-12-26T08:20:00.000Z',
});

const EVENTS: SyncEvent[] = [
  event('e1', {
    status: 'SYNCED',
    kind: 'incident.create',
    attempts: 1,
    result: { ...refused(null), httpStatus: 201, code: null },
  }),
  event('e2', {
    status: 'REJECTED',
    kind: 'incident.attachment',
    attempts: 1,
    result: refused('content_hash_mismatch'),
  }),
  event('e3', { status: 'NEEDS_ATTENTION', kind: 'incident.submit' }),
  event('e4', {
    status: 'CONFLICT',
    kind: 'inspection.answer',
    result: { ...refused(null, 'CONFLICT'), httpStatus: 409 },
  }),
  event('e5', {
    status: 'PENDING',
    kind: 'spill.create',
    discarded: { at: '2026-12-26T08:00:00.000Z', reason: 'doublon', supersededBy: null },
  }),
];

describe('queue screen', () => {
  it('shows each entry with its status and the translated reason of a refusal; an abandoned one is hidden', async () => {
    await renderIn(<QueueScreen load={async () => EVENTS} send={jest.fn()} onBack={jest.fn()} />);
    expect(await screen.findByText(fr.queue.statuses.SYNCED)).toBeOnTheScreen();
    expect(screen.getByText(fr.queue.statuses.REJECTED)).toBeOnTheScreen();
    expect(screen.getByText(SYNC_REASON_TEXTS.fr.content_hash_mismatch)).toBeOnTheScreen();
    expect(screen.getByText(fr.queue.statuses.NEEDS_ATTENTION)).toBeOnTheScreen();
    expect(screen.getByText(fr.queue.statuses.CONFLICT)).toBeOnTheScreen();
    expect(screen.queryByText('spill.create')).toBeNull();
    expect(screen.getAllByText(/^Saisi le 26\/12\/2026/)).toHaveLength(4);
  });

  it('retry sends now, then reloads the list and says why the run stopped', async () => {
    let events = [event('e1', { status: 'PENDING' })];
    const report: SyncRunReport = {
      sent: 1,
      synced: ['e1'],
      conflicts: [],
      rejected: [],
      stopped: 'idle',
      retryAt: null,
    };
    const send = jest.fn(async () => {
      events = [event('e1', { status: 'SYNCED', attempts: 1 })];
      return report;
    });
    await renderIn(<QueueScreen load={async () => events} send={send} onBack={jest.fn()} />, 'en');
    expect(await screen.findByText(en.queue.statuses.PENDING)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: en.queue.retry }));
    expect(send).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(en.queue.statuses.SYNCED)).toBeOnTheScreen();
    expect(screen.getByText(en.queue.stopped.idle)).toBeOnTheScreen();
  });

  it('a revoked device is told that its entries stay on the device', async () => {
    const report: SyncRunReport = {
      sent: 1,
      synced: [],
      conflicts: [],
      rejected: [],
      stopped: 'device_revoked',
      retryAt: null,
    };
    await renderIn(
      <QueueScreen
        load={async () => [event('e1', {})]}
        send={async () => report}
        onBack={jest.fn()}
      />,
    );
    await fireEvent.press(screen.getByRole('button', { name: fr.queue.retry }));
    expect(screen.getByText(fr.queue.stopped.device_revoked)).toBeOnTheScreen();
  });
});
