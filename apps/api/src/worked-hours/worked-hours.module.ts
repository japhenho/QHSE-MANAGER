import { Module } from '@nestjs/common';
import { WorkedHoursController } from './worked-hours.controller.js';
import { WorkedHoursService } from './worked-hours.service.js';

@Module({
  controllers: [WorkedHoursController],
  providers: [WorkedHoursService],
  exports: [WorkedHoursService],
})
export class WorkedHoursModule {}
