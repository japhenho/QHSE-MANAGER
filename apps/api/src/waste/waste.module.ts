import { Module } from '@nestjs/common';
import { MulterModule } from '@nestjs/platform-express';
import { ENV } from '../config/index.js';
import { ContractorsModule } from '../contractors/contractors.module.js';
import { FilesModule, uploadOptions } from '../files/files.module.js';
import { NumberingModule } from '../numbering/numbering.module.js';
import { WasteLotsController } from './waste-lots.controller.js';
import { WasteLotsService } from './waste-lots.service.js';
import { WasteManifestsController } from './waste-manifests.controller.js';
import { WasteManifestsService } from './waste-manifests.service.js';
import { WasteTypesController } from './waste-types.controller.js';
import { WasteTypesService } from './waste-types.service.js';

/**
 * Waste: types of the tenant and register of produced lots (lot P4-05), removals and
 * their tracking manifests (lot P4-06). The collector is read through
 * `ContractorsService`, never its tables.
 */
@Module({
  imports: [
    NumberingModule,
    ContractorsModule,
    FilesModule,
    MulterModule.registerAsync({ inject: [ENV], useFactory: uploadOptions }),
  ],
  controllers: [WasteTypesController, WasteLotsController, WasteManifestsController],
  providers: [WasteTypesService, WasteLotsService, WasteManifestsService],
  exports: [WasteLotsService, WasteTypesService],
})
export class WasteModule {}
