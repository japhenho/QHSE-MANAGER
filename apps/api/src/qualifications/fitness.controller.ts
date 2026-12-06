import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  PERMISSIONS,
  type PersonFitness,
  type RecordFitnessRequest,
  recordFitnessSchema,
  uuidParamSchema,
} from '@qhse/shared';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { FitnessService } from './fitness.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);

// Scoped on the person's site, under permissions of their own (D-14): a reader of
// qualifications does not reach these routes. The history is appended only.
@ApiTags('qualifications')
@ApiBearerAuth()
@Controller('people/:personId/fitness')
export class FitnessController {
  constructor(private readonly fitness: FitnessService) {}

  @Get()
  @RequirePermission(PERMISSIONS.FITNESS_READ, { scoped: true })
  @ApiOperation({ summary: 'Fitness statuses of a person (no medical detail)' })
  get(
    @CurrentActor() actor: Actor,
    @Param('personId', uuid) personId: string,
  ): Promise<PersonFitness> {
    return this.fitness.get(actor, personId);
  }

  @Post()
  @RequirePermission(PERMISSIONS.FITNESS_MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Append a fitness status to the history' })
  record(
    @CurrentActor() actor: Actor,
    @Param('personId', uuid) personId: string,
    @Body(new ZodValidationPipe(recordFitnessSchema)) body: RecordFitnessRequest,
  ): Promise<PersonFitness> {
    return this.fitness.record(actor, personId, body);
  }
}
