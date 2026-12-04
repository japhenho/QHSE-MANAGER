import { Module } from '@nestjs/common';
import { MulterModule } from '@nestjs/platform-express';
import { ChecklistsModule } from '../checklists/checklists.module.js';
import { ENV } from '../config/index.js';
import { FilesModule, uploadOptions } from '../files/files.module.js';
import { NumberingModule } from '../numbering/numbering.module.js';
import { InspectionPhotosController } from './inspection-photos.controller.js';
import { InspectionPhotosService } from './inspection-photos.service.js';
import { InspectionsController } from './inspections.controller.js';
import { InspectionsService } from './inspections.service.js';

/** Inspections (lot P2-11); their findings are a source of corrective actions (CAPA). */
@Module({
  imports: [
    NumberingModule,
    ChecklistsModule,
    FilesModule,
    MulterModule.registerAsync({ inject: [ENV], useFactory: uploadOptions }),
  ],
  controllers: [InspectionsController, InspectionPhotosController],
  providers: [InspectionsService, InspectionPhotosService],
  exports: [InspectionsService],
})
export class InspectionsModule {}
