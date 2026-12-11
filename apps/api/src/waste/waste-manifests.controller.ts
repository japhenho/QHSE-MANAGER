import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreateWasteManifestRequest,
  createWasteManifestSchema,
  type FileDownloadLink,
  type Paginated,
  type PdfParams,
  pdfParamsSchema,
  PERMISSIONS,
  type RecordWasteReceiptRequest,
  recordWasteReceiptSchema,
  type SetWasteManifestLotsRequest,
  setWasteManifestLotsSchema,
  type UpdateWasteManifestRequest,
  updateWasteManifestSchema,
  uuidParamSchema,
  type WasteManifestFormOptions,
  type WasteManifestHistoryEntry,
  type WasteManifestListQuery,
  wasteManifestListQuerySchema,
  type WasteManifestSummary,
  type WasteManifestTransitionRequest,
  wasteManifestTransitionSchema,
  type WasteManifestView,
  type WasteReceiptFileFields,
  wasteReceiptFileFieldsSchema,
} from '@qhse/shared';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import type { ReceivedFile } from '../files/files.service.js';
import { UploadErrorsInterceptor } from '../files/upload-errors.interceptor.js';
import { SkipIdempotency } from '../idempotency/skip-idempotency.decorator.js';
import { pdfFile } from '../pdf/pdf.js';
import { WasteManifestsService } from './waste-manifests.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const READ = PERMISSIONS.WASTE_READ;
const MANAGE = PERMISSIONS.WASTE_MANAGE;

// Every route is scoped: the service filters on the manifest's site (404 outside the
// scope). No DELETE route: a manifest is cancelled, never deleted. The status changes
// only through transitions, whose permission the state machine checks on the site.
@ApiTags('waste')
@ApiBearerAuth()
@Controller('waste-manifests')
export class WasteManifestsController {
  constructor(private readonly manifests: WasteManifestsService) {}

  @Get()
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Waste removal manifests of the sites of the caller’s scope' })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(wasteManifestListQuerySchema)) query: WasteManifestListQuery,
  ): Promise<Paginated<WasteManifestSummary>> {
    return this.manifests.list(actor, query);
  }

  @Get('options')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Sites, types and collectors the caller may prepare removals with' })
  options(@CurrentActor() actor: Actor): Promise<WasteManifestFormOptions> {
    return this.manifests.options(actor);
  }

  @Post()
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Prepare a removal manifest (number given by the server)' })
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createWasteManifestSchema)) body: CreateWasteManifestRequest,
  ): Promise<WasteManifestView> {
    return this.manifests.create(actor, body);
  }

  @Get(':id')
  @RequirePermission(READ, { scoped: true })
  get(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<WasteManifestView> {
    return this.manifests.get(actor, id);
  }

  @Get(':id/history')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'History of a manifest, read from the audit log' })
  history(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<WasteManifestHistoryEntry[]> {
    return this.manifests.history(actor, id);
  }

  @Patch(':id')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Edit a draft manifest, with the version read' })
  update(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateWasteManifestSchema)) body: UpdateWasteManifestRequest,
  ): Promise<WasteManifestView> {
    return this.manifests.update(actor, id, body);
  }

  @Put(':id/lots')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Set the lots of a draft manifest (full list)' })
  setLots(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(setWasteManifestLotsSchema)) body: SetWasteManifestLotsRequest,
  ): Promise<WasteManifestView> {
    return this.manifests.setLots(actor, id, body);
  }

  @Put(':id/receipt')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Record what the destination received, while removed' })
  recordReceipt(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(recordWasteReceiptSchema)) body: RecordWasteReceiptRequest,
  ): Promise<WasteManifestView> {
    return this.manifests.recordReceipt(actor, id, body);
  }

  @Post(':id/transitions')
  @HttpCode(200)
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Remove, receive, close or cancel a manifest' })
  transition(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(wasteManifestTransitionSchema))
    body: WasteManifestTransitionRequest,
  ): Promise<WasteManifestView> {
    return this.manifests.transition(actor, id, body);
  }

  @Post(':id/receipt-files')
  @ApiConsumes('multipart/form-data')
  // The client identifier makes a retried upload safe; the content is not kept twice.
  @SkipIdempotency()
  @RequirePermission(MANAGE, { scoped: true })
  @UseInterceptors(UploadErrorsInterceptor, FileInterceptor('file'))
  @ApiOperation({ summary: 'Add a receipt file (multipart: "file", "id")' })
  addReceiptFile(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @UploadedFile() file: ReceivedFile | undefined,
    @Body(new ZodValidationPipe(wasteReceiptFileFieldsSchema)) fields: WasteReceiptFileFields,
  ): Promise<WasteManifestView> {
    return this.manifests.addReceiptFile(actor, id, file, fields);
  }

  @Post(':id/receipt-files/:fileId/download-link')
  @HttpCode(200)
  // A link is a credential: it must never be stored to be replayed.
  @SkipIdempotency()
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Short-lived link to download a receipt file' })
  receiptFileLink(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('fileId', uuid) fileId: string,
  ): Promise<FileDownloadLink> {
    return this.manifests.issueReceiptFileLink(actor, id, fileId);
  }

  @Get(':id/pdf')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'The manifest as a PDF, in the language asked (audited)' })
  async pdf(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Query(new ZodValidationPipe(pdfParamsSchema)) params: PdfParams,
  ): Promise<StreamableFile> {
    const { number, content } = await this.manifests.pdf(actor, id, params);
    return pdfFile('wasteManifest', number, params, content);
  }
}
