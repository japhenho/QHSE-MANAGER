import { SetMetadata } from '@nestjs/common';

export const SKIP_IDEMPOTENCY_KEY = 'idempotency:skip';

/**
 * The route never stores nor replays its answer, even with an Idempotency-Key: its
 * answer holds a secret (an activation or reset link) that must not sit in the
 * idempotency table for weeks. Such a route must prevent duplicates by itself.
 */
export const SkipIdempotency = (): MethodDecorator => SetMetadata(SKIP_IDEMPOTENCY_KEY, true);
