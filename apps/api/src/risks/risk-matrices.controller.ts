import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreateRiskMatrixDraftRequest,
  createRiskMatrixDraftSchema,
  type CreateRiskMatrixRequest,
  createRiskMatrixSchema,
  type Paginated,
  PERMISSIONS,
  type ResolvedRiskMatrix,
  resolvedRiskMatrixQuerySchema,
  type RiskMatrixHistoryEntry,
  type RiskMatrixListQuery,
  riskMatrixListQuerySchema,
  type RiskMatrixPlaces,
  type RiskMatrixSummary,
  type RiskMatrixTransitionRequest,
  riskMatrixTransitionSchema,
  type RiskMatrixVersionView,
  type RiskMatrixView,
  type UpdateRiskMatrixDraftRequest,
  updateRiskMatrixDraftSchema,
  uuidParamSchema,
} from '@qhse/shared';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { RiskMatricesService } from './risk-matrices.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const READ = PERMISSIONS.RISK_MATRIX_READ;
const MANAGE = PERMISSIONS.RISK_MATRIX_MANAGE;

// Every route is scoped: the service filters with `actor.scopeOf(...)`. The tenant's matrix
// is read from anywhere and managed only on the whole tenant; a site's follows the scope on
// the site (404 outside it). No DELETE route; only `transitions` changes a status.
@ApiTags('risk-matrices')
@ApiBearerAuth()
@Controller('risk-matrices')
export class RiskMatricesController {
  constructor(private readonly matrices: RiskMatricesService) {}

  @Get()
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Matrices of the caller’s scope: the tenant’s first, then sites’' })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(riskMatrixListQuerySchema)) query: RiskMatrixListQuery,
  ): Promise<Paginated<RiskMatrixSummary>> {
    return this.matrices.list(actor, query);
  }

  @Get('places')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Where the caller may create a matrix' })
  places(@CurrentActor() actor: Actor): Promise<RiskMatrixPlaces> {
    return this.matrices.places(actor);
  }

  @Get('resolved')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'The published version that applies on a site, and its origin' })
  resolved(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(resolvedRiskMatrixQuerySchema)) query: { siteId: string },
  ): Promise<ResolvedRiskMatrix> {
    return this.matrices.resolved(actor, query.siteId);
  }

  @Get(':id')
  @RequirePermission(READ, { scoped: true })
  get(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<RiskMatrixView> {
    return this.matrices.get(actor, id);
  }

  @Get(':id/history')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'What happened to the matrix and its versions, from the audit log' })
  history(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<RiskMatrixHistoryEntry[]> {
    return this.matrices.history(actor, id);
  }

  @Post()
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Create the matrix of the tenant or of a site, with its first draft' })
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createRiskMatrixSchema)) body: CreateRiskMatrixRequest,
  ): Promise<RiskMatrixView> {
    return this.matrices.create(actor, body);
  }

  @Post(':id/versions')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Start a new draft, copied from the published version' })
  createDraft(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(createRiskMatrixDraftSchema)) body: CreateRiskMatrixDraftRequest,
  ): Promise<RiskMatrixVersionView> {
    return this.matrices.createDraft(actor, id, body);
  }

  @Get(':id/versions/:versionId')
  @RequirePermission(READ, { scoped: true })
  getVersion(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('versionId', uuid) versionId: string,
  ): Promise<RiskMatrixVersionView> {
    return this.matrices.getVersion(actor, id, versionId);
  }

  @Patch(':id/versions/:versionId')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Replace the content of a draft, with the version that was read' })
  updateDraft(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('versionId', uuid) versionId: string,
    @Body(new ZodValidationPipe(updateRiskMatrixDraftSchema)) body: UpdateRiskMatrixDraftRequest,
  ): Promise<RiskMatrixVersionView> {
    return this.matrices.updateDraft(actor, id, versionId, body);
  }

  @Post(':id/versions/:versionId/transitions')
  @HttpCode(200)
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Publish a draft (retiring the previous version) or retire a version' })
  transition(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('versionId', uuid) versionId: string,
    @Body(new ZodValidationPipe(riskMatrixTransitionSchema)) body: RiskMatrixTransitionRequest,
  ): Promise<RiskMatrixVersionView> {
    return this.matrices.transition(actor, id, versionId, body);
  }
}
