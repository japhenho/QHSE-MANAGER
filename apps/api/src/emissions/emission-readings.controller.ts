import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type EmissionReadingFormOptions,
  type EmissionReadingListQuery,
  emissionReadingListQuerySchema,
  type EmissionReadingOptionsQuery,
  emissionReadingOptionsQuerySchema,
  type EmissionReadingSummary,
  type EmissionReadingView,
  type FileDownloadLink,
  type Paginated,
  PERMISSIONS,
  type RecordEmissionReadingFields,
  recordEmissionReadingFieldsSchema,
  uuidParamSchema,
} from '@qhse/shared';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import type { ReceivedFile } from '../files/files.service.js';
import { UploadErrorsInterceptor } from '../files/upload-errors.interceptor.js';
import { SkipIdempotency } from '../idempotency/skip-idempotency.decorator.js';
import { EmissionReadingsService } from './emission-readings.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const READ = PERMISSIONS.EMISSION_READ;
const RECORD = PERMISSIONS.EMISSION_RECORD;

// Every route is scoped: the service filters on the site of the reading's point (404
// outside the scope). No DELETE nor PATCH: a reading is corrected by another one.
@ApiTags('emissions')
@ApiBearerAuth()
@Controller('emission-readings')
export class EmissionReadingsController {
  constructor(private readonly readings: EmissionReadingsService) {}

  @Get()
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Readings of emissions and discharges, corrected ones left out' })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(emissionReadingListQuerySchema)) query: EmissionReadingListQuery,
  ): Promise<Paginated<EmissionReadingSummary>> {
    return this.readings.list(actor, query);
  }

  @Get('options')
  @RequirePermission(RECORD, { scoped: true })
  @ApiOperation({ summary: 'Parameters, limits and instruments for a reading of a point' })
  options(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(emissionReadingOptionsQuerySchema))
    query: EmissionReadingOptionsQuery,
  ): Promise<EmissionReadingFormOptions> {
    return this.readings.options(actor, query.pointId);
  }

  @Post()
  @ApiConsumes('multipart/form-data')
  // The client identifier makes a retried upload safe; the content is not kept twice.
  @SkipIdempotency()
  @RequirePermission(RECORD, { scoped: true })
  @UseInterceptors(UploadErrorsInterceptor, FileInterceptor('file'))
  @ApiOperation({
    summary: 'Record a reading (multipart: its fields and an optional "file", the report)',
  })
  record(
    @CurrentActor() actor: Actor,
    @UploadedFile() file: ReceivedFile | undefined,
    @Body(new ZodValidationPipe(recordEmissionReadingFieldsSchema))
    fields: RecordEmissionReadingFields,
  ): Promise<EmissionReadingView> {
    return this.readings.record(actor, file, fields);
  }

  @Get(':id')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'A reading, its frozen limit and result, its instrument' })
  get(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<EmissionReadingView> {
    return this.readings.get(actor, id);
  }

  @Post(':id/report/download-link')
  @HttpCode(200)
  // A signed link is short-lived: it is never stored for a replay.
  @SkipIdempotency()
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Signed link to the report of a reading (traced)' })
  reportLink(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<FileDownloadLink> {
    return this.readings.issueReportLink(actor, id);
  }
}
