import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreatePpeIssueRequest,
  createPpeIssueSchema,
  type Paginated,
  PERMISSIONS,
  type PpeIssueHistoryEntry,
  type PpeIssueListQuery,
  ppeIssueListQuerySchema,
  type PpeIssueOptions,
  type PpeIssueOptionsQuery,
  ppeIssueOptionsQuerySchema,
  type PpeIssueSummary,
  type PpeIssueTransitionRequest,
  ppeIssueTransitionSchema,
  type PpeIssueView,
  uuidParamSchema,
} from '@qhse/shared';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { PpeIssuesService } from './ppe-issues.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const READ = PERMISSIONS.PPE_READ;
const MANAGE = PERMISSIONS.PPE_MANAGE;

// Every route is scoped: the service checks the permission on the issue's site (404
// outside it). No DELETE, no PATCH: an issue ends by a return or a loss.
@ApiTags('ppe')
@ApiBearerAuth()
@Controller('ppe-issues')
export class PpeIssuesController {
  constructor(private readonly issues: PpeIssuesService) {}

  @Get()
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'PPE issues of the sites where the caller reads them' })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(ppeIssueListQuerySchema)) query: PpeIssueListQuery,
  ): Promise<Paginated<PpeIssueSummary>> {
    return this.issues.list(actor, query);
  }

  @Get('options')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Sites, and for one of them its people and the articles, to issue' })
  options(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(ppeIssueOptionsQuerySchema)) query: PpeIssueOptionsQuery,
  ): Promise<PpeIssueOptions> {
    return this.issues.options(actor, query);
  }

  @Post()
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Issue an article to a person of the site' })
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createPpeIssueSchema)) body: CreatePpeIssueRequest,
  ): Promise<PpeIssueView> {
    return this.issues.create(actor, body);
  }

  @Get(':id')
  @RequirePermission(READ, { scoped: true })
  get(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<PpeIssueView> {
    return this.issues.get(actor, id);
  }

  @Get(':id/history')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'History of an issue, read from the audit log' })
  history(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<PpeIssueHistoryEntry[]> {
    return this.issues.history(actor, id);
  }

  @Post(':id/transitions')
  @HttpCode(200)
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Record the return or the loss (with a reason) of an article' })
  transition(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(ppeIssueTransitionSchema)) body: PpeIssueTransitionRequest,
  ): Promise<PpeIssueView> {
    return this.issues.transition(actor, id, body);
  }
}
