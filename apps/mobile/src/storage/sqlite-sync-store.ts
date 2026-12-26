import type { SyncEvent, SyncStore } from '@qhse/sync';
import type { SqlConnection } from './sql';

/** The queue of `@qhse/sync` in the encrypted database: one row per event. */
export class SqliteSyncStore implements SyncStore {
  constructor(private readonly connection: SqlConnection) {}

  async load(): Promise<SyncEvent[]> {
    const rows = await this.connection.all<{ payload: string }>(
      'SELECT payload FROM sync_events ORDER BY sequence',
    );
    return rows.map((row) => JSON.parse(row.payload) as SyncEvent);
  }

  async save(event: SyncEvent): Promise<void> {
    await this.connection.run(
      'INSERT INTO sync_events (id, sequence, payload) VALUES (?, ?, ?) ' +
        'ON CONFLICT (id) DO UPDATE SET sequence = excluded.sequence, payload = excluded.payload',
      [event.id, event.sequence, JSON.stringify(event)],
    );
  }
}
