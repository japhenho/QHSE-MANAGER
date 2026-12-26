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
  type InspectionPhotoFields,
  inspectionPhotoFieldsSchema,
  type InspectionPhotoList,
  type InspectionPhotoView,
  PERMISSIONS,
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
import { InspectionPhotosService } from './inspection-photos.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);

// Every route is `scoped`: the service applies the visibility of the inspection
// (inspection:read or inspection:manage on its site); adding and removing are for the
// inspector, while the inspection is in progress. No DELETE: removal is logical.
@ApiTags('inspections')
@ApiBearerAuth()
@Controller('inspections/:id/photos')
export class InspectionPhotosController {
  constructor(private readonly photos: InspectionPhotosService) {}

  @Get()
  @RequirePermission(PERMISSIONS.INSPECTION_READ, { scoped: true })
  @ApiOperation({ summary: 'Photos of an inspection, removed ones included' })
  list(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<InspectionPhotoList> {
    return this.photos.list(actor, id);
  }

  @Post()
  @ApiConsumes('multipart/form-data')
  // The client identifier makes a retried upload safe; the content is not kept twice.
  @SkipIdempotency()
  @RequirePermission(PERMISSIONS.INSPECTION_PERFORM, { scoped: true })
  @UseInterceptors(UploadErrorsInterceptor, FileInterceptor('file'))
  @ApiOperation({
    summary: 'Add a photo of a point (multipart: "file", "pointId", optional "id", "originalSize")',
  })
  async add(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @UploadedFile() file: ReceivedFile | undefined,
    @Body(new ZodValidationPipe(inspectionPhotoFieldsSchema)) fields: InspectionPhotoFields,
    @ContentSha256() expectedSha256: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<InspectionPhotoView> {
    return answerUpload(response, await this.photos.add(actor, id, file, fields, expectedSha256));
  }

  @Post(':photoId/archive')
  @HttpCode(200)
  @RequirePermission(PERMISSIONS.INSPECTION_PERFORM, { scoped: true })
  @ApiOperation({ summary: 'Remove a photo (logical: it stays listed and traced)' })
  remove(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('photoId', uuid) photoId: string,
  ): Promise<InspectionPhotoView> {
    return this.photos.remove(actor, id, photoId);
  }

  @Post(':photoId/download-link')
  @HttpCode(200)
  // A link is a credential: it must never be stored to be replayed.
  @SkipIdempotency()
  @RequirePermission(PERMISSIONS.INSPECTION_READ, { scoped: true })
  @ApiOperation({ summary: 'Short-lived link to download one photo' })
  downloadLink(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('photoId', uuid) photoId: string,
  ): Promise<FileDownloadLink> {
    return this.photos.issueDownloadLink(actor, id, photoId);
  }
}
