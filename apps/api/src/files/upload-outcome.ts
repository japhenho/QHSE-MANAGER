import type { Response } from 'express';
import { REPLAYED_HEADER } from '../idempotency/idempotency-key.js';

/**
 * What an upload under a client identifier gave: the record, and whether it was written
 * by an earlier attempt (the same identifier and the same content). Upload routes skip the
 * idempotency interceptor, so they say it themselves, the same way: a client, and the
 * device receipt, can tell a replay from a first write (ADR 0012, § 4).
 */
export interface UploadOutcome<T> {
  view: T;
  replayed: boolean;
}

export function answerUpload<T>(response: Response, outcome: UploadOutcome<T>): T {
  if (outcome.replayed) response.setHeader(REPLAYED_HEADER, 'true');
  return outcome.view;
}
