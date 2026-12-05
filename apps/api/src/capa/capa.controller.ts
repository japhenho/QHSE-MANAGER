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
  type StreamableFile,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type ExportParams,
  exportParamsSchema,
  type CapaAssignmentRequest,
  capaAssignmentSchema,
  capaCandidatesQuerySchema,
  type CapaHistoryEntry,
  type CapaListQuery,
  capaListQuerySchema,
  type CapaPerson,
  type CapaSite,
  type CapaSummary,
  type CapaTransitionRequest,
  capaTransitionSchema,
  type CapaView,
  type CreateCapaRequest,
  createCapaSchema,
  type Paginated,
  PERMISSIONS,
  type UpdateCapaRequest,
  updateCapaSchema,
  type PdfParams,
  pdfParamsSchema,
  uuidParamSchema,
} from '@qhse/shared';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { pdfFile } from '../pdf/pdf.js';
import { exportFile } from '../exports/exports.js';
import { CapaService } from './capa.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const READ = PERMISSIONS.CAPA_READ;
const MANAGE = PERMISSIONS.CAPA_MANAGE;

// Every route is scoped to the site of the action: the service filters with
// `actor.scopeOf(...)` and answers 404 outside it. No DELETE route; only `transitions`
// changes the status, and only `assignment` the owner and the due date (with a reason).
@ApiTags('capa')
@ApiBearerAuth()
@Controller('capa')
export class CapaController {
  constructor(private readonly capa: CapaService) {}

  @Get()
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Actions of the caller’s scope, late ones computed by the server' })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(capaListQuerySchema)) query: CapaListQuery,
  ): Promise<Paginated<CapaSummary>> {
    return this.capa.list(actor, query);
  }

  @Get('export')
  @RequirePermission(PERMISSIONS.CAPA_EXPORT, { scoped: true })
  @ApiOperation({
    summary: 'The action list with these filters as a CSV or XLSX file (sites where exporting)',
  })
  async export(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(capaListQuerySchema)) query: CapaListQuery,
    @Query(new ZodValidationPipe(exportParamsSchema)) params: ExportParams,
  ): Promise<StreamableFile> {
    const { table, at } = await this.capa.exportRows(actor, query, params);
    return exportFile('capa', params, table, at);
  }

  @Get('creation-sites')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Active sites where the caller may create actions' })
  creationSites(@CurrentActor() actor: Actor): Promise<CapaSite[]> {
    return this.capa.creationSites(actor);
  }

  @Get('owner-candidates')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Active accounts that may own an action of a site' })
  ownerCandidates(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(capaCandidatesQuerySchema)) query: { siteId: string },
  ): Promise<CapaPerson[]> {
    return this.capa.ownerCandidates(actor, query.siteId);
  }

  @Get(':id')
  @RequirePermission(READ, { scoped: true })
  get(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<CapaView> {
    return this.capa.get(actor, id);
  }

  @Get(':id/pdf')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'The record of the action as a PDF, in the language asked (audited)' })
  async pdf(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Query(new ZodValidationPipe(pdfParamsSchema)) params: PdfParams,
  ): Promise<StreamableFile> {
    const { number, content } = await this.capa.pdf(actor, id, params);
    return pdfFile('capa', number, params, content);
  }

  @Get(':id/history')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'What happened to the action, read from the audit log' })
  history(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<CapaHistoryEntry[]> {
    return this.capa.history(actor, id);
  }

  @Post()
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Create an action, standalone on a site or from an incident' })
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createCapaSchema)) body: CreateCapaRequest,
  ): Promise<CapaView> {
    return this.capa.create(actor, body);
  }

  @Patch(':id')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Change the type, priority, title or description, with the version' })
  update(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateCapaSchema)) body: UpdateCapaRequest,
  ): Promise<CapaView> {
    return this.capa.update(actor, id, body);
  }

  @Put(':id/assignment')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Change the owner or the due date, with the version and a reason' })
  reassign(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(capaAssignmentSchema)) body: CapaAssignmentRequest,
  ): Promise<CapaView> {
    return this.capa.reassign(actor, id, body);
  }

  @Post(':id/transitions')
  @HttpCode(200)
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Apply an action of the CAPA state machine (start)' })
  transition(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(capaTransitionSchema)) body: CapaTransitionRequest,
  ): Promise<CapaView> {
    return this.capa.transition(actor, id, body);
  }
}
