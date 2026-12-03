import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type AddDocumentVersionFields,
  addDocumentVersionFieldsSchema,
  type CreateDocumentRequest,
  createDocumentSchema,
  type DocumentListQuery,
  documentListQuerySchema,
  type DocumentVersionListQuery,
  documentVersionListQuerySchema,
  type DocumentVersionView,
  type DocumentView,
  type FileDownloadLink,
  type Paginated,
  PERMISSIONS,
  uuidParamSchema,
} from '@qhse/shared';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import type { ReceivedFile } from '../files/files.service.js';
import { UploadErrorsInterceptor } from '../files/upload-errors.interceptor.js';
import { SkipIdempotency } from '../idempotency/skip-idempotency.decorator.js';
import { DocumentsService } from './documents.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const READ = PERMISSIONS.DOCUMENT_READ;
const MANAGE = PERMISSIONS.DOCUMENT_MANAGE;

// Every route is `scoped`: the service filters by the document's company and site.
// No DELETE route and no route that changes a version: documents are archived, versions
// are immutable.
@ApiTags('documents')
@ApiBearerAuth()
@Controller('documents')
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Get()
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'List documents (archived ones hidden by default)' })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(documentListQuerySchema)) query: DocumentListQuery,
  ): Promise<Paginated<DocumentView>> {
    return this.documents.list(actor, query);
  }

  @Get(':id')
  @RequirePermission(READ, { scoped: true })
  get(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<DocumentView> {
    return this.documents.get(actor, id);
  }

  @Post()
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Create a document; its number is attributed by the server' })
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createDocumentSchema)) body: CreateDocumentRequest,
  ): Promise<DocumentView> {
    return this.documents.create(actor, body);
  }

  @Get(':id/versions')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Versions of a document, most recent first' })
  versions(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Query(new ZodValidationPipe(documentVersionListQuerySchema)) query: DocumentVersionListQuery,
  ): Promise<Paginated<DocumentVersionView>> {
    return this.documents.listVersions(actor, id, query);
  }

  @Post(':id/versions')
  @ApiConsumes('multipart/form-data')
  // The client identifier makes a retried upload safe; the content is not kept twice.
  @SkipIdempotency()
  @RequirePermission(MANAGE, { scoped: true })
  @UseInterceptors(UploadErrorsInterceptor, FileInterceptor('file'))
  @ApiOperation({
    summary: 'Publish a new version (multipart: "file", "version", optional "id", "changeNote")',
  })
  addVersion(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @UploadedFile() file: ReceivedFile | undefined,
    @Body(new ZodValidationPipe(addDocumentVersionFieldsSchema)) fields: AddDocumentVersionFields,
  ): Promise<DocumentVersionView> {
    return this.documents.addVersion(actor, id, file, fields);
  }

  @Post(':id/versions/:versionId/download-link')
  @HttpCode(200)
  // A link is a credential: it must never be stored to be replayed.
  @SkipIdempotency()
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Short-lived link to download one version (current or older)' })
  downloadLink(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('versionId', uuid) versionId: string,
  ): Promise<FileDownloadLink> {
    return this.documents.issueDownloadLink(actor, id, versionId);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Archive a document (idempotent)' })
  archive(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<DocumentView> {
    return this.documents.archive(actor, id);
  }

  @Post(':id/restore')
  @HttpCode(200)
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Restore an archived document (idempotent)' })
  restore(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<DocumentView> {
    return this.documents.restore(actor, id);
  }
}
