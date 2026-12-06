import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreateTrainingCourseRequest,
  createTrainingCourseSchema,
  PERMISSIONS,
  type TrainingCourseList,
  type TrainingCourseListQuery,
  trainingCourseListQuerySchema,
  type TrainingCourseView,
  type UpdateTrainingCourseRequest,
  updateTrainingCourseSchema,
  uuidParamSchema,
} from '@qhse/shared';
import {
  type Actor,
  AuthenticatedOnly,
  CurrentActor,
  RequirePermission,
} from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { TrainingCoursesService } from './training-courses.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const MANAGE_COURSES = PERMISSIONS.TRAINING_COURSE_MANAGE;

// Configured on the whole tenant only. No DELETE route: a course is archived and restored.
@ApiTags('trainings')
@ApiBearerAuth()
@Controller('training-courses')
export class TrainingCoursesController {
  constructor(private readonly courses: TrainingCoursesService) {}

  @Get()
  // Whoever deals with trainings anywhere, and course managers: the service decides.
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'Training courses of the tenant' })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(trainingCourseListQuerySchema))
    query: TrainingCourseListQuery,
  ): Promise<TrainingCourseList> {
    return this.courses.list(actor, query);
  }

  @Post()
  @RequirePermission(MANAGE_COURSES)
  @ApiOperation({ summary: 'Add a training course (its code never changes)' })
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createTrainingCourseSchema))
    body: CreateTrainingCourseRequest,
  ): Promise<TrainingCourseView> {
    return this.courses.create(actor, body);
  }

  @Patch(':id')
  @RequirePermission(MANAGE_COURSES)
  @ApiOperation({ summary: 'Change the labels, the delivered qualification or its validity' })
  update(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateTrainingCourseSchema))
    body: UpdateTrainingCourseRequest,
  ): Promise<TrainingCourseView> {
    return this.courses.update(actor, id, body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @RequirePermission(MANAGE_COURSES)
  archive(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<TrainingCourseView> {
    return this.courses.archive(actor, id);
  }

  @Post(':id/restore')
  @HttpCode(200)
  @RequirePermission(MANAGE_COURSES)
  restore(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<TrainingCourseView> {
    return this.courses.restore(actor, id);
  }
}
