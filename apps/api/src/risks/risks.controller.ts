import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  type StreamableFile,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type ExportParams,
  exportParamsSchema,
  type CreateRiskAssessmentRequest,
  createRiskAssessmentSchema,
  type CreateRiskRequest,
  createRiskSchema,
  type Paginated,
  PERMISSIONS,
  type RiskAssessmentTransitionRequest,
  riskAssessmentTransitionSchema,
  type RiskAssessmentView,
  type RiskHistoryEntry,
  type RiskListQuery,
  riskListQuerySchema,
  type RiskSite,
  type RiskSummary,
  type RiskTransitionRequest,
  riskTransitionSchema,
  type RiskView,
  type UpdateRiskAssessmentRequest,
  updateRiskAssessmentSchema,
  type UpdateRiskRequest,
  updateRiskSchema,
  uuidParamSchema,
} from '@qhse/shared';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { exportFile } from '../exports/exports.js';
import { RisksService } from './risks.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const READ = PERMISSIONS.RISK_READ;
const MANAGE = PERMISSIONS.RISK_MANAGE;

// Every route is scoped: the service filters on the risk's site (404 outside the scope).
// No DELETE route; a status changes only through `transitions`. The validation of an
// assessment needs `risk:validate` on the site, checked by the state machine.
@ApiTags('risks')
@ApiBearerAuth()
@Controller('risks')
export class RisksController {
  constructor(private readonly risks: RisksService) {}

  @Get()
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Risks of the caller’s scope, with the levels in force' })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(riskListQuerySchema)) query: RiskListQuery,
  ): Promise<Paginated<RiskSummary>> {
    return this.risks.list(actor, query);
  }

  @Get('export')
  @RequirePermission(PERMISSIONS.RISK_EXPORT, { scoped: true })
  @ApiOperation({
    summary: 'The risk list with these filters as a CSV or XLSX file (sites where exporting)',
  })
  async export(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(riskListQuerySchema)) query: RiskListQuery,
    @Query(new ZodValidationPipe(exportParamsSchema)) params: ExportParams,
  ): Promise<StreamableFile> {
    const { table, at } = await this.risks.exportRows(actor, query, params);
    return exportFile('risks', params, table, at);
  }

  @Get('creation-sites')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Sites where the caller may record risks' })
  creationSites(@CurrentActor() actor: Actor): Promise<RiskSite[]> {
    return this.risks.creationSites(actor);
  }

  @Post()
  @RequirePermission(MANAGE, { scoped: true })
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createRiskSchema)) body: CreateRiskRequest,
  ): Promise<RiskView> {
    return this.risks.create(actor, body);
  }

  @Get(':id')
  @RequirePermission(READ, { scoped: true })
  get(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<RiskView> {
    return this.risks.get(actor, id);
  }

  @Patch(':id')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Change what identifies the risk, with the version that was read' })
  update(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateRiskSchema)) body: UpdateRiskRequest,
  ): Promise<RiskView> {
    return this.risks.update(actor, id, body);
  }

  @Post(':id/transitions')
  @HttpCode(200)
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Archive (with a reason) or restore the risk' })
  transition(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(riskTransitionSchema)) body: RiskTransitionRequest,
  ): Promise<RiskView> {
    return this.risks.transition(actor, id, body);
  }

  @Get(':id/history')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'What happened to the risk and its assessments, from the audit log' })
  history(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<RiskHistoryEntry[]> {
    return this.risks.history(actor, id);
  }

  @Post(':id/assessments')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Start an assessment draft, copied from the assessment in force' })
  createAssessment(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(createRiskAssessmentSchema)) body: CreateRiskAssessmentRequest,
  ): Promise<RiskAssessmentView> {
    return this.risks.createAssessment(actor, id, body);
  }

  @Get(':id/assessments/:assessmentId')
  @RequirePermission(READ, { scoped: true })
  getAssessment(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('assessmentId', uuid) assessmentId: string,
  ): Promise<RiskAssessmentView> {
    return this.risks.getAssessment(actor, id, assessmentId);
  }

  @Patch(':id/assessments/:assessmentId')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Replace the ratings and measures of a draft; levels are computed' })
  updateAssessment(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('assessmentId', uuid) assessmentId: string,
    @Body(new ZodValidationPipe(updateRiskAssessmentSchema)) body: UpdateRiskAssessmentRequest,
  ): Promise<RiskAssessmentView> {
    return this.risks.updateAssessment(actor, id, assessmentId, body);
  }

  @Post(':id/assessments/:assessmentId/transitions')
  @HttpCode(200)
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Validate a draft (risk:validate), superseding the one in force' })
  transitionAssessment(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('assessmentId', uuid) assessmentId: string,
    @Body(new ZodValidationPipe(riskAssessmentTransitionSchema))
    body: RiskAssessmentTransitionRequest,
  ): Promise<RiskAssessmentView> {
    return this.risks.transitionAssessment(actor, id, assessmentId, body);
  }
}
