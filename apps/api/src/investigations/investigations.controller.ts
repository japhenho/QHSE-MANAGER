import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  type StreamableFile,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  investigationCandidatesQuerySchema,
  type InvestigationHistoryEntry,
  type InvestigationListQuery,
  investigationListQuerySchema,
  type InvestigationPerson,
  type InvestigationSummary,
  type InvestigationTeamRequest,
  investigationTeamSchema,
  type InvestigationTransitionRequest,
  investigationTransitionSchema,
  type InvestigationView,
  type OpenInvestigationRequest,
  openInvestigationSchema,
  type Paginated,
  PERMISSIONS,
  type UpdateInvestigationRequest,
  updateInvestigationSchema,
  type PdfParams,
  pdfParamsSchema,
  uuidParamSchema,
} from '@qhse/shared';
import {
  type Actor,
  AuthenticatedOnly,
  CurrentActor,
  RequirePermission,
} from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { pdfFile } from '../pdf/pdf.js';
import { InvestigationsService } from './investigations.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const MANAGE = PERMISSIONS.INVESTIGATION_MANAGE;

// Opening and composing the team need `investigation:manage` on the incident's site.
// The other routes are open to any signed-in user because the team of an investigation
// works on it even outside its scope: the service shows an investigation only to whoever
// sees it (scope or team), answers 404 otherwise, and decides each write itself. No
// DELETE route, and only `transitions` changes the status.
@ApiTags('investigations')
@ApiBearerAuth()
@Controller('investigations')
export class InvestigationsController {
  constructor(private readonly investigations: InvestigationsService) {}

  @Get()
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'Investigations of the caller’s scope and of their teams' })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(investigationListQuerySchema)) query: InvestigationListQuery,
  ): Promise<Paginated<InvestigationSummary>> {
    return this.investigations.list(actor, query);
  }

  @Get('team-candidates')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({
    summary: 'Active accounts that may join the team of an incident’s investigation',
  })
  teamCandidates(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(investigationCandidatesQuerySchema)) query: { incidentId: string },
  ): Promise<InvestigationPerson[]> {
    return this.investigations.teamCandidates(actor, query.incidentId);
  }

  @Get(':id')
  @AuthenticatedOnly()
  get(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<InvestigationView> {
    return this.investigations.get(actor, id);
  }

  @Get(':id/pdf')
  @AuthenticatedOnly()
  @ApiOperation({
    summary: 'The record of the investigation as a PDF, in the language asked (audited)',
  })
  async pdf(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Query(new ZodValidationPipe(pdfParamsSchema)) params: PdfParams,
  ): Promise<StreamableFile> {
    const { number, content } = await this.investigations.pdf(actor, id, params);
    return pdfFile('investigation', number, params, content);
  }

  @Get(':id/history')
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'What happened to the investigation, read from the audit log' })
  history(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<InvestigationHistoryEntry[]> {
    return this.investigations.history(actor, id);
  }

  @Post()
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Open the investigation of an incident under investigation' })
  open(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(openInvestigationSchema)) body: OpenInvestigationRequest,
  ): Promise<InvestigationView> {
    return this.investigations.open(actor, body);
  }

  @Put(':id/team')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Set the lead and the members, while in progress' })
  setTeam(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(investigationTeamSchema)) body: InvestigationTeamRequest,
  ): Promise<InvestigationView> {
    return this.investigations.setTeam(actor, id, body);
  }

  @Patch(':id')
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'Change the content (its team only, in progress), with the version' })
  update(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateInvestigationSchema)) body: UpdateInvestigationRequest,
  ): Promise<InvestigationView> {
    return this.investigations.update(actor, id, body);
  }

  @Post(':id/transitions')
  @HttpCode(200)
  @AuthenticatedOnly()
  @ApiOperation({
    summary: 'Apply an action of the investigation state machine (submit, approve, return)',
  })
  transition(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(investigationTransitionSchema))
    body: InvestigationTransitionRequest,
  ): Promise<InvestigationView> {
    return this.investigations.transition(actor, id, body);
  }
}
