import {
  type CallHandler,
  type ExecutionContext,
  Inject,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { ERROR_CODES } from '@qhse/shared';
import type { Response } from 'express';
import { from, lastValueFrom, type Observable } from 'rxjs';
import type { AuthenticatedRequest } from '../auth/auth.guard.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { ENV, type Env } from '../config/index.js';
import { type DeviceAwareRequest, SyncReceiptsService } from '../sync/index.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import {
  IDEMPOTENCY_HEADER,
  IDEMPOTENCY_KEY_PATTERN,
  REPLAYED_HEADER,
  successStatus,
  WRITE_METHODS,
} from './idempotency-key.js';
import { requestHash } from './request-hash.js';
import { SKIP_IDEMPOTENCY_KEY } from './skip-idempotency.decorator.js';

export { IDEMPOTENCY_HEADER } from './idempotency-key.js';
const DAY_MS = 24 * 3600 * 1000;

const invalidKey = () =>
  new AppException(
    ERROR_CODES.VALIDATION_FAILED,
    'Idempotency-Key must be 8 to 100 characters: letters, digits, "_", ".", ":" or "-"',
    {
      details: [{ path: 'Idempotency-Key', code: 'invalid_format', message: 'Invalid header' }],
    },
  );
const keyReused = () =>
  new AppException(
    ERROR_CODES.CONFLICT,
    'This Idempotency-Key was already used for a different request',
    { details: { reason: 'idempotency_key_reused' } },
  );

/**
 * Idempotent writes (ADR 0004, § 3).
 *
 * When an authenticated write carries an `Idempotency-Key` header, the whole request
 * runs in ONE unit of work: the key is reserved first, the handler executes (its own
 * units of work join this transaction), and its answer is stored with the key before
 * the commit. Then:
 *  - same key, same request (method, path, user, body) → the first answer is returned
 *    again, nothing is executed twice;
 *  - same key, another request → 409 CONFLICT;
 *  - two simultaneous requests with the same key → the second waits for the first
 *    (unique index) and then receives its answer;
 *  - the handler fails → everything is rolled back, key included: the client may retry.
 * Keys are per tenant (Row-Level Security): a key of tenant A means nothing in tenant B.
 *
 * Without the header the request runs as usual. Public routes (login, refresh, logout)
 * never use it: replaying a stored answer would hand out tokens a second time.
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    private readonly db: TenantDatabase,
    private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
    private readonly receipts: SyncReceiptsService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const http = context.switchToHttp();
    const request = http.getRequest<AuthenticatedRequest & DeviceAwareRequest>();
    const header = request.headers[IDEMPOTENCY_HEADER];
    if (header === undefined || !WRITE_METHODS.has(request.method)) return next.handle();
    const actor = request.auth;
    if (!actor) return next.handle();
    if (Reflect.getMetadata(SKIP_IDEMPOTENCY_KEY, context.getHandler()) === true) {
      return next.handle();
    }

    const key = Array.isArray(header) ? undefined : header;
    if (key === undefined || !IDEMPOTENCY_KEY_PATTERN.test(key)) throw invalidKey();

    const response = http.getResponse<Response>();
    const hash = requestHash({
      method: request.method,
      path: request.originalUrl,
      userId: actor.userId,
      body: request.body,
    });
    const status = successStatus(context);

    return from(
      this.db.run(
        async (tx) => {
          const replay = await this.reserve(tx, actor.tenantId, actor.userId, key, hash);
          const device = request.deviceRequest;
          const identity = { tenantId: actor.tenantId, userId: actor.userId };
          if (replay) {
            if (device) {
              await this.receipts.recordSuccess(
                tx,
                identity,
                device,
                'REPLAYED',
                replay.statusCode,
              );
            }
            response.status(replay.statusCode);
            response.setHeader(REPLAYED_HEADER, 'true');
            return replay.response;
          }
          const result = await lastValueFrom(next.handle(), { defaultValue: undefined });
          await tx.idempotencyKey.updateMany({
            where: { key },
            data: {
              statusCode: status,
              response: result === undefined ? undefined : (result as object),
            },
          });
          // Receipt of a device write, in the unit of work of the write (ADR 0012, § 2).
          if (device) await this.receipts.recordSuccess(tx, identity, device, 'ACCEPTED', status);
          return result;
        },
        { timeoutMs: 15_000 },
      ),
    );
  }

  /**
   * Reserves the key, or returns the stored answer of the request that already used it.
   * The insert waits on the unique index while another transaction holds the same key,
   * which serialises concurrent replays.
   */
  private async reserve(
    tx: TenantTransaction,
    tenantId: string,
    userId: string,
    key: string,
    hash: string,
  ): Promise<{ statusCode: number; response: unknown } | null> {
    const inserted = await tx.$executeRaw`
      INSERT INTO idempotency_keys (id, tenant_id, user_id, key, request_hash, status_code)
      VALUES (${uuidv7()}::uuid, ${tenantId}::uuid, ${userId}::uuid, ${key}, ${hash}, 0)
      ON CONFLICT (tenant_id, key) DO NOTHING`;
    if (inserted === 1) {
      // Keep the table small: forget the keys of this tenant older than the retention.
      const expiredBefore = new Date(
        this.clock.now().getTime() - this.env.IDEMPOTENCY_KEY_TTL_DAYS * DAY_MS,
      );
      await tx.idempotencyKey.deleteMany({ where: { createdAt: { lt: expiredBefore } } });
      return null;
    }

    const existing = await tx.idempotencyKey.findFirst({ where: { key } });
    if (!existing || existing.requestHash !== hash) throw keyReused();
    return { statusCode: existing.statusCode, response: existing.response ?? undefined };
  }
}
