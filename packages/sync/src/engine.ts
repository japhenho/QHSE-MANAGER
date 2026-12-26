import {
  classifyResponse,
  DEFAULT_RETRY,
  errorOf,
  type RetryPolicy,
  retryDelayMs,
} from './classify';
import {
  SYNC_STATUSES,
  type SyncEvent,
  type SyncFileSource,
  type SyncRequest,
  type SyncStatus,
  type SyncStore,
  type SyncTransport,
} from './types';

/** A gesture the engine refuses; `code` is stable, for the device to translate. */
export class SyncError extends Error {
  constructor(
    readonly code:
      | 'unknown_event'
      | 'unknown_dependency'
      | 'not_editable'
      | 'not_releasable'
      | 'not_discardable'
      | 'not_supersedable'
      | 'in_flight'
      | 'invalid_request',
    message: string,
  ) {
    super(message);
    this.name = 'SyncError';
  }
}

export interface SyncEngineOptions {
  store: SyncStore;
  transport: SyncTransport;
  /** Reads the files of upload events when they leave; required to queue one. */
  files?: SyncFileSource;
  /** Draws an event id (a UUID): the platform gives its generator. */
  newId: () => string;
  /** Device clock; it decides only the delays between attempts, never a business time. */
  now?: () => Date;
  /** Local time of an entry with its offset; defaults to UTC (`…Z`). */
  localTime?: (at: Date) => string;
  retry?: RetryPolicy;
}

export interface NewSyncEvent {
  kind: string;
  request: SyncRequest;
  /** Ids of earlier events that must be accepted first. */
  dependsOn?: readonly string[];
  /** Keep it as a draft (`LOCAL`) until `release`. */
  draft?: boolean;
}

/**
 * Why a run stopped:
 *  - `idle`: nothing more can leave now (empty, drafts, or events waiting on others);
 *  - `waiting`: the next event is held until `retryAt` (growing delay);
 *  - `retry_later`: no answer, or the server could not answer: tried again from `retryAt`;
 *  - `unauthenticated`: the session must be reopened; nothing changed;
 *  - `device_revoked`: this device may send nothing more; nothing changed.
 */
export type SyncStop = 'idle' | 'waiting' | 'retry_later' | 'unauthenticated' | 'device_revoked';

export interface SyncRunReport {
  /** Requests sent in this run, answered or not. */
  sent: number;
  synced: string[];
  conflicts: string[];
  rejected: string[];
  stopped: SyncStop;
  retryAt: string | null;
}

export type SyncSummary = Record<SyncStatus, number> & { discarded: number };

const UNUSABLE: ReadonlySet<SyncStatus> = new Set(['REJECTED', 'CONFLICT', 'NEEDS_ATTENTION']);
const SETTLED: ReadonlySet<SyncStatus> = new Set(['SYNCED', 'REJECTED', 'CONFLICT']);

const bySequence = (a: SyncEvent, b: SyncEvent) => a.sequence - b.sequence;
const SHA256 = /^[0-9a-fA-F]{64}$/;
/** `reason` of a result the engine writes itself: the file left the device before the event. */
export const LOCAL_FILE_MISSING = 'local_file_missing';

/**
 * The local queue and its sender (ADR 0012, § 1, 5 and 6), free of any UI or platform:
 * the device gives a store (encrypted database) and a transport (HTTP with its session).
 *
 *  - One event at a time, in the order of entry; an event leaves only once each event it
 *    depends on is accepted.
 *  - Each event is a request to an existing route, sent with its own id as
 *    `Idempotency-Key`: a lost answer is resent as is, and the server answers it once.
 *  - A `409` becomes a conflict for a person and is never sent again by the engine; a
 *    rejection, a conflict or an abandonment puts the events depending on it in
 *    `NEEDS_ATTENTION` without sending them.
 *  - No answer, or a server that cannot answer: the event stays `PENDING` and the run
 *    stops, so nothing overtakes it; it is tried again after a growing, capped delay.
 */
export class SyncEngine {
  private readonly store: SyncStore;
  private readonly transport: SyncTransport;
  private readonly files: SyncFileSource | null;
  private readonly newId: () => string;
  private readonly now: () => Date;
  private readonly localTime: (at: Date) => string;
  private readonly retry: RetryPolicy;
  private running: Promise<SyncRunReport> | null = null;
  private inFlight: string | null = null;
  /** Gestures are applied one after the other, never interleaved with a send. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(options: SyncEngineOptions) {
    this.store = options.store;
    this.transport = options.transport;
    this.files = options.files ?? null;
    this.newId = options.newId;
    this.now = options.now ?? (() => new Date());
    this.localTime = options.localTime ?? ((at) => at.toISOString());
    this.retry = options.retry ?? DEFAULT_RETRY;
  }

  /** Every event, in the order of entry. */
  async events(): Promise<SyncEvent[]> {
    return (await this.store.load()).sort(bySequence);
  }

  async event(id: string): Promise<SyncEvent> {
    const found = (await this.store.load()).find((event) => event.id === id);
    if (!found) throw new SyncError('unknown_event', `No event ${id}`);
    return found;
  }

  /** Counts by status of the events still in the queue, and the abandoned ones apart. */
  async summary(): Promise<SyncSummary> {
    const summary = Object.fromEntries(SYNC_STATUSES.map((status) => [status, 0])) as SyncSummary;
    summary.discarded = 0;
    for (const event of await this.store.load()) {
      if (event.discarded) summary.discarded += 1;
      else summary[event.status] += 1;
    }
    return summary;
  }

  /** Records an entry; it gets the next rank and, unless a draft, waits to be sent. */
  add(input: NewSyncEvent): Promise<SyncEvent> {
    return this.serial(async () => {
      const events = await this.store.load();
      const event = this.create(events, input);
      await this.store.save(event);
      await this.propagate([...events, event]);
      return this.event(event.id);
    });
  }

  /** Changes a draft that never left: its key stays, nothing was sent with it. */
  edit(id: string, request: SyncRequest): Promise<SyncEvent> {
    return this.serial(async () => {
      const event = await this.event(id);
      if (event.status !== 'LOCAL' || event.discarded) {
        throw new SyncError('not_editable', 'Only a draft that never left can change');
      }
      this.assertRequest(request);
      const changed = { ...event, request };
      await this.store.save(changed);
      return changed;
    });
  }

  /** A draft becomes ready to leave. */
  release(id: string): Promise<SyncEvent> {
    return this.serial(async () => {
      const event = await this.event(id);
      if (event.status !== 'LOCAL' || event.discarded) {
        throw new SyncError('not_releasable', 'Only a draft can be released');
      }
      const released: SyncEvent = { ...event, status: 'PENDING', released: true };
      await this.store.save(released);
      return released;
    });
  }

  /**
   * Abandons an entry, explicitly and with a reason (ADR 0013, § 3): it stays in the
   * store, counted apart, and the events depending on it need attention. An accepted
   * event is on the server already: it cannot be abandoned here.
   */
  discard(id: string, reason: string): Promise<SyncEvent> {
    return this.serial(async () => {
      const event = await this.event(id);
      this.assertDiscardable(event, reason);
      const discarded = this.discarded(event, reason, null);
      await this.store.save(discarded);
      await this.propagate(await this.store.load());
      return this.event(id);
    });
  }

  /**
   * A person settles an event in conflict, rejected or needing attention by entering it
   * again (ADR 0013, § 3): the old event is abandoned (`superseded`), the new one takes
   * the next rank with its own key, and the events that depended on the old one depend
   * on the new one and wait again.
   */
  supersede(id: string, input: NewSyncEvent): Promise<SyncEvent> {
    return this.serial(async () => {
      const events = await this.store.load();
      const old = events.find((event) => event.id === id);
      if (!old) throw new SyncError('unknown_event', `No event ${id}`);
      if (old.discarded || !UNUSABLE.has(old.status)) {
        throw new SyncError(
          'not_supersedable',
          'Only an event in conflict, rejected or needing attention is entered again',
        );
      }
      const replacement = this.create(events, input);
      await this.store.save(replacement);
      await this.store.save(this.discarded(old, 'superseded', replacement.id));
      for (const event of events) {
        if (event.id === id || event.discarded || !event.dependsOn.includes(id)) continue;
        const dependsOn = event.dependsOn.map((dependency) =>
          dependency === id ? replacement.id : dependency,
        );
        const status: SyncStatus =
          event.status === 'NEEDS_ATTENTION'
            ? event.released
              ? 'PENDING'
              : 'LOCAL'
            : event.status;
        await this.store.save({ ...event, dependsOn, status });
      }
      await this.propagate(await this.store.load());
      return this.event(replacement.id);
    });
  }

  /**
   * Sends what can leave, one event at a time. A run already going is joined, never
   * doubled. `ignoreDelay` sends the next event at once (the network just came back).
   */
  run(options: { ignoreDelay?: boolean } = {}): Promise<SyncRunReport> {
    if (!this.running) {
      this.running = this.serial(() => this.drain(options.ignoreDelay ?? false)).finally(() => {
        this.running = null;
      });
    }
    return this.running;
  }

  // ------------------------------------------------------------------ internals

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** A request carries a JSON body or a file, never both; a file needs its fingerprint. */
  private assertRequest(request: SyncRequest): void {
    const { upload } = request;
    if (!upload) return;
    if (request.body !== undefined) {
      throw new SyncError('invalid_request', 'A request carries a body or a file, not both');
    }
    if (!SHA256.test(upload.sha256)) {
      throw new SyncError(
        'invalid_request',
        'The SHA-256 of the file is 64 hexadecimal characters',
      );
    }
    if (!this.files) {
      throw new SyncError('invalid_request', 'No file source to read the file from');
    }
  }

  private create(events: readonly SyncEvent[], input: NewSyncEvent): SyncEvent {
    this.assertRequest(input.request);
    const known = new Set(events.map((event) => event.id));
    const dependsOn = [...new Set(input.dependsOn ?? [])];
    const unknown = dependsOn.find((dependency) => !known.has(dependency));
    if (unknown !== undefined) {
      throw new SyncError('unknown_dependency', `No event ${unknown} to depend on`);
    }
    const now = this.now();
    const sequence = events.reduce((max, event) => Math.max(max, event.sequence), 0) + 1;
    const draft = input.draft ?? false;
    return {
      id: this.newId(),
      sequence,
      kind: input.kind,
      request: input.request,
      dependsOn,
      recordedAt: this.localTime(now),
      status: draft ? 'LOCAL' : 'PENDING',
      released: !draft,
      attempts: 0,
      lastAttemptAt: null,
      nextAttemptAt: null,
      result: null,
      discarded: null,
    };
  }

  private assertDiscardable(event: SyncEvent, reason: string): void {
    if (this.inFlight === event.id) {
      throw new SyncError('in_flight', 'The event is being sent');
    }
    if (event.status === 'SYNCED' || event.discarded || reason.trim().length === 0) {
      throw new SyncError(
        'not_discardable',
        'Only an event not yet accepted is abandoned, with a reason',
      );
    }
  }

  private discarded(event: SyncEvent, reason: string, supersededBy: string | null): SyncEvent {
    return {
      ...event,
      discarded: { at: this.now().toISOString(), reason, supersededBy },
    };
  }

  /**
   * Events whose dependency is rejected, in conflict, abandoned or itself needing
   * attention need attention too, from one to the next; they are never sent.
   */
  private async propagate(events: readonly SyncEvent[]): Promise<void> {
    const byId = new Map(events.map((event) => [event.id, event]));
    const unusable = (id: string) => {
      const dependency = byId.get(id);
      return !dependency || dependency.discarded !== null || UNUSABLE.has(dependency.status);
    };
    for (const event of [...events].sort(bySequence)) {
      if (event.discarded || SETTLED.has(event.status) || event.status === 'NEEDS_ATTENTION') {
        continue;
      }
      if (event.dependsOn.some(unusable)) {
        const marked: SyncEvent = { ...event, status: 'NEEDS_ATTENTION' };
        byId.set(event.id, marked);
        await this.store.save(marked);
      }
    }
  }

  private next(events: readonly SyncEvent[]): SyncEvent | undefined {
    const byId = new Map(events.map((event) => [event.id, event]));
    return [...events]
      .sort(bySequence)
      .find(
        (event) =>
          event.status === 'PENDING' &&
          !event.discarded &&
          event.dependsOn.every((id) => byId.get(id)?.status === 'SYNCED'),
      );
  }

  private async drain(ignoreDelay: boolean): Promise<SyncRunReport> {
    const report: SyncRunReport = {
      sent: 0,
      synced: [],
      conflicts: [],
      rejected: [],
      stopped: 'idle',
      retryAt: null,
    };
    let first = true;
    for (;;) {
      const event = this.next(await this.store.load());
      if (!event) return report;
      const now = this.now();
      if (
        event.nextAttemptAt !== null &&
        Date.parse(event.nextAttemptAt) > now.getTime() &&
        !(ignoreDelay && first)
      ) {
        return { ...report, stopped: 'waiting', retryAt: event.nextAttemptAt };
      }
      first = false;

      // The file is read when it leaves, never kept in the queue (ADR 0012, § 4).
      let content: Uint8Array | undefined;
      if (event.request.upload) {
        let read: Uint8Array | null;
        try {
          read = (await this.files?.read(event.request.upload.fileRef)) ?? null;
        } catch {
          // The storage could not answer now: like a lost answer, nothing is decided.
          return this.later(event, now, null, report);
        }
        if (read === null) {
          await this.store.save({
            ...event,
            status: 'REJECTED',
            nextAttemptAt: null,
            result: {
              httpStatus: 0,
              code: null,
              reason: LOCAL_FILE_MISSING,
              replayed: false,
              body: null,
              receivedAt: now.toISOString(),
            },
          });
          report.rejected.push(event.id);
          await this.propagate(await this.store.load());
          continue;
        }
        content = read;
      }

      // Counted before sending: an attempt cut by the end of the app still counts.
      const attempt: SyncEvent = {
        ...event,
        attempts: event.attempts + 1,
        lastAttemptAt: now.toISOString(),
      };
      await this.store.save(attempt);
      this.inFlight = event.id;
      let outcome;
      try {
        outcome = await this.transport.send(
          event.request,
          {
            'Idempotency-Key': event.id,
            'X-Client-Recorded-At': event.recordedAt,
            ...(event.request.upload ? { 'X-Content-SHA256': event.request.upload.sha256 } : {}),
          },
          content,
        );
      } catch (error) {
        outcome = {
          kind: 'unreachable' as const,
          detail: error instanceof Error ? error.message : 'transport failure',
        };
      } finally {
        this.inFlight = null;
      }
      report.sent += 1;
      const receivedAt = this.now();

      if (outcome.kind === 'unreachable') {
        return this.later(attempt, receivedAt, null, report);
      }
      const verdict = classifyResponse(outcome.status, outcome.body);
      if (verdict.outcome === 'retry') {
        return this.later(attempt, receivedAt, outcome.retryAfterSeconds, report);
      }
      if (verdict.outcome === 'pause') {
        return { ...report, stopped: verdict.cause };
      }
      const { code, reason } = errorOf(outcome.body);
      const result = {
        httpStatus: outcome.status,
        code,
        reason,
        replayed: outcome.replayed,
        body: verdict.outcome === 'synced' ? outcome.body : null,
        receivedAt: receivedAt.toISOString(),
      };
      const status: SyncStatus =
        verdict.outcome === 'synced'
          ? 'SYNCED'
          : verdict.outcome === 'conflict'
            ? 'CONFLICT'
            : 'REJECTED';
      await this.store.save({ ...attempt, status, result, nextAttemptAt: null });
      if (status === 'SYNCED') report.synced.push(event.id);
      else {
        if (status === 'CONFLICT') report.conflicts.push(event.id);
        else report.rejected.push(event.id);
        await this.propagate(await this.store.load());
      }
    }
  }

  private async later(
    attempt: SyncEvent,
    at: Date,
    retryAfterSeconds: number | null,
    report: SyncRunReport,
  ): Promise<SyncRunReport> {
    const delay = retryDelayMs(attempt.attempts, this.retry, retryAfterSeconds);
    const retryAt = new Date(at.getTime() + delay).toISOString();
    await this.store.save({ ...attempt, nextAttemptAt: retryAt });
    return { ...report, stopped: 'retry_later', retryAt };
  }
}
