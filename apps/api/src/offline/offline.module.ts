import { Module } from '@nestjs/common';
import { EquipmentModule } from '../equipment/equipment.module.js';
import { IncidentClassificationModule } from '../incident-classification/incident-classification.module.js';
import { InspectionsModule } from '../inspections/inspections.module.js';
import { PermitsModule } from '../permits/permits.module.js';
import { OfflinePacksController } from './offline-packs.controller.js';
import { OfflinePacksService } from './offline-packs.service.js';

@Module({
  imports: [IncidentClassificationModule, EquipmentModule, InspectionsModule, PermitsModule],
  controllers: [OfflinePacksController],
  providers: [OfflinePacksService],
})
export class OfflineModule {}
