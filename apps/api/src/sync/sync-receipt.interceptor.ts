import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { catchError, defer, from, map, mergeMap, type Observable, throwError } from 'rxjs';
import type { AuthenticatedRequest } from '../auth/auth.guard.js';
import type { Response } from 'express';
import { REPLAYED_HEADER, successStatus } from '../idempotency/idempotency-key.js';
import { type DeviceAwareRequest, idempotencyKeyRequired } from './device-request.js';
import { SyncReceiptsService } from './sync-receipts.service.js';

/**
 * Receipts of the device writes that fail (ADR 0012, § 2). Runs around the idempotency
 * interceptor: when the route, its validation or the idempotency check refuses, the
 * unit of work of the write is already rolled back here, and the receipt is written
 * alone. Accepted and replayed writes are recorded by the idempotency interceptor, in
 * the unit of work of the write. A permission refused by the guard never reaches
 * interceptors: the guard records that receipt itself.
 *
 * A route that skips idempotency (a one-time link, an upload under a client identifier) is
 * recorded here once it succeeded: replayed when its answer carries `Idempotent-Replayed`.
 *
 * A device write must carry its `Idempotency-Key` (the event id): without it, a replay
 * after a lost answer would write twice.
 */
@Injectable()
export class SyncReceiptInterceptor implements NestInterceptor {
  constructor(private readonly receipts: SyncReceiptsService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const request = context.switchToHttp().getRequest<AuthenticatedRequest & DeviceAwareRequest>();
    const device = request.deviceRequest;
    const actor = request.auth;
    if (!device?.write || !actor) return next.handle();
    const identity = { tenantId: actor.tenantId, userId: actor.userId };

    return defer(() => {
      if (device.eventKey === null) throw idempotencyKeyRequired();
      return next.handle();
    }).pipe(
      // A route that skips idempotency wrote outside its unit of work: record it now.
      // An upload under a client identifier says itself when it gave back an earlier one.
      mergeMap((value: unknown) =>
        device.recorded
          ? [value]
          : from(
              this.receipts.recordSuccessAlone(
                identity,
                device,
                replayed(context) ? 'REPLAYED' : 'ACCEPTED',
                successStatus(context),
              ),
            ).pipe(map(() => value)),
      ),
      catchError((error: unknown) =>
        from(this.receipts.recordFailure(identity, device, error)).pipe(
          mergeMap(() => throwError(() => error)),
        ),
      ),
    );
  }
}

function replayed(context: ExecutionContext): boolean {
  return context.switchToHttp().getResponse<Response>().getHeader(REPLAYED_HEADER) === 'true';
}
