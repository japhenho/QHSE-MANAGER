import { Module } from '@nestjs/common';
import { MulterModule } from '@nestjs/platform-express';
import { ENV } from '../config/index.js';
import { FilesModule, uploadOptions } from '../files/files.module.js';
import { IncidentClassificationModule } from '../incident-classification/incident-classification.module.js';
import { NumberingModule } from '../numbering/numbering.module.js';
import { IncidentAttachmentsController } from './incident-attachments.controller.js';
import { IncidentAttachmentsService } from './incident-attachments.service.js';
import { IncidentsController } from './incidents.controller.js';
import { IncidentsService } from './incidents.service.js';

@Module({
  imports: [
    NumberingModule,
    IncidentClassificationModule,
    FilesModule,
    MulterModule.registerAsync({ inject: [ENV], useFactory: uploadOptions }),
  ],
  controllers: [IncidentsController, IncidentAttachmentsController],
  providers: [IncidentsService, IncidentAttachmentsService],
  exports: [IncidentsService],
})
export class IncidentsModule {}
