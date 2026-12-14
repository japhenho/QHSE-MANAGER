import { Module } from '@nestjs/common';
import { MulterModule } from '@nestjs/platform-express';
import { ENV } from '../config/index.js';
import { FilesModule, uploadOptions } from '../files/files.module.js';
import { IncidentsModule } from '../incidents/incidents.module.js';
import { AuditsModule } from '../audits/audits.module.js';
import { EquipmentModule } from '../equipment/equipment.module.js';
import { InspectionsModule } from '../inspections/inspections.module.js';
import { NumberingModule } from '../numbering/numbering.module.js';
import { RisksModule } from '../risks/risks.module.js';
import { SpillsModule } from '../spills/spills.module.js';
import { EmissionsModule } from '../emissions/emissions.module.js';
import { CapaEvidenceController } from './capa-evidence.controller.js';
import { CapaEvidenceService } from './capa-evidence.service.js';
import { CapaController } from './capa.controller.js';
import { CapaService } from './capa.service.js';

@Module({
  imports: [
    NumberingModule,
    IncidentsModule,
    RisksModule,
    InspectionsModule,
    AuditsModule,
    EquipmentModule,
    SpillsModule,
    EmissionsModule,
    FilesModule,
    MulterModule.registerAsync({ inject: [ENV], useFactory: uploadOptions }),
  ],
  controllers: [CapaController, CapaEvidenceController],
  providers: [CapaService, CapaEvidenceService],
  exports: [CapaService],
})
export class CapaModule {}
