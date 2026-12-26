import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type FileDownloadLink,
  PERMISSIONS,
  type SpillPhotoFields,
  spillPhotoFieldsSchema,
  type SpillPhotoList,
  type SpillPhotoView,
  uuidParamSchema,
} from '@qhse/shared';
import type { Response } from 'express';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import type { ReceivedFile } from '../files/files.service.js';
import { ContentSha256 } from '../files/content-sha256.decorator.js';
import { UploadErrorsInterceptor } from '../files/upload-errors.interceptor.js';
import { answerUpload } from '../files/upload-outcome.js';
import { SkipIdempotency } from '../idempotency/skip-idempotency.decorator.js';
import { SpillPhotosService } from './spill-photos.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const READ = PERMISSIONS.SPILL_READ;

// Every route is `scoped`: the service applies the visibility of the spill (spill:read or
// spill:manage on its site). No DELETE: removal is logical.
@ApiTags('spills')
@ApiBearerAuth()
@Controller('spills/:id/photos')
export class SpillPhotosController {
  constructor(private readonly photos: SpillPhotosService) {}

  @Get()
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Photos of a spill, removed ones included' })
  list(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<SpillPhotoList> {
    return this.photos.list(actor, id);
  }

  @Post()
  @ApiConsumes('multipart/form-data')
  // The client identifier makes a retried upload safe; the content is not kept twice.
  @SkipIdempotency()
  // spill:report or spill:manage on the site: decided by the service.
  @RequirePermission(READ, { scoped: true })
  @UseInterceptors(UploadErrorsInterceptor, FileInterceptor('file'))
  @ApiOperation({
    summary: 'Add a photo (multipart: "file", optional "id", "caption", "originalSize")',
  })
  async add(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @UploadedFile() file: ReceivedFile | undefined,
    @Body(new ZodValidationPipe(spillPhotoFieldsSchema)) fields: SpillPhotoFields,
    @ContentSha256() expectedSha256: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SpillPhotoView> {
    return answerUpload(response, await this.photos.add(actor, id, file, fields, expectedSha256));
  }

  @Post(':photoId/archive')
  @HttpCode(200)
  // Its author (spill:report) or a manager (spill:manage): decided by the service.
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Remove a photo (logical: it stays listed and traced)' })
  remove(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('photoId', uuid) photoId: string,
  ): Promise<SpillPhotoView> {
    return this.photos.remove(actor, id, photoId);
  }

  @Post(':photoId/download-link')
  @HttpCode(200)
  // A link is a credential: it must never be stored to be replayed.
  @SkipIdempotency()
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Short-lived link to download one photo' })
  downloadLink(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('photoId', uuid) photoId: string,
  ): Promise<FileDownloadLink> {
    return this.photos.issueDownloadLink(actor, id, photoId);
  }
}
