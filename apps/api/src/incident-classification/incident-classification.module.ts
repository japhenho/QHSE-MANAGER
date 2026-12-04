import { Module } from '@nestjs/common';
import { IncidentClassificationController } from './incident-classification.controller.js';
import { IncidentClassificationService } from './incident-classification.service.js';

@Module({
  controllers: [IncidentClassificationController],
  providers: [IncidentClassificationService],
  exports: [IncidentClassificationService],
})
export class IncidentClassificationModule {}
