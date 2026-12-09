import { Module } from '@nestjs/common';
import { ContractorsModule } from '../contractors/contractors.module.js';
import { WorkedHoursController } from './worked-hours.controller.js';
import { WorkedHoursService } from './worked-hours.service.js';

/** Worked hours (lot P2-12), detailed by contractor since P3-12. */
@Module({
  imports: [ContractorsModule],
  controllers: [WorkedHoursController],
  providers: [WorkedHoursService],
  exports: [WorkedHoursService],
})
export class WorkedHoursModule {}
