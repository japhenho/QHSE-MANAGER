import { Body, Controller, Get, HttpCode, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type ContractorHoursEntryRequest,
  contractorHoursEntrySchema,
  type ContractorHoursQuery,
  contractorHoursQuerySchema,
  type ContractorHoursView,
  PERMISSIONS,
  type WorkedHoursEntryRequest,
  workedHoursEntrySchema,
  type WorkedHoursEntryView,
  type WorkedHoursImportRequest,
  type WorkedHoursImportResult,
  workedHoursImportSchema,
  type WorkedHoursQuery,
  workedHoursQuerySchema,
  type WorkedHoursValidationRequest,
  workedHoursValidationSchema,
  type WorkedHoursYearView,
} from '@qhse/shared';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { WorkedHoursService } from './worked-hours.service.js';

// Each permission is limitable to sites: the service keeps every read and write to the
// sites where the caller holds it. No DELETE route: hours are corrected, never removed.
@ApiTags('worked-hours')
@ApiBearerAuth()
@Controller('worked-hours')
export class WorkedHoursController {
  constructor(private readonly hours: WorkedHoursService) {}

  @Get()
  @RequirePermission(PERMISSIONS.WORKED_HOURS_READ, { scoped: true })
  @ApiOperation({
    summary: 'The twelve months of a year for every site read, entries and validations',
  })
  year(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(workedHoursQuerySchema)) query: WorkedHoursQuery,
  ): Promise<WorkedHoursYearView> {
    return this.hours.year(actor, query);
  }

  @Put('entries')
  @RequirePermission(PERMISSIONS.WORKED_HOURS_MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Enter or correct the hours of a site, a month and a category' })
  record(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(workedHoursEntrySchema)) body: WorkedHoursEntryRequest,
  ): Promise<WorkedHoursEntryView> {
    return this.hours.record(actor, body);
  }

  @Post('import')
  @HttpCode(200)
  @RequirePermission(PERMISSIONS.WORKED_HOURS_MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Import a CSV file of hours, all or nothing' })
  import(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(workedHoursImportSchema)) body: WorkedHoursImportRequest,
  ): Promise<WorkedHoursImportResult> {
    return this.hours.import(actor, body);
  }

  @Post('validations')
  @HttpCode(204)
  @RequirePermission(PERMISSIONS.WORKED_HOURS_VALIDATE, { scoped: true })
  @ApiOperation({ summary: 'Validate a month of a site: its hours are then locked' })
  validate(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(workedHoursValidationSchema)) body: WorkedHoursValidationRequest,
  ): Promise<void> {
    return this.hours.validate(actor, body);
  }

  @Get('contractors')
  @RequirePermission(PERMISSIONS.WORKED_HOURS_READ, { scoped: true })
  @ApiOperation({ summary: 'Hours of each contractor on a site during a year (P3-12)' })
  contractorYear(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(contractorHoursQuerySchema)) query: ContractorHoursQuery,
  ): Promise<ContractorHoursView> {
    return this.hours.contractorYear(actor, query);
  }

  @Put('contractor-entries')
  @RequirePermission(PERMISSIONS.WORKED_HOURS_MANAGE, { scoped: true })
  @ApiOperation({
    summary: 'Enter the hours of a contractor: the month total of contractors becomes their sum',
  })
  recordContractor(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(contractorHoursEntrySchema)) body: ContractorHoursEntryRequest,
  ): Promise<ContractorHoursView> {
    return this.hours.recordContractor(actor, body);
  }
}
