import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type FileDownloadLink,
  type CapaEvidenceFields,
  capaEvidenceFieldsSchema,
  type CapaEvidenceList,
  type CapaEvidenceView,
  PERMISSIONS,
  uuidParamSchema,
} from '@qhse/shared';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import type { ReceivedFile } from '../files/files.service.js';
import { UploadErrorsInterceptor } from '../files/upload-errors.interceptor.js';
import { SkipIdempotency } from '../idempotency/skip-idempotency.decorator.js';
import { CapaEvidenceService } from './capa-evidence.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);

// Every route is `scoped`: the service applies the visibility of the action (capa:read or
// capa:manage on its site); adding and removing are for the owner or a manager of the
// site's actions, decided by the service. No DELETE: removal is logical.
@ApiTags('capa')
@ApiBearerAuth()
@Controller('capa/:id/evidence')
export class CapaEvidenceController {
  constructor(private readonly evidence: CapaEvidenceService) {}

  @Get()
  @RequirePermission(PERMISSIONS.CAPA_READ, { scoped: true })
  @ApiOperation({ summary: 'Evidence of an action, removed pieces included' })
  list(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<CapaEvidenceList> {
    return this.evidence.list(actor, id);
  }

  @Post()
  @ApiConsumes('multipart/form-data')
  // The client identifier makes a retried upload safe; the content is not kept twice.
  @SkipIdempotency()
  @RequirePermission(PERMISSIONS.CAPA_READ, { scoped: true })
  @UseInterceptors(UploadErrorsInterceptor, FileInterceptor('file'))
  @ApiOperation({
    summary: 'Add evidence (multipart: "file", optional "id", "caption", "originalSize")',
  })
  add(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @UploadedFile() file: ReceivedFile | undefined,
    @Body(new ZodValidationPipe(capaEvidenceFieldsSchema)) fields: CapaEvidenceFields,
  ): Promise<CapaEvidenceView> {
    return this.evidence.add(actor, id, file, fields);
  }

  @Post(':evidenceId/archive')
  @HttpCode(200)
  // The owner or a manager of the site's actions: decided by the service.
  @RequirePermission(PERMISSIONS.CAPA_READ, { scoped: true })
  @ApiOperation({ summary: 'Remove evidence (logical: it stays listed and traced)' })
  remove(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('evidenceId', uuid) evidenceId: string,
  ): Promise<CapaEvidenceView> {
    return this.evidence.remove(actor, id, evidenceId);
  }

  @Post(':evidenceId/download-link')
  @HttpCode(200)
  // A link is a credential: it must never be stored to be replayed.
  @SkipIdempotency()
  @RequirePermission(PERMISSIONS.CAPA_READ, { scoped: true })
  @ApiOperation({ summary: 'Short-lived link to download one piece of evidence' })
  downloadLink(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('evidenceId', uuid) evidenceId: string,
  ): Promise<FileDownloadLink> {
    return this.evidence.issueDownloadLink(actor, id, evidenceId);
  }
}
