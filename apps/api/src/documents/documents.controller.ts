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
  type AcknowledgeDocumentRequest,
  acknowledgeDocumentSchema,
  type AddDocumentRecipientsRequest,
  addDocumentRecipientsSchema,
  type DocumentCandidateQuery,
  documentCandidateQuerySchema,
  type DocumentHistoryEntry,
  type DocumentPerson,
  type DocumentReadingItem,
  type DocumentRecipientsView,
  type DocumentVersionTransitionRequest,
  documentVersionTransitionSchema,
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

  @Get('reading-list')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Current versions distributed to the caller, not yet acknowledged' })
  readingList(@CurrentActor() actor: Actor): Promise<DocumentReadingItem[]> {
    return this.documents.readingList(actor);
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

  @Post(':id/versions/:versionId/transitions')
  @HttpCode(200)
  // The rule of each step names its permission on the document's place (manage or approve).
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({
    summary: 'A step of the version circuit: submit, review, approve, return, abandon',
  })
  transition(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('versionId', uuid) versionId: string,
    @Body(new ZodValidationPipe(documentVersionTransitionSchema))
    body: DocumentVersionTransitionRequest,
  ): Promise<DocumentView> {
    return this.documents.transition(actor, id, versionId, body);
  }

  @Get(':id/history')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'History of the document, read from the audit log' })
  history(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<DocumentHistoryEntry[]> {
    return this.documents.history(actor, id);
  }

  @Get(':id/candidates')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Accounts that may review and approve, or receive, the document' })
  candidates(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Query(new ZodValidationPipe(documentCandidateQuerySchema)) query: DocumentCandidateQuery,
  ): Promise<DocumentPerson[]> {
    return this.documents.candidates(actor, id, query.role);
  }

  @Get(':id/recipients')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Recipients and their acknowledgement of the current version' })
  recipients(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<DocumentRecipientsView> {
    return this.documents.recipients(actor, id);
  }

  @Post(':id/recipients')
  @HttpCode(200)
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Distribute the document to accounts that may read it' })
  addRecipients(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(addDocumentRecipientsSchema)) body: AddDocumentRecipientsRequest,
  ): Promise<DocumentRecipientsView> {
    return this.documents.addRecipients(actor, id, body);
  }

  @Post(':id/recipients/:userId/remove')
  @HttpCode(200)
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Stop distributing the document to an account' })
  removeRecipient(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('userId', uuid) userId: string,
  ): Promise<DocumentRecipientsView> {
    return this.documents.removeRecipient(actor, id, userId);
  }

  @Post(':id/acknowledgements')
  @HttpCode(200)
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'The caller, a recipient, acknowledges the current version' })
  acknowledge(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(acknowledgeDocumentSchema)) body: AcknowledgeDocumentRequest,
  ): Promise<DocumentView> {
    return this.documents.acknowledge(actor, id, body);
  }
}
