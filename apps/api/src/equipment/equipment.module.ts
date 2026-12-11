import { Module } from '@nestjs/common';
import { MulterModule } from '@nestjs/platform-express';
import { EQUIPMENT_CHECK_TEXT_MAX_LENGTH } from '@qhse/shared';
import { ENV, type Env } from '../config/index.js';
import { FilesModule, uploadOptions } from '../files/files.module.js';
import { NumberingModule } from '../numbering/numbering.module.js';
import {
  EquipmentCalibrationsController,
  EquipmentCalibrationsDueController,
} from './equipment-calibrations.controller.js';
import { EquipmentCalibrationsService } from './equipment-calibrations.service.js';
import { EquipmentCategoriesController } from './equipment-categories.controller.js';
import { EquipmentCategoriesService } from './equipment-categories.service.js';
import { EquipmentCheckTypesController } from './equipment-check-types.controller.js';
import { EquipmentCheckTypesService } from './equipment-check-types.service.js';
import {
  EquipmentChecksController,
  EquipmentChecksDueController,
} from './equipment-checks.controller.js';
import { EquipmentChecksService } from './equipment-checks.service.js';
import { EquipmentLabelsController } from './equipment-labels.controller.js';
import { EquipmentLabelsService } from './equipment-labels.service.js';
import { EquipmentController } from './equipment.controller.js';
import { EquipmentService } from './equipment.service.js';

/**
 * A check carries up to eight text fields and a calibration up to fourteen; observations
 * and reason up to 2000 characters.
 */
function checkUploadOptions(env: Env) {
  const options = uploadOptions(env);
  return {
    ...options,
    limits: {
      ...options.limits,
      fields: 14,
      // Up to 4 bytes a character.
      fieldSize: 4 * EQUIPMENT_CHECK_TEXT_MAX_LENGTH,
      parts: 15,
    },
  };
}

/**
 * Register of critical equipment (lot P4-01), its periodic checks (lot P4-02) and the
 * calibrations of its measuring instruments (lot P4-03). The CAPA
 * module reads a check through `EquipmentChecksService.actionSource`, never its tables.
 */
@Module({
  imports: [
    NumberingModule,
    FilesModule,
    MulterModule.registerAsync({ inject: [ENV], useFactory: checkUploadOptions }),
  ],
  controllers: [
    EquipmentCategoriesController,
    EquipmentCheckTypesController,
    EquipmentController,
    EquipmentChecksController,
    EquipmentChecksDueController,
    EquipmentCalibrationsController,
    EquipmentCalibrationsDueController,
    EquipmentLabelsController,
  ],
  providers: [
    EquipmentCategoriesService,
    EquipmentCheckTypesService,
    EquipmentService,
    EquipmentChecksService,
    EquipmentCalibrationsService,
    EquipmentLabelsService,
  ],
  exports: [EquipmentService, EquipmentChecksService, EquipmentCalibrationsService],
})
export class EquipmentModule {}
