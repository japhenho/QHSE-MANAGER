import type { SyncEvent, SyncStore } from './types';

// Events are JSON: a copy keeps callers from changing what is stored.
const copy = (event: SyncEvent): SyncEvent => JSON.parse(JSON.stringify(event)) as SyncEvent;

/** A queue kept in memory: for tests, and as the reference behaviour of a store. */
export class MemorySyncStore implements SyncStore {
  private readonly events = new Map<string, SyncEvent>();

  load(): Promise<SyncEvent[]> {
    return Promise.resolve([...this.events.values()].map(copy));
  }

  save(event: SyncEvent): Promise<void> {
    this.events.set(event.id, copy(event));
    return Promise.resolve();
  }
}
