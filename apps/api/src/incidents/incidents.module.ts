import { Module } from '@nestjs/common';
import { IncidentClassificationModule } from '../incident-classification/incident-classification.module.js';
import { NumberingModule } from '../numbering/numbering.module.js';
import { IncidentsController } from './incidents.controller.js';
import { IncidentsService } from './incidents.service.js';

@Module({
  imports: [NumberingModule, IncidentClassificationModule],
  controllers: [IncidentsController],
  providers: [IncidentsService],
})
export class IncidentsModule {}
