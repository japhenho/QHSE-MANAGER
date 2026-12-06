import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreateKpiDefinitionRequest,
  createKpiDefinitionSchema,
  type CreateKpiVersionRequest,
  createKpiVersionSchema,
  type KpiArchiveRequest,
  kpiArchiveSchema,
  type KpiDefinitionSummary,
  type KpiDefinitionView,
  type KpiRecordsQuery,
  kpiRecordsQuerySchema,
  type KpiRecordsView,
  type KpiResultsQuery,
  kpiResultsQuerySchema,
  type KpiResultsView,
  PERMISSIONS,
  uuidParamSchema,
} from '@qhse/shared';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { KpiService } from './kpi.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const READ = PERMISSIONS.KPI_READ;
const MANAGE = PERMISSIONS.KPI_MANAGE;

// Definitions are configuration of the whole tenant: read wherever `kpi:read` is held,
// managed only with `kpi:manage` on the whole tenant. Results are measured on the sites
// where the caller holds `kpi:read` (the service filters with `actor.scopeOf`). No DELETE
// route: a definition is archived, a version is never changed.
@ApiTags('kpi')
@ApiBearerAuth()
@Controller('kpi')
export class KpiController {
  constructor(private readonly kpi: KpiService) {}

  @Get('definitions')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'The indicators of the tenant, with their latest version' })
  list(): Promise<KpiDefinitionSummary[]> {
    return this.kpi.list();
  }

  @Get('definitions/:id')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'An indicator and every version of its definition' })
  get(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<KpiDefinitionView> {
    return this.kpi.get(actor, id);
  }

  @Post('definitions')
  @RequirePermission(MANAGE)
  @ApiOperation({ summary: 'Define an indicator: its version 1' })
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createKpiDefinitionSchema)) body: CreateKpiDefinitionRequest,
  ): Promise<KpiDefinitionView> {
    return this.kpi.create(actor, body);
  }

  @Post('definitions/:id/versions')
  @RequirePermission(MANAGE)
  @ApiOperation({ summary: 'Change an indicator: a new version, applying from its month on' })
  addVersion(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(createKpiVersionSchema)) body: CreateKpiVersionRequest,
  ): Promise<KpiDefinitionView> {
    return this.kpi.addVersion(actor, id, body);
  }

  @Post('definitions/:id/archive')
  @HttpCode(200)
  @RequirePermission(MANAGE)
  @ApiOperation({ summary: 'Archive an indicator: it is no longer computed' })
  archive(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(kpiArchiveSchema)) body: KpiArchiveRequest,
  ): Promise<KpiDefinitionView> {
    return this.kpi.setArchived(actor, id, body, true);
  }

  @Post('definitions/:id/restore')
  @HttpCode(200)
  @RequirePermission(MANAGE)
  @ApiOperation({ summary: 'Restore an archived indicator' })
  restore(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(kpiArchiveSchema)) body: KpiArchiveRequest,
  ): Promise<KpiDefinitionView> {
    return this.kpi.setArchived(actor, id, body, false);
  }

  @Get('results')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({
    summary: 'The value of each indicator over a period, on the sites of the caller’s scope',
  })
  results(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(kpiResultsQuerySchema)) query: KpiResultsQuery,
  ): Promise<KpiResultsView> {
    return this.kpi.results(actor, query);
  }

  @Get('records')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({
    summary:
      'The records counted by a measure of an indicator, listed where the caller reads their domain',
  })
  records(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(kpiRecordsQuerySchema)) query: KpiRecordsQuery,
  ): Promise<KpiRecordsView> {
    return this.kpi.records(actor, query);
  }
}
