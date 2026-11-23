import {
  BadRequestException,
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  PayloadTooLargeException,
} from '@nestjs/common';
import { ERROR_CODES } from '@qhse/shared';
import { catchError, type Observable, throwError } from 'rxjs';
import { AppException } from '../common/errors/app.exception.js';
import { tooLarge } from './files.service.js';

/**
 * Bound before the multipart parser: gives its errors the stable envelope (a file over
 * the size limit is stopped while it is received, never held whole in memory).
 */
@Injectable()
export class UploadErrorsInterceptor implements NestInterceptor {
  intercept(_context: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      catchError((error: unknown) => {
        if (error instanceof PayloadTooLargeException) return throwError(() => tooLarge());
        if (error instanceof BadRequestException && !(error instanceof AppException)) {
          return throwError(
            () => new AppException(ERROR_CODES.BAD_REQUEST, 'Malformed upload request'),
          );
        }
        return throwError(() => error);
      }),
    );
  }
}
