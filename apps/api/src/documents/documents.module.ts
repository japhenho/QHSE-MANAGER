import { Module } from '@nestjs/common';
import { MulterModule } from '@nestjs/platform-express';
import { ENV } from '../config/index.js';
import { FilesModule, uploadOptions } from '../files/files.module.js';
import { NumberingModule } from '../numbering/numbering.module.js';
import { DocumentsController } from './documents.controller.js';
import { DocumentsService } from './documents.service.js';

@Module({
  imports: [
    FilesModule,
    NumberingModule,
    MulterModule.registerAsync({ inject: [ENV], useFactory: uploadOptions }),
  ],
  controllers: [DocumentsController],
  providers: [DocumentsService],
})
export class DocumentsModule {}
