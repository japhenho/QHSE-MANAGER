import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreateWasteLotRequest,
  createWasteLotSchema,
  type Paginated,
  PERMISSIONS,
  type UpdateWasteLotRequest,
  updateWasteLotSchema,
  uuidParamSchema,
  type WasteLotFormOptions,
  type WasteLotHistoryEntry,
  type WasteLotListQuery,
  wasteLotListQuerySchema,
  type WasteLotSummary,
  type WasteLotTransitionRequest,
  wasteLotTransitionSchema,
  type WasteLotView,
  type WasteStock,
  type WasteStockQuery,
  wasteStockQuerySchema,
} from '@qhse/shared';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { WasteLotsService } from './waste-lots.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const READ = PERMISSIONS.WASTE_READ;
const MANAGE = PERMISSIONS.WASTE_MANAGE;

// Every route is scoped: the service filters on the lot's site (404 outside the scope).
// No DELETE route: a lot is cancelled, never deleted. The status changes only through
// transitions, whose permission the state machine checks on the site.
@ApiTags('waste')
@ApiBearerAuth()
@Controller('waste-lots')
export class WasteLotsController {
  constructor(private readonly lots: WasteLotsService) {}

  @Get()
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Waste lots of the sites of the caller’s scope' })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(wasteLotListQuerySchema)) query: WasteLotListQuery,
  ): Promise<Paginated<WasteLotSummary>> {
    return this.lots.list(actor, query);
  }

  @Get('options')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Sites and types the caller may record lots with' })
  options(@CurrentActor() actor: Actor): Promise<WasteLotFormOptions> {
    return this.lots.options(actor);
  }

  @Get('stock')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Waste in stock per site and type, summed exactly' })
  stock(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(wasteStockQuerySchema)) query: WasteStockQuery,
  ): Promise<WasteStock> {
    return this.lots.stock(actor, query);
  }

  @Post()
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Record a lot produced on a site (number given by the server)' })
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createWasteLotSchema)) body: CreateWasteLotRequest,
  ): Promise<WasteLotView> {
    return this.lots.create(actor, body);
  }

  @Get(':id')
  @RequirePermission(READ, { scoped: true })
  get(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<WasteLotView> {
    return this.lots.get(actor, id);
  }

  @Get(':id/history')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'History of a lot, read from the audit log' })
  history(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<WasteLotHistoryEntry[]> {
    return this.lots.history(actor, id);
  }

  @Patch(':id')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Correct a lot in stock, with a reason and the version read' })
  update(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateWasteLotSchema)) body: UpdateWasteLotRequest,
  ): Promise<WasteLotView> {
    return this.lots.update(actor, id, body);
  }

  @Post(':id/transitions')
  @HttpCode(200)
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Cancel a lot in stock, with a reason' })
  transition(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(wasteLotTransitionSchema)) body: WasteLotTransitionRequest,
  ): Promise<WasteLotView> {
    return this.lots.transition(actor, id, body);
  }
}
