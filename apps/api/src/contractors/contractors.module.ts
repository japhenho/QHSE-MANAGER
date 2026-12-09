import { Module } from '@nestjs/common';
import { MulterModule } from '@nestjs/platform-express';
import { ENV } from '../config/index.js';
import { FilesModule, uploadOptions } from '../files/files.module.js';
import { NumberingModule } from '../numbering/numbering.module.js';
import { ContractorsController } from './contractors.controller.js';
import { ContractorsService } from './contractors.service.js';

/**
 * Contractors of the tenant (lot P3-12). People, worked hours and permits read them
 * through `ContractorsService`; this module reads none of their tables.
 */
@Module({
  imports: [
    NumberingModule,
    FilesModule,
    MulterModule.registerAsync({ inject: [ENV], useFactory: uploadOptions }),
  ],
  controllers: [ContractorsController],
  providers: [ContractorsService],
  exports: [ContractorsService],
})
export class ContractorsModule {}
