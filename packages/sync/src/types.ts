/**
 * The six statuses a person sees for an event of the local queue (ADR 0012, § 5).
 *  - `LOCAL`: entered, not yet ready to leave (draft);
 *  - `PENDING`: ready, waiting in the queue;
 *  - `SYNCED`: accepted by the server;
 *  - `CONFLICT`: the server changed meanwhile (`409`); a person decides (ADR 0013);
 *  - `REJECTED`: refused for good (right withdrawn, out of scope, business rule);
 *  - `NEEDS_ATTENTION`: depends on an event rejected, in conflict or abandoned.
 */
export const SYNC_STATUSES = [
  'LOCAL',
  'PENDING',
  'SYNCED',
  'CONFLICT',
  'REJECTED',
  'NEEDS_ATTENTION',
] as const;
export type SyncStatus = (typeof SYNC_STATUSES)[number];

export type SyncMethod = 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/**
 * A file sent to the attachment route of a record (ADR 0012, § 4), as a multipart form:
 * the content is read from the device only when the event leaves, never kept in the queue.
 */
export interface SyncUpload {
  /** Where the file lives on the device (a path or a local key), given to `SyncFileSource`. */
  fileRef: string;
  fileName: string;
  mediaType: string;
  /** SHA-256 of the content, computed at capture (hexadecimal): `X-Content-SHA256`. */
  sha256: string;
  /** The other fields of the form, e.g. the client `id` of the attachment, a caption. */
  fields: Record<string, string>;
}

/** A request to an existing route of the API, never a generic operation (ADR 0012, § 1). */
export interface SyncRequest {
  method: SyncMethod;
  /** Path under the API prefix, e.g. `/incidents` or `/incidents/<id>/transitions`. */
  path: string;
  /** JSON body; a creation carries the client `id` of its record. Not with `upload`. */
  body?: unknown;
  /** A file instead of a JSON body. */
  upload?: SyncUpload;
}

/** What the server answered last, kept for the person and for the record mapping. */
export interface SyncResult {
  /** `0` when the engine decided without sending (`local_file_missing`). */
  httpStatus: number;
  /** Stable error code of the `ApiError` envelope, when refused. */
  code: string | null;
  /** `details.reason` of the envelope, when present. */
  reason: string | null;
  /** The server sent back the first answer of this key (`Idempotent-Replayed`). */
  replayed: boolean;
  /** Body of an accepted answer (the record as the server wrote it); `null` otherwise. */
  body: unknown;
  receivedAt: string;
}

/** An abandonment is an explicit, reasoned gesture, kept and counted (ADR 0013, § 3). */
export interface SyncDiscard {
  at: string;
  reason: string;
  /** The event that replaces this one, when a person re-applied the entry. */
  supersededBy: string | null;
}

export interface SyncEvent {
  /** Drawn when the entry is made; sent as `Idempotency-Key`. */
  id: string;
  /** Rank of capture: events leave in this order. */
  sequence: number;
  /** Free label of the gesture for display, e.g. `incident.create`. */
  kind: string;
  request: SyncRequest;
  /** Events that must be accepted first (the record a photo or a transition belongs to). */
  dependsOn: string[];
  /** Local time of the entry, with its offset (`X-Client-Recorded-At`). */
  recordedAt: string;
  status: SyncStatus;
  /** Whether the event left the draft state; `NEEDS_ATTENTION` comes back to it. */
  released: boolean;
  attempts: number;
  lastAttemptAt: string | null;
  /** Before this instant the event is not sent again (growing delay). */
  nextAttemptAt: string | null;
  result: SyncResult | null;
  discarded: SyncDiscard | null;
}

/** Where the queue lives: an encrypted database on the device, memory in tests. */
export interface SyncStore {
  /** Every event, in any order. */
  load(): Promise<SyncEvent[]>;
  /** Inserts or replaces the event of this `id`. */
  save(event: SyncEvent): Promise<void>;
}

/** Headers of every queued request (ADR 0012, § 1), and of a file (§ 4). */
export interface SyncHeaders {
  'Idempotency-Key': string;
  'X-Client-Recorded-At': string;
  'X-Content-SHA256'?: string;
}

/** Where the files of the queue are read when they leave: the device's storage, memory in tests. */
export interface SyncFileSource {
  /** The content, or `null` when the file is no longer on the device. */
  read(fileRef: string): Promise<Uint8Array | null>;
}

export type TransportOutcome =
  | {
      kind: 'response';
      status: number;
      /** `Idempotent-Replayed: true` was present. */
      replayed: boolean;
      /** Parsed JSON body, or `null` when empty or not JSON. */
      body: unknown;
      /** `Retry-After`, in seconds, when the server gave one. */
      retryAfterSeconds: number | null;
    }
  /** No answer: no network, connection cut, timeout. The server may or may not have acted. */
  | { kind: 'unreachable'; detail: string };

/**
 * How a request reaches the server; the device adds its id and the access token. A request
 * with an `upload` comes with the content of its file.
 */
export interface SyncTransport {
  send(request: SyncRequest, headers: SyncHeaders, content?: Uint8Array): Promise<TransportOutcome>;
}
