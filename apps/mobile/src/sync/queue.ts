import { fetchTransport, SyncEngine, type FetchLike } from '@qhse/sync';
import { SqliteSyncStore } from '../storage/sqlite-sync-store';
import type { SqlConnection } from '../storage/sql';

/** Local time with its offset, e.g. `2026-12-26T09:15:00.000+01:00` (`X-Client-Recorded-At`). */
export function localTimeWithOffset(at: Date): string {
  const offset = -at.getTimezoneOffset();
  const local = new Date(at.getTime() + offset * 60_000).toISOString().slice(0, -1);
  const sign = offset >= 0 ? '+' : '-';
  const hours = String(Math.floor(Math.abs(offset) / 60)).padStart(2, '0');
  const minutes = String(Math.abs(offset) % 60).padStart(2, '0');
  return `${local}${sign}${hours}:${minutes}`;
}

export interface QueueDeps {
  connection: SqlConnection;
  fetch: FetchLike;
  apiBase: string;
  deviceId: string;
  accessToken: () => Promise<string>;
  newId: () => string;
}

/** The queue of this account, in its encrypted database, sent with the device session. */
export function createQueue(deps: QueueDeps): SyncEngine {
  return new SyncEngine({
    store: new SqliteSyncStore(deps.connection),
    transport: fetchTransport({
      baseUrl: deps.apiBase,
      deviceId: deps.deviceId,
      accessToken: deps.accessToken,
      fetch: deps.fetch,
    }),
    newId: deps.newId,
    localTime: localTimeWithOffset,
  });
}
