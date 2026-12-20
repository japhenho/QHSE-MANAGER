import { z } from 'zod';
import { calendarDateSchema } from './capa';
import { paginationQuerySchema } from './pagination';

/**
 * Sync log (ADR 0012, § 2, lot P5-02). Every write a field device sends leaves one
 * receipt: accepted, replayed (same `Idempotency-Key`, the first answer sent again),
 * refused, or in conflict (`409`). A receipt holds references only: who, which device,
 * which route, when, and the stable error code. Never the body of the request.
 */

/** Header naming the device that sends the request (ADR 0012, § 1). */
export const DEVICE_ID_HEADER = 'X-Device-Id';
/** Header carrying the local time the event was recorded on the device (information only). */
export const CLIENT_RECORDED_AT_HEADER = 'X-Client-Recorded-At';

export const SYNC_OUTCOMES = ['ACCEPTED', 'REPLAYED', 'REFUSED', 'CONFLICT'] as const;
export type SyncOutcome = (typeof SYNC_OUTCOMES)[number];

/** Stable reasons in `details.reason` of the errors raised for device requests. */
export const SYNC_ERROR_REASONS = ['device_revoked', 'idempotency_key_required'] as const;
export type SyncErrorReason = (typeof SYNC_ERROR_REASONS)[number];

/** `GET /sync-receipts` (and its export): the days are UTC calendar days, both included. */
export const syncReceiptListQuerySchema = paginationQuerySchema
  .extend({
    deviceId: z.uuid().optional(),
    userId: z.uuid().optional(),
    outcome: z.enum(SYNC_OUTCOMES).optional(),
    receivedFrom: calendarDateSchema.optional(),
    receivedTo: calendarDateSchema.optional(),
  })
  .refine(
    (query) =>
      query.receivedFrom === undefined ||
      query.receivedTo === undefined ||
      query.receivedFrom <= query.receivedTo,
    { path: ['receivedTo'], message: 'must not be before receivedFrom' },
  );
export type SyncReceiptListQuery = z.infer<typeof syncReceiptListQuerySchema>;

export interface SyncReceiptView {
  id: string;
  user: { id: string; email: string };
  device: { id: string; label: string };
  /** The `Idempotency-Key` of the event; `null` when the device sent none (refused). */
  eventKey: string | null;
  method: string;
  /** Route template, never the actual path: `/api/v1/incidents/:id/transitions`. */
  route: string;
  /** What the device declared (ISO 8601), `null` if absent or unreadable. */
  clientRecordedAt: string | null;
  /** Server time, ISO 8601 UTC. */
  receivedAt: string;
  outcome: SyncOutcome;
  httpStatus: number;
  /** Stable code of the error envelope, when refused or in conflict. */
  errorCode: string | null;
  /** `details.reason` of the error, when it has one. */
  errorReason: string | null;
}

/** What a refused or conflicting request makes of its status: a `409` is a conflict. */
export function syncOutcomeOf(httpStatus: number): Extract<SyncOutcome, 'REFUSED' | 'CONFLICT'> {
  return httpStatus === 409 ? 'CONFLICT' : 'REFUSED';
}
