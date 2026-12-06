import { Module } from '@nestjs/common';
import { NumberingModule } from '../numbering/numbering.module.js';
import { PeopleModule } from '../people/people.module.js';
import { QualificationsModule } from '../qualifications/qualifications.module.js';
import { TrainingCoursesController } from './training-courses.controller.js';
import { TrainingCoursesService } from './training-courses.service.js';
import { TrainingSessionsController } from './training-sessions.controller.js';
import { TrainingSessionsService } from './training-sessions.service.js';

/** Trainings: catalogue, sessions, participants, attestations (lot P3-03). */
@Module({
  imports: [PeopleModule, QualificationsModule, NumberingModule],
  controllers: [TrainingCoursesController, TrainingSessionsController],
  providers: [TrainingCoursesService, TrainingSessionsService],
})
export class TrainingsModule {}
