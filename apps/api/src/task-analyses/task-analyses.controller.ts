import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreateTaskAnalysisRequest,
  createTaskAnalysisSchema,
  type Paginated,
  PERMISSIONS,
  type TaskAnalysisHistoryEntry,
  type TaskAnalysisListQuery,
  taskAnalysisListQuerySchema,
  type TaskAnalysisOptions,
  type TaskAnalysisSummary,
  type TaskAnalysisTransitionRequest,
  taskAnalysisTransitionSchema,
  type TaskAnalysisView,
  type UpdateTaskAnalysisRequest,
  updateTaskAnalysisSchema,
  uuidParamSchema,
} from '@qhse/shared';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { TaskAnalysesService } from './task-analyses.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const READ = PERMISSIONS.TASK_ANALYSIS_READ;
const MANAGE = PERMISSIONS.TASK_ANALYSIS_MANAGE;

// Every route is scoped: the service checks the permission on the analysis' site (404
// outside it). No DELETE: a validated analysis is retired, with a reason.
@ApiTags('task-analyses')
@ApiBearerAuth()
@Controller('task-analyses')
export class TaskAnalysesController {
  constructor(private readonly analyses: TaskAnalysesService) {}

  @Get()
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Task analyses (JSA) of the sites where the caller reads them' })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(taskAnalysisListQuerySchema)) query: TaskAnalysisListQuery,
  ): Promise<Paginated<TaskAnalysisSummary>> {
    return this.analyses.list(actor, query);
  }

  @Get('options')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Sites and validated analyses offered to start an analysis' })
  options(@CurrentActor() actor: Actor): Promise<TaskAnalysisOptions> {
    return this.analyses.options(actor);
  }

  @Post()
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Start a draft analysis, blank or copied from a validated one' })
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createTaskAnalysisSchema)) body: CreateTaskAnalysisRequest,
  ): Promise<TaskAnalysisView> {
    return this.analyses.create(actor, body);
  }

  @Get(':id')
  @RequirePermission(READ, { scoped: true })
  get(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<TaskAnalysisView> {
    return this.analyses.get(actor, id);
  }

  @Get(':id/history')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'History of an analysis, read from the audit log' })
  history(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<TaskAnalysisHistoryEntry[]> {
    return this.analyses.history(actor, id);
  }

  @Patch(':id')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Change the title, the team or the steps of a draft analysis' })
  update(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateTaskAnalysisSchema)) body: UpdateTaskAnalysisRequest,
  ): Promise<TaskAnalysisView> {
    return this.analyses.update(actor, id, body);
  }

  @Post(':id/transitions')
  @HttpCode(200)
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Submit, return (reason), validate or retire (reason) an analysis' })
  transition(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(taskAnalysisTransitionSchema)) body: TaskAnalysisTransitionRequest,
  ): Promise<TaskAnalysisView> {
    return this.analyses.transition(actor, id, body);
  }
}
