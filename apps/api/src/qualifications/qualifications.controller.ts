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
  type GrantQualificationRequest,
  grantQualificationSchema,
  PERMISSIONS,
  type PersonQualifications,
  type QualificationProofFields,
  qualificationProofFieldsSchema,
  type QualificationTransitionRequest,
  qualificationTransitionSchema,
  type QualificationView,
  uuidParamSchema,
} from '@qhse/shared';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import type { ReceivedFile } from '../files/files.service.js';
import { UploadErrorsInterceptor } from '../files/upload-errors.interceptor.js';
import { SkipIdempotency } from '../idempotency/skip-idempotency.decorator.js';
import { QualificationsService } from './qualifications.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const READ = PERMISSIONS.QUALIFICATION_READ;
const MANAGE = PERMISSIONS.QUALIFICATION_MANAGE;

// Every route is scoped: the service checks the permission on the person's site (404
// outside it). No DELETE, no PATCH: a qualification is withdrawn, then granted again.
@ApiTags('qualifications')
@ApiBearerAuth()
@Controller('people/:personId/qualifications')
export class QualificationsController {
  constructor(private readonly qualifications: QualificationsService) {}

  @Get()
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Qualifications of a person, and whether they are fit today' })
  list(
    @CurrentActor() actor: Actor,
    @Param('personId', uuid) personId: string,
  ): Promise<PersonQualifications> {
    return this.qualifications.list(actor, personId);
  }

  @Post()
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Grant a qualification (end from the type unless given)' })
  grant(
    @CurrentActor() actor: Actor,
    @Param('personId', uuid) personId: string,
    @Body(new ZodValidationPipe(grantQualificationSchema)) body: GrantQualificationRequest,
  ): Promise<QualificationView> {
    return this.qualifications.grant(actor, personId, body);
  }

  @Post(':id/transitions')
  @HttpCode(200)
  // The table of the workflow names the permission; the service checks it on the site.
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Withdraw a qualification, with a reason' })
  transition(
    @CurrentActor() actor: Actor,
    @Param('personId', uuid) personId: string,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(qualificationTransitionSchema))
    body: QualificationTransitionRequest,
  ): Promise<QualificationView> {
    return this.qualifications.transition(actor, personId, id, body);
  }

  @Post(':id/proofs')
  @ApiConsumes('multipart/form-data')
  // The client identifier makes a retried upload safe; the content is not kept twice.
  @SkipIdempotency()
  @RequirePermission(MANAGE, { scoped: true })
  @UseInterceptors(UploadErrorsInterceptor, FileInterceptor('file'))
  @ApiOperation({ summary: 'Add a proof to an active qualification (multipart: "file", "id")' })
  addProof(
    @CurrentActor() actor: Actor,
    @Param('personId', uuid) personId: string,
    @Param('id', uuid) id: string,
    @UploadedFile() file: ReceivedFile | undefined,
    @Body(new ZodValidationPipe(qualificationProofFieldsSchema)) fields: QualificationProofFields,
  ): Promise<QualificationView> {
    return this.qualifications.addProof(actor, personId, id, file, fields);
  }

  @Post(':id/proofs/:proofId/download-link')
  @HttpCode(200)
  // A link is a credential: it must never be stored to be replayed.
  @SkipIdempotency()
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Short-lived link to download a proof' })
  proofLink(
    @CurrentActor() actor: Actor,
    @Param('personId', uuid) personId: string,
    @Param('id', uuid) id: string,
    @Param('proofId', uuid) proofId: string,
  ): Promise<FileDownloadLink> {
    return this.qualifications.issueProofLink(actor, personId, id, proofId);
  }
}
