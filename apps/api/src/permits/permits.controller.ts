import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import type { StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreateIsolationPointRequest,
  createIsolationPointSchema,
  type CreatePermitValues,
  createPermitSchema,
  type Paginated,
  type IsolationPointTransitionRequest,
  isolationPointTransitionSchema,
  type PdfParams,
  pdfParamsSchema,
  PERMISSIONS,
  type PermitHistoryEntry,
  type PermitListQuery,
  permitListQuerySchema,
  type PermitOptions,
  type PermitOptionsQuery,
  permitOptionsQuerySchema,
  type PermitSite,
  type PermitSummary,
  type PermitTransitionRequest,
  permitTransitionSchema,
  type PermitView,
  type SimopsDecisionRequest,
  simopsDecisionSchema,
  type UpdateIsolationPointRequest,
  updateIsolationPointSchema,
  type UpdatePermitRequest,
  updatePermitSchema,
  uuidParamSchema,
} from '@qhse/shared';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { pdfFile } from '../pdf/pdf.js';
import { PermitsService } from './permits.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const READ = PERMISSIONS.PERMIT_READ;
const MANAGE = PERMISSIONS.PERMIT_MANAGE;
const SIMOPS = PERMISSIONS.PERMIT_SIMOPS;

// Every route is scoped: the service checks the permission on the permit's site (404
// outside it). No DELETE: a permit is rejected or closed. The status changes only by
// `POST /permits/:id/transitions`; an approver also reads permits (`permit:read`).
@ApiTags('permits')
@ApiBearerAuth()
@Controller('permits')
export class PermitsController {
  constructor(private readonly permits: PermitsService) {}

  @Get()
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Work permits of the sites where the caller reads them' })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(permitListQuerySchema)) query: PermitListQuery,
  ): Promise<Paginated<PermitSummary>> {
    return this.permits.list(actor, query);
  }

  @Get('sites')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Active sites where the caller requests permits' })
  sites(@CurrentActor() actor: Actor): Promise<PermitSite[]> {
    return this.permits.sites(actor);
  }

  @Get('options')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Types, people and task analyses a permit of a site refers to' })
  options(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(permitOptionsQuerySchema)) query: PermitOptionsQuery,
  ): Promise<PermitOptions> {
    return this.permits.options(actor, query.siteId);
  }

  @Post()
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Request a permit: a draft under a type offered on the site' })
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createPermitSchema)) body: CreatePermitValues,
  ): Promise<PermitView> {
    return this.permits.create(actor, body);
  }

  @Get(':id')
  @RequirePermission(READ, { scoped: true })
  get(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<PermitView> {
    return this.permits.get(actor, id);
  }

  @Get(':id/history')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'History of a permit, read from the audit log' })
  history(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<PermitHistoryEntry[]> {
    return this.permits.history(actor, id);
  }

  @Get(':id/pdf')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'The record of the permit as a PDF, in the language asked (audited)' })
  async pdf(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Query(new ZodValidationPipe(pdfParamsSchema)) params: PdfParams,
  ): Promise<StreamableFile> {
    const { number, content } = await this.permits.pdf(actor, id, params);
    return pdfFile('permit', number, params, content);
  }

  @Patch(':id')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Change a draft permit' })
  update(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updatePermitSchema)) body: UpdatePermitRequest,
  ): Promise<PermitView> {
    return this.permits.update(actor, id, body);
  }

  @Post(':id/transitions')
  @HttpCode(200)
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({
    summary:
      'Submit, approve one step, reject, activate, suspend, resume, extend, complete or close a permit',
  })
  transition(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(permitTransitionSchema)) body: PermitTransitionRequest,
  ): Promise<PermitView> {
    return this.permits.transition(actor, id, body);
  }

  @Post(':id/isolation-points')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'List an isolation point of the permit lockout' })
  addIsolationPoint(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(createIsolationPointSchema)) body: CreateIsolationPointRequest,
  ): Promise<PermitView> {
    return this.permits.addIsolationPoint(actor, id, body);
  }

  @Patch(':id/isolation-points/:pointId')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Change a planned isolation point' })
  updateIsolationPoint(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('pointId', uuid) pointId: string,
    @Body(new ZodValidationPipe(updateIsolationPointSchema)) body: UpdateIsolationPointRequest,
  ): Promise<PermitView> {
    return this.permits.updateIsolationPoint(actor, id, pointId, body);
  }

  @Post(':id/isolation-points/:pointId/transitions')
  @HttpCode(200)
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Apply, verify, remove or cancel an isolation point' })
  transitionIsolationPoint(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('pointId', uuid) pointId: string,
    @Body(new ZodValidationPipe(isolationPointTransitionSchema))
    body: IsolationPointTransitionRequest,
  ): Promise<PermitView> {
    return this.permits.transitionIsolationPoint(actor, id, pointId, body);
  }

  @Post(':id/simops-decisions')
  @HttpCode(200)
  @RequirePermission(SIMOPS, { scoped: true })
  @ApiOperation({ summary: 'Accept or refuse, with a reason, the overlap with another permit' })
  decideSimops(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(simopsDecisionSchema)) body: SimopsDecisionRequest,
  ): Promise<PermitView> {
    return this.permits.decideSimops(actor, id, body);
  }
}
