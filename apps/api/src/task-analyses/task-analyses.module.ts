import { Module } from '@nestjs/common';
import { NumberingModule } from '../numbering/numbering.module.js';
import { RisksModule } from '../risks/risks.module.js';
import { TaskAnalysesController } from './task-analyses.controller.js';
import { TaskAnalysesService } from './task-analyses.service.js';

/** Task analyses, JSA/JHA: steps, hazards, measures, residual risk (lot P3-04). */
@Module({
  imports: [RisksModule, NumberingModule],
  controllers: [TaskAnalysesController],
  providers: [TaskAnalysesService],
  exports: [TaskAnalysesService],
})
export class TaskAnalysesModule {}
