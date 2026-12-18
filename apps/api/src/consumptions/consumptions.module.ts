import { Module } from '@nestjs/common';
import { ConsumptionItemsController } from './consumption-items.controller.js';
import { ConsumptionItemsService } from './consumption-items.service.js';
import { ConsumptionsController } from './consumptions.controller.js';
import { ConsumptionsService } from './consumptions.service.js';

/**
 * Consumptions (lot P4-09): items of the tenant and monthly cells per site, entered,
 * imported and validated like the worked hours (P2-12).
 */
@Module({
  controllers: [ConsumptionItemsController, ConsumptionsController],
  providers: [ConsumptionItemsService, ConsumptionsService],
  exports: [ConsumptionItemsService, ConsumptionsService],
})
export class ConsumptionsModule {}
