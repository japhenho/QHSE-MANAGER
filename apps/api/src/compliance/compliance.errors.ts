import { HttpStatus } from '@nestjs/common';
import { type ComplianceErrorReason, ERROR_CODES } from '@qhse/shared';
import { AppException } from '../common/errors/app.exception.js';

export const UNIQUE_VIOLATION = 'P2002';
export const isUniqueViolation = (error: unknown) =>
  (error as { code?: string }).code === UNIQUE_VIOLATION;

export const notFound = (what: string) =>
  new AppException(ERROR_CODES.NOT_FOUND, `${what} not found`);

export const failure = (
  reason: ComplianceErrorReason,
  message: string,
  status: HttpStatus.CONFLICT | HttpStatus.BAD_REQUEST | HttpStatus.FORBIDDEN = HttpStatus.CONFLICT,
  extra: Record<string, unknown> = {},
) =>
  new AppException(
    status === HttpStatus.CONFLICT
      ? ERROR_CODES.CONFLICT
      : status === HttpStatus.FORBIDDEN
        ? ERROR_CODES.FORBIDDEN
        : ERROR_CODES.BAD_REQUEST,
    message,
    { status, details: { reason, ...extra } },
  );

export const idTaken = () => failure('id_taken', 'This identifier is already used');
export const stale = () => failure('stale_version', 'The record was modified meanwhile; reload it');
