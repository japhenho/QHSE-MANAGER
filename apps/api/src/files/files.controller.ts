import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type FileDownloadLink,
  type FileListQuery,
  fileListQuerySchema,
  type FilePolicy,
  type FileView,
  type Paginated,
  PERMISSIONS,
  type UploadFileFields,
  uploadFileFieldsSchema,
  uuidParamSchema,
} from '@qhse/shared';
import type { Request, Response } from 'express';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { tooManyAttempts } from '../auth/auth.errors.js';
import { Public } from '../auth/public.decorator.js';
import { RateLimiter, type RateLimitRule } from '../auth/rate-limiter.service.js';
import { originOf } from '../auth/request-origin.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { SkipIdempotency } from '../idempotency/skip-idempotency.decorator.js';
import { attachmentDisposition } from './file-name.js';
import { FilesService, type ReceivedFile } from './files.service.js';
import { UploadErrorsInterceptor } from './upload-errors.interceptor.js';

const uuidParam = new ZodValidationPipe(uuidParamSchema);
const DOWNLOAD_LIMIT: RateLimitRule = { name: 'file-download', limit: 60, windowSeconds: 60 };

// File permissions only take effect granted on the whole tenant (not `scoped`): a file
// is not attached to a place of the organisation until a module (documents...) does it.
@ApiTags('files')
@Controller('files')
export class FilesController {
  constructor(
    private readonly files: FilesService,
    private readonly rateLimiter: RateLimiter,
  ) {}

  @Get('policy')
  @ApiBearerAuth()
  @RequirePermission(PERMISSIONS.FILE_UPLOAD)
  @ApiOperation({ summary: 'Accepted types and maximum size of an upload' })
  policy(): FilePolicy {
    return this.files.policy();
  }

  @Post()
  @ApiBearerAuth()
  @ApiConsumes('multipart/form-data')
  // The client identifier makes a retried upload safe; the content is not kept twice.
  @SkipIdempotency()
  @RequirePermission(PERMISSIONS.FILE_UPLOAD)
  @UseInterceptors(UploadErrorsInterceptor, FileInterceptor('file'))
  @ApiOperation({ summary: 'Upload a file (multipart field "file", optional field "id")' })
  upload(
    @CurrentActor() actor: Actor,
    @UploadedFile() file: ReceivedFile | undefined,
    @Body(new ZodValidationPipe(uploadFileFieldsSchema)) fields: UploadFileFields,
  ): Promise<FileView> {
    return this.files.upload(actor, file, fields);
  }

  @Get()
  @ApiBearerAuth()
  @RequirePermission(PERMISSIONS.FILE_READ)
  @ApiOperation({ summary: 'Files of the tenant, most recent first' })
  list(
    @Query(new ZodValidationPipe(fileListQuerySchema)) query: FileListQuery,
  ): Promise<Paginated<FileView>> {
    return this.files.list(query);
  }

  @Get(':id')
  @ApiBearerAuth()
  @RequirePermission(PERMISSIONS.FILE_READ)
  @ApiOperation({ summary: 'Metadata of a file' })
  get(@Param('id', uuidParam) id: string): Promise<FileView> {
    return this.files.get(id);
  }

  @Post(':id/download-link')
  @HttpCode(200)
  @ApiBearerAuth()
  // A link is a credential: it must never be stored to be replayed.
  @SkipIdempotency()
  @RequirePermission(PERMISSIONS.FILE_READ)
  @ApiOperation({ summary: 'Short-lived link to download the file' })
  downloadLink(
    @CurrentActor() actor: Actor,
    @Param('id', uuidParam) id: string,
  ): Promise<FileDownloadLink> {
    return this.files.issueDownloadLink(actor, id);
  }

  @Public()
  @Get('content/:token')
  @ApiOperation({ summary: 'Download through a link issued by POST /files/:id/download-link' })
  async content(
    @Param('token') token: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const wait = this.rateLimiter.consume(DOWNLOAD_LIMIT, request.ip ?? 'unknown');
    if (wait > 0) throw tooManyAttempts(wait);
    const file = await this.files.readWithLink(token, originOf(request));
    response
      .status(200)
      .set({
        'Content-Type': file.mediaType,
        'Content-Length': String(file.content.byteLength),
        'Content-Disposition': attachmentDisposition(file.name),
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        // Even opened in the browser, the file can run nothing.
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Referrer-Policy': 'no-referrer',
      })
      .end(Buffer.from(file.content));
  }
}
