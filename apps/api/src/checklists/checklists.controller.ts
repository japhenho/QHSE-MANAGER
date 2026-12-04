import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type ChecklistHistoryEntry,
  type ChecklistListQuery,
  checklistListQuerySchema,
  type ChecklistPlaces,
  type ChecklistSummary,
  type ChecklistTransitionRequest,
  checklistTransitionSchema,
  type ChecklistVersionTransitionRequest,
  checklistVersionTransitionSchema,
  type ChecklistVersionView,
  type ChecklistView,
  type CreateChecklistDraftRequest,
  createChecklistDraftSchema,
  type CreateChecklistRequest,
  createChecklistSchema,
  type Paginated,
  PERMISSIONS,
  type UpdateChecklistDraftRequest,
  updateChecklistDraftSchema,
  type UpdateChecklistRequest,
  updateChecklistSchema,
  uuidParamSchema,
} from '@qhse/shared';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { ChecklistsService } from './checklists.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const READ = PERMISSIONS.CHECKLIST_READ;
const MANAGE = PERMISSIONS.CHECKLIST_MANAGE;

// Every route is scoped: the service filters with `actor.scopeOf(...)`. A template of the
// tenant is read from anywhere and managed only on the whole tenant; a site's follows the
// scope on the site (404 outside it). No DELETE route; only `transitions` changes a status.
@ApiTags('checklists')
@ApiBearerAuth()
@Controller('checklists')
export class ChecklistsController {
  constructor(private readonly checklists: ChecklistsService) {}

  @Get()
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Checklist templates of the caller’s scope' })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(checklistListQuerySchema)) query: ChecklistListQuery,
  ): Promise<Paginated<ChecklistSummary>> {
    return this.checklists.list(actor, query);
  }

  @Get('places')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Where the caller may create a template' })
  places(@CurrentActor() actor: Actor): Promise<ChecklistPlaces> {
    return this.checklists.places(actor);
  }

  @Post()
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Create a template of the tenant or of a site, with its first draft' })
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createChecklistSchema)) body: CreateChecklistRequest,
  ): Promise<ChecklistView> {
    return this.checklists.create(actor, body);
  }

  @Get(':id')
  @RequirePermission(READ, { scoped: true })
  get(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<ChecklistView> {
    return this.checklists.get(actor, id);
  }

  @Patch(':id')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Rename a template, with the version that was read' })
  update(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateChecklistSchema)) body: UpdateChecklistRequest,
  ): Promise<ChecklistView> {
    return this.checklists.update(actor, id, body);
  }

  @Post(':id/transitions')
  @HttpCode(200)
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Archive (reason) or restore a template' })
  transition(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(checklistTransitionSchema)) body: ChecklistTransitionRequest,
  ): Promise<ChecklistView> {
    return this.checklists.transition(actor, id, body);
  }

  @Get(':id/history')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'What happened to the template and its versions, from the audit log' })
  history(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<ChecklistHistoryEntry[]> {
    return this.checklists.history(actor, id);
  }

  @Post(':id/versions')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Start a new draft, copied from the published version' })
  createDraft(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(createChecklistDraftSchema)) body: CreateChecklistDraftRequest,
  ): Promise<ChecklistVersionView> {
    return this.checklists.createDraft(actor, id, body);
  }

  @Get(':id/versions/:versionId')
  @RequirePermission(READ, { scoped: true })
  getVersion(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('versionId', uuid) versionId: string,
  ): Promise<ChecklistVersionView> {
    return this.checklists.getVersion(actor, id, versionId);
  }

  @Patch(':id/versions/:versionId')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Replace the content of a draft, with the version that was read' })
  updateDraft(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('versionId', uuid) versionId: string,
    @Body(new ZodValidationPipe(updateChecklistDraftSchema)) body: UpdateChecklistDraftRequest,
  ): Promise<ChecklistVersionView> {
    return this.checklists.updateDraft(actor, id, versionId, body);
  }

  @Post(':id/versions/:versionId/transitions')
  @HttpCode(200)
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Publish a draft (retiring the previous version) or retire a version' })
  transitionVersion(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('versionId', uuid) versionId: string,
    @Body(new ZodValidationPipe(checklistVersionTransitionSchema))
    body: ChecklistVersionTransitionRequest,
  ): Promise<ChecklistVersionView> {
    return this.checklists.transitionVersion(actor, id, versionId, body);
  }
}
