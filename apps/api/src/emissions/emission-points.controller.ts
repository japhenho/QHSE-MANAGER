import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreateEmissionLimitRequest,
  createEmissionLimitSchema,
  type CreateEmissionPointRequest,
  createEmissionPointSchema,
  type EmissionPointFormOptions,
  type EmissionPointHistoryEntry,
  type EmissionPointListQuery,
  emissionPointListQuerySchema,
  type EmissionPointSummary,
  type EmissionPointView,
  type Paginated,
  PERMISSIONS,
  type UpdateEmissionPointRequest,
  updateEmissionPointSchema,
  uuidParamSchema,
} from '@qhse/shared';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { EmissionPointsService } from './emission-points.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const READ = PERMISSIONS.EMISSION_READ;
const MANAGE = PERMISSIONS.EMISSION_MANAGE;

// Every route is scoped: the service filters on the point's site (404 outside the scope).
// No DELETE route: a point is archived and restored; a limit is never changed.
@ApiTags('emissions')
@ApiBearerAuth()
@Controller('emission-points')
export class EmissionPointsController {
  constructor(private readonly points: EmissionPointsService) {}

  @Get()
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Measuring points of emissions and discharges' })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(emissionPointListQuerySchema)) query: EmissionPointListQuery,
  ): Promise<Paginated<EmissionPointSummary>> {
    return this.points.list(actor, query);
  }

  @Get('options')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Sites where the caller adds measuring points' })
  options(@CurrentActor() actor: Actor): Promise<EmissionPointFormOptions> {
    return this.points.options(actor);
  }

  @Post()
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Add a measuring point to a site (its site and code never change)' })
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createEmissionPointSchema)) body: CreateEmissionPointRequest,
  ): Promise<EmissionPointView> {
    return this.points.create(actor, body);
  }

  @Get(':id')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'A measuring point, its limits and its latest readings' })
  get(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<EmissionPointView> {
    return this.points.get(actor, id);
  }

  @Get(':id/history')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'History of a point: changes, limits and readings' })
  history(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<EmissionPointHistoryEntry[]> {
    return this.points.history(actor, id);
  }

  @Patch(':id')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Change the name, kind or description of a point' })
  update(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateEmissionPointSchema)) body: UpdateEmissionPointRequest,
  ): Promise<EmissionPointView> {
    return this.points.update(actor, id, body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @RequirePermission(MANAGE, { scoped: true })
  archive(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<EmissionPointView> {
    return this.points.archive(actor, id);
  }

  @Post(':id/restore')
  @HttpCode(200)
  @RequirePermission(MANAGE, { scoped: true })
  restore(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<EmissionPointView> {
    return this.points.restore(actor, id);
  }

  @Post(':id/limits')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({
    summary: 'Set a limit of a parameter from a day, with its origin (recorded once)',
  })
  addLimit(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(createEmissionLimitSchema)) body: CreateEmissionLimitRequest,
  ): Promise<EmissionPointView> {
    return this.points.addLimit(actor, id, body);
  }
}
