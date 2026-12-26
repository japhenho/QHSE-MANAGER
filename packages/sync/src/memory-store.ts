import type { SyncEvent, SyncFileSource, SyncStore } from './types';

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

/** Files kept in memory, by reference: for tests. */
export class MemoryFileSource implements SyncFileSource {
  private readonly files = new Map<string, Uint8Array>();

  put(fileRef: string, content: Uint8Array): void {
    this.files.set(fileRef, Uint8Array.from(content));
  }

  remove(fileRef: string): void {
    this.files.delete(fileRef);
  }

  read(fileRef: string): Promise<Uint8Array | null> {
    const content = this.files.get(fileRef);
    return Promise.resolve(content ? Uint8Array.from(content) : null);
  }
}
