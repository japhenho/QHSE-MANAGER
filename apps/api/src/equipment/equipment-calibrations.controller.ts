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
  type EquipmentCalibrationDueItem,
  type EquipmentCalibrationDueQuery,
  equipmentCalibrationDueQuerySchema,
  type EquipmentCalibrationsView,
  type FileDownloadLink,
  type Paginated,
  PERMISSIONS,
  type RecordEquipmentCalibrationFields,
  recordEquipmentCalibrationFieldsSchema,
  uuidParamSchema,
} from '@qhse/shared';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import type { ReceivedFile } from '../files/files.service.js';
import { UploadErrorsInterceptor } from '../files/upload-errors.interceptor.js';
import { SkipIdempotency } from '../idempotency/skip-idempotency.decorator.js';
import { EquipmentCalibrationsService } from './equipment-calibrations.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const READ = PERMISSIONS.EQUIPMENT_READ;
const CALIBRATE = PERMISSIONS.EQUIPMENT_CALIBRATE;

// Every route is scoped: the service filters on the equipment's site (404 outside the
// scope). No DELETE route and no change of a calibration: it is corrected by another.
@ApiTags('equipment')
@ApiBearerAuth()
@Controller('equipment')
export class EquipmentCalibrationsController {
  constructor(private readonly calibrations: EquipmentCalibrationsService) {}

  @Get(':id/calibrations')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Calibrations of a measuring instrument and its state today' })
  view(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<EquipmentCalibrationsView> {
    return this.calibrations.view(actor, id);
  }

  @Post(':id/calibrations')
  @ApiConsumes('multipart/form-data')
  // The client identifier makes a retried upload safe; the content is not kept twice.
  @SkipIdempotency()
  @RequirePermission(CALIBRATE, { scoped: true })
  @UseInterceptors(UploadErrorsInterceptor, FileInterceptor('file'))
  @ApiOperation({
    summary:
      'Record a calibration, once and for all (multipart: the fields and an optional "file")',
  })
  record(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @UploadedFile() file: ReceivedFile | undefined,
    @Body(new ZodValidationPipe(recordEquipmentCalibrationFieldsSchema))
    fields: RecordEquipmentCalibrationFields,
  ): Promise<EquipmentCalibrationsView> {
    return this.calibrations.record(actor, id, file, fields);
  }

  @Post(':id/calibrations/:calibrationId/report/download-link')
  @HttpCode(200)
  // A link is a credential: it must never be stored to be replayed.
  @SkipIdempotency()
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Short-lived link to download the report of a calibration' })
  reportLink(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('calibrationId', uuid) calibrationId: string,
  ): Promise<FileDownloadLink> {
    return this.calibrations.issueReportLink(actor, id, calibrationId);
  }
}

@ApiTags('equipment')
@ApiBearerAuth()
@Controller('equipment-calibrations')
export class EquipmentCalibrationsDueController {
  constructor(private readonly calibrations: EquipmentCalibrationsService) {}

  @Get('due')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({
    summary: 'Measuring instruments to calibrate, on the sites of the caller’s scope',
  })
  due(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(equipmentCalibrationDueQuerySchema))
    query: EquipmentCalibrationDueQuery,
  ): Promise<Paginated<EquipmentCalibrationDueItem>> {
    return this.calibrations.due(actor, query);
  }
}
