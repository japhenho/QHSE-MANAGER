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
  type AuditConclusionRequest,
  auditConclusionSchema,
  type AuditHistoryEntry,
  type AuditListQuery,
  auditListQuerySchema,
  type AuditPlanningOptions,
  auditPlanningQuerySchema,
  type AuditSite,
  type AuditSummary,
  type AuditTransitionRequest,
  auditTransitionSchema,
  type AuditView,
  type CreateAuditFindingRequest,
  createAuditFindingSchema,
  type CreateAuditRequest,
  createAuditSchema,
  type Paginated,
  type PdfParams,
  pdfParamsSchema,
  PERMISSIONS,
  type UpdateAuditFindingRequest,
  updateAuditFindingSchema,
  type UpdateAuditRequest,
  updateAuditSchema,
  uuidParamSchema,
  type WithdrawAuditFindingRequest,
  withdrawAuditFindingSchema,
} from '@qhse/shared';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { pdfFile } from '../pdf/pdf.js';
import { AuditsService } from './audits.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const READ = PERMISSIONS.AUDIT_READ;
const MANAGE = PERMISSIONS.AUDIT_MANAGE;
const PERFORM = PERMISSIONS.AUDIT_PERFORM;

// Every route is scoped to the site of the audit: the service filters with
// `actor.scopeOf(...)` and answers 404 outside it. No DELETE route; only `transitions`
// changes the status; only the team records findings, only the lead concludes.
@ApiTags('audits')
@ApiBearerAuth()
@Controller('audits')
export class AuditsController {
  constructor(private readonly audits: AuditsService) {}

  @Get()
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Audits of the caller’s scope; with `year`, the annual programme' })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(auditListQuerySchema)) query: AuditListQuery,
  ): Promise<Paginated<AuditSummary>> {
    return this.audits.list(actor, query);
  }

  @Get('planning-sites')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Active sites where the caller may plan audits' })
  planningSites(@CurrentActor() actor: Actor): Promise<AuditSite[]> {
    return this.audits.planningSites(actor);
  }

  @Get('planning-options')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Grids with a published version and auditors of a site' })
  planningOptions(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(auditPlanningQuerySchema)) query: { siteId: string },
  ): Promise<AuditPlanningOptions> {
    return this.audits.planningOptions(actor, query.siteId);
  }

  @Get(':id')
  @RequirePermission(READ, { scoped: true })
  get(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<AuditView> {
    return this.audits.get(actor, id);
  }

  @Get(':id/history')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'What happened to the audit, read from the audit log' })
  history(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<AuditHistoryEntry[]> {
    return this.audits.history(actor, id);
  }

  @Get(':id/pdf')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'The audit report as a PDF, in the language asked (audited)' })
  async pdf(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Query(new ZodValidationPipe(pdfParamsSchema)) params: PdfParams,
  ): Promise<StreamableFile> {
    const { number, content } = await this.audits.pdf(actor, id, params);
    return pdfFile('audit', number, params, content);
  }

  @Post()
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Plan an audit of a site from a published grid, with its team' })
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createAuditSchema)) body: CreateAuditRequest,
  ): Promise<AuditView> {
    return this.audits.create(actor, body);
  }

  @Patch(':id')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Change the plan of a planned audit: title, scope, day, team' })
  update(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateAuditSchema)) body: UpdateAuditRequest,
  ): Promise<AuditView> {
    return this.audits.update(actor, id, body);
  }

  @Post(':id/transitions')
  @HttpCode(200)
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Apply an action of the audit state machine' })
  transition(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(auditTransitionSchema)) body: AuditTransitionRequest,
  ): Promise<AuditView> {
    return this.audits.transition(actor, id, body);
  }

  @Put(':id/conclusion')
  @RequirePermission(PERFORM, { scoped: true })
  @ApiOperation({ summary: 'The lead’s conclusion, while the audit is in progress' })
  conclude(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(auditConclusionSchema)) body: AuditConclusionRequest,
  ): Promise<AuditView> {
    return this.audits.conclude(actor, id, body);
  }

  @Post(':id/findings')
  @RequirePermission(PERFORM, { scoped: true })
  @ApiOperation({ summary: 'Record a classified finding, while the audit is in progress' })
  addFinding(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(createAuditFindingSchema)) body: CreateAuditFindingRequest,
  ): Promise<AuditView> {
    return this.audits.addFinding(actor, id, body);
  }

  @Patch(':id/findings/:findingId')
  @RequirePermission(PERFORM, { scoped: true })
  @ApiOperation({ summary: 'Change a finding, while the audit is in progress' })
  updateFinding(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('findingId', uuid) findingId: string,
    @Body(new ZodValidationPipe(updateAuditFindingSchema)) body: UpdateAuditFindingRequest,
  ): Promise<AuditView> {
    return this.audits.updateFinding(actor, id, findingId, body);
  }

  @Post(':id/findings/:findingId/withdraw')
  @HttpCode(200)
  @RequirePermission(PERFORM, { scoped: true })
  @ApiOperation({ summary: 'Withdraw a finding (it stays, marked), while in progress' })
  withdrawFinding(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('findingId', uuid) findingId: string,
    @Body(new ZodValidationPipe(withdrawAuditFindingSchema)) body: WithdrawAuditFindingRequest,
  ): Promise<AuditView> {
    return this.audits.withdrawFinding(actor, id, findingId, body);
  }
}
