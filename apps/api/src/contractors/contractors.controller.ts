import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type ContractorDocumentFileFields,
  contractorDocumentFileFieldsSchema,
  type ContractorHistoryEntry,
  type ContractorListQuery,
  contractorListQuerySchema,
  type ContractorOption,
  type ContractorSummary,
  type ContractorTransitionRequest,
  contractorTransitionSchema,
  type ContractorView,
  type CreateContractorDocumentRequest,
  createContractorDocumentSchema,
  type CreateContractorRequest,
  createContractorSchema,
  type FileDownloadLink,
  type Paginated,
  PERMISSIONS,
  type UpdateContractorDocumentRequest,
  updateContractorDocumentSchema,
  type UpdateContractorRequest,
  updateContractorSchema,
  uuidParamSchema,
  type WithdrawContractorDocumentRequest,
  withdrawContractorDocumentSchema,
} from '@qhse/shared';
import {
  type Actor,
  AuthenticatedOnly,
  CurrentActor,
  RequirePermission,
} from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import type { ReceivedFile } from '../files/files.service.js';
import { UploadErrorsInterceptor } from '../files/upload-errors.interceptor.js';
import { SkipIdempotency } from '../idempotency/skip-idempotency.decorator.js';
import { ContractorsService } from './contractors.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const READ = PERMISSIONS.CONTRACTOR_READ;
const MANAGE = PERMISSIONS.CONTRACTOR_MANAGE;

// Contractors are data of the whole tenant (P3-12): every route needs its permission on
// the whole tenant, except the options a manager of people or hours chooses from. No
// DELETE route; only `transitions` changes the prequalification.
@ApiTags('contractors')
@ApiBearerAuth()
@Controller('contractors')
export class ContractorsController {
  constructor(private readonly contractors: ContractorsService) {}

  @Get()
  @RequirePermission(READ)
  @ApiOperation({ summary: 'Contractors of the tenant, with their standing' })
  list(
    @Query(new ZodValidationPipe(contractorListQuerySchema)) query: ContractorListQuery,
  ): Promise<Paginated<ContractorSummary>> {
    return this.contractors.list(query);
  }

  @Get('options')
  @AuthenticatedOnly()
  @ApiOperation({
    summary: 'Contractors a person or hours may be attached to (empty without any right)',
  })
  options(@CurrentActor() actor: Actor): Promise<ContractorOption[]> {
    return this.contractors.options(actor);
  }

  @Post()
  @RequirePermission(MANAGE)
  @ApiOperation({ summary: 'Register a contractor, pending its prequalification' })
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createContractorSchema)) body: CreateContractorRequest,
  ): Promise<ContractorView> {
    return this.contractors.create(actor, body);
  }

  @Get(':id')
  @RequirePermission(READ)
  @ApiOperation({ summary: 'A contractor, its documents and its prequalification' })
  get(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<ContractorView> {
    return this.contractors.get(actor, id);
  }

  @Patch(':id')
  @RequirePermission(MANAGE)
  @ApiOperation({ summary: 'Change the name or the activity of a contractor' })
  update(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateContractorSchema)) body: UpdateContractorRequest,
  ): Promise<ContractorView> {
    return this.contractors.update(actor, id, body);
  }

  @Post(':id/transitions')
  @HttpCode(200)
  // Each rule names its permission (`contractor:qualify` or `contractor:manage`).
  @RequirePermission(READ)
  @ApiOperation({ summary: 'Qualify, reject, suspend, reinstate or reopen a contractor' })
  transition(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(contractorTransitionSchema)) body: ContractorTransitionRequest,
  ): Promise<ContractorView> {
    return this.contractors.transition(actor, id, body);
  }

  @Get(':id/history')
  @RequirePermission(READ)
  @ApiOperation({ summary: 'History of a contractor, from the audit log' })
  history(@Param('id', uuid) id: string): Promise<ContractorHistoryEntry[]> {
    return this.contractors.history(id);
  }

  @Post(':id/documents')
  @RequirePermission(MANAGE)
  @ApiOperation({ summary: 'Ask a document of a contractor' })
  addDocument(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(createContractorDocumentSchema))
    body: CreateContractorDocumentRequest,
  ): Promise<ContractorView> {
    return this.contractors.addDocument(actor, id, body);
  }

  @Patch(':id/documents/:documentId')
  @RequirePermission(MANAGE)
  @ApiOperation({ summary: 'Change the title of a document, or whether it is required' })
  updateDocument(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('documentId', uuid) documentId: string,
    @Body(new ZodValidationPipe(updateContractorDocumentSchema))
    body: UpdateContractorDocumentRequest,
  ): Promise<ContractorView> {
    return this.contractors.updateDocument(actor, id, documentId, body);
  }

  @Post(':id/documents/:documentId/withdraw')
  @HttpCode(200)
  @RequirePermission(MANAGE)
  @ApiOperation({ summary: 'No longer ask a document, with a reason' })
  withdrawDocument(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('documentId', uuid) documentId: string,
    @Body(new ZodValidationPipe(withdrawContractorDocumentSchema))
    body: WithdrawContractorDocumentRequest,
  ): Promise<ContractorView> {
    return this.contractors.withdrawDocument(actor, id, documentId, body);
  }

  @Post(':id/documents/:documentId/files')
  @ApiConsumes('multipart/form-data')
  // The client identifier makes a retried upload safe; the content is not kept twice.
  @SkipIdempotency()
  @RequirePermission(MANAGE)
  @UseInterceptors(UploadErrorsInterceptor, FileInterceptor('file'))
  @ApiOperation({
    summary: 'Receive a file for a document (multipart: "file", "id", "validUntil")',
  })
  addDocumentFile(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('documentId', uuid) documentId: string,
    @UploadedFile() file: ReceivedFile | undefined,
    @Body(new ZodValidationPipe(contractorDocumentFileFieldsSchema))
    fields: ContractorDocumentFileFields,
  ): Promise<ContractorView> {
    return this.contractors.addDocumentFile(actor, id, documentId, file, fields);
  }

  @Post(':id/documents/:documentId/files/:fileId/download-link')
  @HttpCode(200)
  // A link is a credential: it must never be stored to be replayed.
  @SkipIdempotency()
  @RequirePermission(READ)
  @ApiOperation({ summary: 'Short-lived link to download a file received for a document' })
  fileLink(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('documentId', uuid) documentId: string,
    @Param('fileId', uuid) fileId: string,
  ): Promise<FileDownloadLink> {
    return this.contractors.issueFileLink(actor, id, documentId, fileId);
  }
}
