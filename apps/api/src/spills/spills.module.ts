import { Module } from '@nestjs/common';
import { MulterModule } from '@nestjs/platform-express';
import { ENV } from '../config/index.js';
import { FilesModule, uploadOptions } from '../files/files.module.js';
import { IncidentsModule } from '../incidents/incidents.module.js';
import { NumberingModule } from '../numbering/numbering.module.js';
import { SpillPhotosController } from './spill-photos.controller.js';
import { SpillPhotosService } from './spill-photos.service.js';
import { SpillsController } from './spills.controller.js';
import { SpillsService } from './spills.service.js';

/**
 * Spills (lot P4-07): register, response steps and photos. The incident named is read
 * through `IncidentsService`, never its tables; the CAPA module reads a spill through
 * `SpillsService.actionSource`.
 */
@Module({
  imports: [
    NumberingModule,
    IncidentsModule,
    FilesModule,
    MulterModule.registerAsync({ inject: [ENV], useFactory: uploadOptions }),
  ],
  controllers: [SpillsController, SpillPhotosController],
  providers: [SpillsService, SpillPhotosService],
  exports: [SpillsService],
})
export class SpillsModule {}
