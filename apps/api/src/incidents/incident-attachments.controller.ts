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
  type IncidentAttachmentFields,
  incidentAttachmentFieldsSchema,
  type IncidentAttachmentList,
  type IncidentAttachmentView,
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
import { IncidentAttachmentsService } from './incident-attachments.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);

// Every route is `scoped`: the service applies the visibility of the incident (a draft:
// its reporter alone; otherwise incident:read on its site). No DELETE: removal is logical.
@ApiTags('incidents')
@ApiBearerAuth()
@Controller('incidents/:id/attachments')
export class IncidentAttachmentsController {
  constructor(private readonly attachments: IncidentAttachmentsService) {}

  @Get()
  @RequirePermission(PERMISSIONS.INCIDENT_READ, { scoped: true })
  @ApiOperation({ summary: 'Attachments of an incident, removed ones included' })
  list(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<IncidentAttachmentList> {
    return this.attachments.list(actor, id);
  }

  @Post()
  @ApiConsumes('multipart/form-data')
  // The client identifier makes a retried upload safe; the content is not kept twice.
  @SkipIdempotency()
  @RequirePermission(PERMISSIONS.INCIDENT_REPORT, { scoped: true })
  @UseInterceptors(UploadErrorsInterceptor, FileInterceptor('file'))
  @ApiOperation({
    summary: 'Attach a file (multipart: "file", optional "id", "caption", "originalSize")',
  })
  async add(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @UploadedFile() file: ReceivedFile | undefined,
    @Body(new ZodValidationPipe(incidentAttachmentFieldsSchema)) fields: IncidentAttachmentFields,
    @ContentSha256() expectedSha256: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<IncidentAttachmentView> {
    return answerUpload(
      response,
      await this.attachments.add(actor, id, file, fields, expectedSha256),
    );
  }

  @Post(':attachmentId/archive')
  @HttpCode(200)
  // Its author (incident:report) or a qualifier (incident:qualify): decided by the service.
  @RequirePermission(PERMISSIONS.INCIDENT_READ, { scoped: true })
  @ApiOperation({ summary: 'Remove an attachment (logical: it stays listed and traced)' })
  remove(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('attachmentId', uuid) attachmentId: string,
  ): Promise<IncidentAttachmentView> {
    return this.attachments.remove(actor, id, attachmentId);
  }

  @Post(':attachmentId/download-link')
  @HttpCode(200)
  // A link is a credential: it must never be stored to be replayed.
  @SkipIdempotency()
  @RequirePermission(PERMISSIONS.INCIDENT_READ, { scoped: true })
  @ApiOperation({ summary: 'Short-lived link to download one attachment' })
  downloadLink(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('attachmentId', uuid) attachmentId: string,
  ): Promise<FileDownloadLink> {
    return this.attachments.issueDownloadLink(actor, id, attachmentId);
  }
}
