import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  type StreamableFile,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type AddTrainingParticipantRequest,
  addTrainingParticipantSchema,
  type CreateTrainingSessionRequest,
  createTrainingSessionSchema,
  type Paginated,
  type PdfParams,
  pdfParamsSchema,
  PERMISSIONS,
  type RecordTrainingParticipantRequest,
  recordTrainingParticipantSchema,
  type RemoveTrainingParticipantRequest,
  removeTrainingParticipantSchema,
  type TrainingSessionListQuery,
  trainingSessionListQuerySchema,
  type TrainingSessionOptions,
  type TrainingSessionSummary,
  type TrainingSessionTransitionRequest,
  trainingSessionTransitionSchema,
  type TrainingSessionView,
  type UpdateTrainingSessionRequest,
  updateTrainingSessionSchema,
  uuidParamSchema,
} from '@qhse/shared';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { pdfFile } from '../pdf/pdf.js';
import { TrainingSessionsService } from './training-sessions.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const READ = PERMISSIONS.TRAINING_READ;
const MANAGE = PERMISSIONS.TRAINING_MANAGE;

// Every route is scoped: the service checks the permission on the session's site (404
// outside it). No DELETE: a session is cancelled, a participant removed (kept, marked).
@ApiTags('trainings')
@ApiBearerAuth()
@Controller('training-sessions')
export class TrainingSessionsController {
  constructor(private readonly sessions: TrainingSessionsService) {}

  @Get()
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Training sessions of the sites where the caller reads them' })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(trainingSessionListQuerySchema)) query: TrainingSessionListQuery,
  ): Promise<Paginated<TrainingSessionSummary>> {
    return this.sessions.list(actor, query);
  }

  @Get('options')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Sites and courses offered to plan a session' })
  options(@CurrentActor() actor: Actor): Promise<TrainingSessionOptions> {
    return this.sessions.options(actor);
  }

  @Post()
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Plan a session of a course on a site (number drawn by the server)' })
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createTrainingSessionSchema)) body: CreateTrainingSessionRequest,
  ): Promise<TrainingSessionView> {
    return this.sessions.create(actor, body);
  }

  @Get(':id')
  @RequirePermission(READ, { scoped: true })
  get(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<TrainingSessionView> {
    return this.sessions.get(actor, id);
  }

  @Patch(':id')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Change the dates or the trainer of a planned session' })
  update(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateTrainingSessionSchema)) body: UpdateTrainingSessionRequest,
  ): Promise<TrainingSessionView> {
    return this.sessions.update(actor, id, body);
  }

  @Post(':id/transitions')
  @HttpCode(200)
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({
    summary: 'Validate (delivers the qualifications) or cancel (with a reason) a session',
  })
  transition(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(trainingSessionTransitionSchema))
    body: TrainingSessionTransitionRequest,
  ): Promise<TrainingSessionView> {
    return this.sessions.transition(actor, id, body);
  }

  @Post(':id/participants')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Register a person of the site to a planned session' })
  addParticipant(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(addTrainingParticipantSchema)) body: AddTrainingParticipantRequest,
  ): Promise<TrainingSessionView> {
    return this.sessions.addParticipant(actor, id, body);
  }

  @Patch(':id/participants/:participantId')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Record the attendance and the result of a participant' })
  recordParticipant(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('participantId', uuid) participantId: string,
    @Body(new ZodValidationPipe(recordTrainingParticipantSchema))
    body: RecordTrainingParticipantRequest,
  ): Promise<TrainingSessionView> {
    return this.sessions.recordParticipant(actor, id, participantId, body);
  }

  @Post(':id/participants/:participantId/remove')
  @HttpCode(200)
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Remove a participant of a planned session (kept, marked)' })
  removeParticipant(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('participantId', uuid) participantId: string,
    @Body(new ZodValidationPipe(removeTrainingParticipantSchema))
    body: RemoveTrainingParticipantRequest,
  ): Promise<TrainingSessionView> {
    return this.sessions.removeParticipant(actor, id, participantId, body);
  }

  @Get(':id/participants/:participantId/attestation')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Attestation of a participant who passed a validated session (PDF)' })
  async attestation(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('participantId', uuid) participantId: string,
    @Query(new ZodValidationPipe(pdfParamsSchema)) params: PdfParams,
  ): Promise<StreamableFile> {
    const { number, content } = await this.sessions.attestation(actor, id, participantId, params);
    return pdfFile('trainingAttestation', number, params, content);
  }
}
