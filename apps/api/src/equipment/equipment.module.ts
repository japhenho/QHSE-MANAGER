import { Module } from '@nestjs/common';
import { NumberingModule } from '../numbering/numbering.module.js';
import { EquipmentCategoriesController } from './equipment-categories.controller.js';
import { EquipmentCategoriesService } from './equipment-categories.service.js';
import { EquipmentController } from './equipment.controller.js';
import { EquipmentService } from './equipment.service.js';

/** Register of critical equipment (lot P4-01). */
@Module({
  imports: [NumberingModule],
  controllers: [EquipmentCategoriesController, EquipmentController],
  providers: [EquipmentCategoriesService, EquipmentService],
  exports: [EquipmentService],
})
export class EquipmentModule {}
