import { Module } from '@nestjs/common';
import { MulterModule } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { ENV, type Env } from '../config/index.js';
import { FILE_SCANNER, NoFileScanner } from './file-scanner.js';
import { FilesController } from './files.controller.js';
import { FilesService } from './files.service.js';
import {
  OBJECT_STORAGE,
  type ObjectStorage,
  S3ObjectStorage,
  UnconfiguredStorage,
} from './object-storage.js';

/**
 * Multipart parsing of uploads, shared by every module that receives a file. Held in
 * memory: the size limit is enforced while receiving, the content is then checked
 * (type, hash) before it reaches the storage.
 */
export function uploadOptions(env: Env) {
  return {
    storage: memoryStorage(),
    // Browsers send the file name in UTF-8 without saying so (multer assumes latin1).
    defParamCharset: 'utf8',
    // fieldSize: the longest text field is a 500-character note (up to 4 bytes each).
    limits: { fileSize: env.FILE_MAX_BYTES, files: 1, fields: 4, fieldSize: 2000, parts: 6 },
  };
}

@Module({
  imports: [MulterModule.registerAsync({ inject: [ENV], useFactory: uploadOptions })],
  controllers: [FilesController],
  providers: [
    FilesService,
    {
      provide: OBJECT_STORAGE,
      inject: [ENV],
      useFactory: (env: Env): ObjectStorage =>
        env.STORAGE_DRIVER === 's3' &&
        env.STORAGE_S3_ENDPOINT &&
        env.STORAGE_S3_BUCKET &&
        env.STORAGE_S3_ACCESS_KEY_ID &&
        env.STORAGE_S3_SECRET_ACCESS_KEY
          ? new S3ObjectStorage({
              endpoint: env.STORAGE_S3_ENDPOINT,
              region: env.STORAGE_S3_REGION,
              bucket: env.STORAGE_S3_BUCKET,
              accessKeyId: env.STORAGE_S3_ACCESS_KEY_ID,
              secretAccessKey: env.STORAGE_S3_SECRET_ACCESS_KEY,
            })
          : new UnconfiguredStorage(),
    },
    { provide: FILE_SCANNER, useValue: new NoFileScanner() },
  ],
  exports: [FilesService],
})
export class FilesModule {}
