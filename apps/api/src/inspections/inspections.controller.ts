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
  type CreateInspectionRequest,
  createInspectionSchema,
  type InspectionAnswerView,
  type InspectionHistoryEntry,
  type InspectionListQuery,
  inspectionListQuerySchema,
  type InspectionPlanningOptions,
  inspectionPlanningQuerySchema,
  type InspectionSite,
  type InspectionSummary,
  type InspectionTransitionRequest,
  inspectionTransitionSchema,
  type InspectionView,
  type Paginated,
  PERMISSIONS,
  type SaveInspectionAnswerRequest,
  saveInspectionAnswerSchema,
  type UpdateInspectionRequest,
  updateInspectionSchema,
  uuidParamSchema,
} from '@qhse/shared';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { exportFile } from '../exports/exports.js';
import { InspectionsService } from './inspections.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const READ = PERMISSIONS.INSPECTION_READ;
const MANAGE = PERMISSIONS.INSPECTION_MANAGE;
const PERFORM = PERMISSIONS.INSPECTION_PERFORM;

// Every route is scoped to the site of the inspection: the service filters with
// `actor.scopeOf(...)` and answers 404 outside it. No DELETE route; only `transitions`
// changes the status, and only the inspector answers.
@ApiTags('inspections')
@ApiBearerAuth()
@Controller('inspections')
export class InspectionsController {
  constructor(private readonly inspections: InspectionsService) {}

  @Get()
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Inspections of the caller’s scope, late ones computed by the server' })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(inspectionListQuerySchema)) query: InspectionListQuery,
  ): Promise<Paginated<InspectionSummary>> {
    return this.inspections.list(actor, query);
  }

  @Get('export')
  @RequirePermission(PERMISSIONS.INSPECTION_EXPORT, { scoped: true })
  @ApiOperation({
    summary: 'The inspection list with these filters as a CSV or XLSX file (sites where exporting)',
  })
  async export(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(inspectionListQuerySchema)) query: InspectionListQuery,
    @Query(new ZodValidationPipe(exportParamsSchema)) params: ExportParams,
  ): Promise<StreamableFile> {
    const { table, at } = await this.inspections.exportRows(actor, query, params);
    return exportFile('inspections', params, table, at);
  }

  @Get('planning-sites')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Active sites where the caller may plan inspections' })
  planningSites(@CurrentActor() actor: Actor): Promise<InspectionSite[]> {
    return this.inspections.planningSites(actor);
  }

  @Get('planning-options')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Templates with a published version and inspectors of a site' })
  planningOptions(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(inspectionPlanningQuerySchema)) query: { siteId: string },
  ): Promise<InspectionPlanningOptions> {
    return this.inspections.planningOptions(actor, query.siteId);
  }

  @Get(':id')
  @RequirePermission(READ, { scoped: true })
  get(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<InspectionView> {
    return this.inspections.get(actor, id);
  }

  @Get(':id/history')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'What happened to the inspection, read from the audit log' })
  history(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<InspectionHistoryEntry[]> {
    return this.inspections.history(actor, id);
  }

  @Post()
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Plan an inspection of a site from a published template' })
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createInspectionSchema)) body: CreateInspectionRequest,
  ): Promise<InspectionView> {
    return this.inspections.create(actor, body);
  }

  @Patch(':id')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Change the inspector or the day of a planned inspection' })
  update(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateInspectionSchema)) body: UpdateInspectionRequest,
  ): Promise<InspectionView> {
    return this.inspections.update(actor, id, body);
  }

  @Post(':id/transitions')
  @HttpCode(200)
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Apply an action of the inspection state machine' })
  transition(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(inspectionTransitionSchema)) body: InspectionTransitionRequest,
  ): Promise<InspectionView> {
    return this.inspections.transition(actor, id, body);
  }

  @Put(':id/answers/:pointId')
  @RequirePermission(PERFORM, { scoped: true })
  @ApiOperation({ summary: 'Save the inspector’s answer to one point, with its version' })
  saveAnswer(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('pointId', uuid) pointId: string,
    @Body(new ZodValidationPipe(saveInspectionAnswerSchema)) body: SaveInspectionAnswerRequest,
  ): Promise<InspectionAnswerView> {
    return this.inspections.saveAnswer(actor, id, pointId, body);
  }
}
