import { Module } from '@nestjs/common';
import { MulterModule } from '@nestjs/platform-express';
import { ENV } from '../config/index.js';
import { FilesModule, uploadOptions } from '../files/files.module.js';
import { PeopleModule } from '../people/people.module.js';
import { FitnessController } from './fitness.controller.js';
import { FitnessService } from './fitness.service.js';
import { QualificationTypesController } from './qualification-types.controller.js';
import { QualificationTypesService } from './qualification-types.service.js';
import { QualificationsController } from './qualifications.controller.js';
import { QualificationsService } from './qualifications.service.js';

/** Qualifications and fitness of people (lot P3-02). */
@Module({
  imports: [
    PeopleModule,
    FilesModule,
    MulterModule.registerAsync({ inject: [ENV], useFactory: uploadOptions }),
  ],
  controllers: [QualificationTypesController, QualificationsController, FitnessController],
  providers: [QualificationTypesService, QualificationsService, FitnessService],
  exports: [QualificationTypesService, QualificationsService],
})
export class QualificationsModule {}
