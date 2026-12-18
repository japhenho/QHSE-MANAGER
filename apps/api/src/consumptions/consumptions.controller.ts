import { Body, Controller, Get, HttpCode, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type ConsumptionEntryRequest,
  consumptionEntrySchema,
  type ConsumptionEntryView,
  type ConsumptionImportRequest,
  type ConsumptionImportResult,
  consumptionImportSchema,
  type ConsumptionQuery,
  consumptionQuerySchema,
  type ConsumptionValidationRequest,
  consumptionValidationSchema,
  type ConsumptionYearView,
  PERMISSIONS,
} from '@qhse/shared';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { ConsumptionsService } from './consumptions.service.js';

// Each permission is limitable to sites: the service keeps every read and write to the
// sites where the caller holds it. No DELETE route: a cell is corrected, never removed.
@ApiTags('consumptions')
@ApiBearerAuth()
@Controller('consumptions')
export class ConsumptionsController {
  constructor(private readonly consumptions: ConsumptionsService) {}

  @Get()
  @RequirePermission(PERMISSIONS.CONSUMPTION_READ, { scoped: true })
  @ApiOperation({
    summary: 'The twelve months of a year for every site read, cells and validations',
  })
  year(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(consumptionQuerySchema)) query: ConsumptionQuery,
  ): Promise<ConsumptionYearView> {
    return this.consumptions.year(actor, query);
  }

  @Put('entries')
  @RequirePermission(PERMISSIONS.CONSUMPTION_MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Enter or correct the quantity of a site, a month and an item' })
  record(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(consumptionEntrySchema)) body: ConsumptionEntryRequest,
  ): Promise<ConsumptionEntryView> {
    return this.consumptions.record(actor, body);
  }

  @Post('import')
  @HttpCode(200)
  @RequirePermission(PERMISSIONS.CONSUMPTION_MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Import a CSV file of consumptions, all or nothing' })
  import(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(consumptionImportSchema)) body: ConsumptionImportRequest,
  ): Promise<ConsumptionImportResult> {
    return this.consumptions.import(actor, body);
  }

  @Post('validations')
  @HttpCode(204)
  @RequirePermission(PERMISSIONS.CONSUMPTION_VALIDATE, { scoped: true })
  @ApiOperation({ summary: 'Validate a month of a site: its consumptions are then locked' })
  validate(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(consumptionValidationSchema)) body: ConsumptionValidationRequest,
  ): Promise<void> {
    return this.consumptions.validate(actor, body);
  }
}
