import { Module } from '@nestjs/common';
import { NumberingModule } from '../numbering/numbering.module.js';
import { WasteLotsController } from './waste-lots.controller.js';
import { WasteLotsService } from './waste-lots.service.js';
import { WasteTypesController } from './waste-types.controller.js';
import { WasteTypesService } from './waste-types.service.js';

/**
 * Waste (lot P4-05): types of the tenant and register of produced lots. The removal
 * slips (lot P4-06) will read lots through `WasteLotsService`, never its tables.
 */
@Module({
  imports: [NumberingModule],
  controllers: [WasteTypesController, WasteLotsController],
  providers: [WasteTypesService, WasteLotsService],
  exports: [WasteLotsService],
})
export class WasteModule {}
