import { type ExecutionContext, HttpStatus, RequestMethod } from '@nestjs/common';
import { HTTP_CODE_METADATA, METHOD_METADATA } from '@nestjs/common/constants.js';

/** Header of an idempotent write (ADR 0004, § 3), as Express lower-cases it. */
export const IDEMPOTENCY_HEADER = 'idempotency-key';
/** Set on an answer that gives back what an earlier attempt already wrote. */
export const REPLAYED_HEADER = 'Idempotent-Replayed';

/** What a valid `Idempotency-Key` looks like. */
export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_.:-]{8,100}$/;

/** Methods that write, hence may carry an `Idempotency-Key`. */
export const WRITE_METHODS: ReadonlySet<string> = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Status the route answers with on success: its `@HttpCode`, else Nest's default. */
export function successStatus(context: ExecutionContext): number {
  const handler = context.getHandler();
  const declared = Reflect.getMetadata(HTTP_CODE_METADATA, handler) as number | undefined;
  if (declared !== undefined) return declared;
  const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
  return method === RequestMethod.POST ? HttpStatus.CREATED : HttpStatus.OK;
}
