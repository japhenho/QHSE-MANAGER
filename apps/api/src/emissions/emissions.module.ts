import { Module } from '@nestjs/common';
import { MulterModule } from '@nestjs/platform-express';
import { EMISSION_NOTES_MAX_LENGTH } from '@qhse/shared';
import { ENV, type Env } from '../config/index.js';
import { EquipmentModule } from '../equipment/equipment.module.js';
import { FilesModule, uploadOptions } from '../files/files.module.js';
import { NumberingModule } from '../numbering/numbering.module.js';
import { EmissionParametersController } from './emission-parameters.controller.js';
import { EmissionParametersService } from './emission-parameters.service.js';
import { EmissionPointsController } from './emission-points.controller.js';
import { EmissionPointsService } from './emission-points.service.js';
import { EmissionReadingsController } from './emission-readings.controller.js';
import { EmissionReadingsService } from './emission-readings.service.js';

/** A reading carries up to eleven text fields; notes and reason up to 2000 characters. */
function readingUploadOptions(env: Env) {
  const options = uploadOptions(env);
  return {
    ...options,
    limits: {
      ...options.limits,
      fields: 11,
      // Up to 4 bytes a character.
      fieldSize: 4 * EMISSION_NOTES_MAX_LENGTH,
      parts: 12,
    },
  };
}

/**
 * Emissions and discharges (lot P4-08): parameters, measuring points and their limits,
 * readings. The instrument of a reading is read through `EquipmentCalibrationsService`,
 * never the equipment tables; the CAPA module reads a reading through
 * `EmissionReadingsService.actionSource`.
 */
@Module({
  imports: [
    NumberingModule,
    FilesModule,
    EquipmentModule,
    MulterModule.registerAsync({ inject: [ENV], useFactory: readingUploadOptions }),
  ],
  controllers: [EmissionParametersController, EmissionPointsController, EmissionReadingsController],
  providers: [EmissionParametersService, EmissionPointsService, EmissionReadingsService],
  exports: [EmissionReadingsService, EmissionParametersService],
})
export class EmissionsModule {}
