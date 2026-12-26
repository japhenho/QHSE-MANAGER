import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { CONTENT_SHA256_HEADER, CONTENT_SHA256_PATTERN } from '@qhse/shared';
import type { DeviceAwareRequest } from '../sync/device-request.js';
import { fileError } from './files.service.js';

const HEADER = CONTENT_SHA256_HEADER.toLowerCase();

/**
 * The SHA-256 a client announces for the file it uploads (ADR 0012, § 4), handed to
 * `FilesService.inspect`, which compares it with the content received. Optional for the
 * web; a write sent by a field device must carry it, so that a photo damaged on the way is
 * refused rather than stored. An unreadable value is refused too, never ignored.
 */
export const ContentSha256 = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string | undefined => {
    const request = context.switchToHttp().getRequest<DeviceAwareRequest>();
    const raw = request.headers[HEADER];
    if (raw === undefined) {
      if (request.deviceRequest?.write) {
        throw fileError(
          'content_hash_required',
          `A device upload must announce its ${CONTENT_SHA256_HEADER}`,
        );
      }
      return undefined;
    }
    if (typeof raw !== 'string' || !CONTENT_SHA256_PATTERN.test(raw)) {
      throw fileError(
        'content_hash_required',
        `${CONTENT_SHA256_HEADER} must be 64 hexadecimal characters`,
      );
    }
    return raw.toLowerCase();
  },
);
