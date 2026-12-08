import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type PermitTypeHistoryEntry,
  type PermitTypeListQuery,
  permitTypeListQuerySchema,
  type PermitTypePlaces,
  type PermitTypeSummary,
  type PermitTypeTransitionRequest,
  permitTypeTransitionSchema,
  type PermitTypeVersionTransitionRequest,
  permitTypeVersionTransitionSchema,
  type PermitTypeVersionView,
  type PermitTypeView,
  type CreatePermitTypeDraftRequest,
  createPermitTypeDraftSchema,
  type CreatePermitTypeRequest,
  createPermitTypeSchema,
  type Paginated,
  type PermitTypeOptions,
  type PermitTypeOptionsQuery,
  permitTypeOptionsQuerySchema,
  type PermitTypeSiteQuery,
  permitTypeSiteQuerySchema,
  type ResolvedPermitType,
  PERMISSIONS,
  type UpdatePermitTypeDraftRequest,
  updatePermitTypeDraftSchema,
  type UpdatePermitTypeRequest,
  updatePermitTypeSchema,
  uuidParamSchema,
} from '@qhse/shared';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { PermitTypesService } from './permit-types.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const READ = PERMISSIONS.PERMIT_TYPE_READ;
const MANAGE = PERMISSIONS.PERMIT_TYPE_MANAGE;

// Every route is scoped: the service filters with `actor.scopeOf(...)`. A permit type of the
// tenant is read from anywhere and managed only on the whole tenant; a site's follows the
// scope on the site (404 outside it). No DELETE route; only `transitions` changes a status.
@ApiTags('permit-types')
@ApiBearerAuth()
@Controller('permit-types')
export class PermitTypesController {
  constructor(private readonly types: PermitTypesService) {}

  @Get()
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Permit types of the caller’s scope' })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(permitTypeListQuerySchema)) query: PermitTypeListQuery,
  ): Promise<Paginated<PermitTypeSummary>> {
    return this.types.list(actor, query);
  }

  @Get('places')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Where the caller may create a permit type' })
  places(@CurrentActor() actor: Actor): Promise<PermitTypePlaces> {
    return this.types.places(actor);
  }

  @Get('options')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({
    summary: 'Qualification types and checklist templates a draft of a place may require',
  })
  options(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(permitTypeOptionsQuerySchema)) query: PermitTypeOptionsQuery,
  ): Promise<PermitTypeOptions> {
    return this.types.options(actor, query.siteId);
  }

  @Get('resolved')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({
    summary: 'Types offered on a site: the site’s own type of a code replaces the tenant’s',
  })
  resolved(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(permitTypeSiteQuerySchema)) query: PermitTypeSiteQuery,
  ): Promise<ResolvedPermitType[]> {
    return this.types.resolved(actor, query.siteId);
  }

  @Post()
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({
    summary: 'Create a permit type of the tenant or of a site, with its first draft',
  })
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createPermitTypeSchema)) body: CreatePermitTypeRequest,
  ): Promise<PermitTypeView> {
    return this.types.create(actor, body);
  }

  @Get(':id')
  @RequirePermission(READ, { scoped: true })
  get(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<PermitTypeView> {
    return this.types.get(actor, id);
  }

  @Patch(':id')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Rename a permit type, with the version that was read' })
  update(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updatePermitTypeSchema)) body: UpdatePermitTypeRequest,
  ): Promise<PermitTypeView> {
    return this.types.update(actor, id, body);
  }

  @Post(':id/transitions')
  @HttpCode(200)
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Archive (reason) or restore a permit type' })
  transition(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(permitTypeTransitionSchema)) body: PermitTypeTransitionRequest,
  ): Promise<PermitTypeView> {
    return this.types.transition(actor, id, body);
  }

  @Get(':id/history')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({
    summary: 'What happened to the permit type and its versions, from the audit log',
  })
  history(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<PermitTypeHistoryEntry[]> {
    return this.types.history(actor, id);
  }

  @Post(':id/versions')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Start a new draft, copied from the published version' })
  createDraft(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(createPermitTypeDraftSchema)) body: CreatePermitTypeDraftRequest,
  ): Promise<PermitTypeVersionView> {
    return this.types.createDraft(actor, id, body);
  }

  @Get(':id/versions/:versionId')
  @RequirePermission(READ, { scoped: true })
  getVersion(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('versionId', uuid) versionId: string,
  ): Promise<PermitTypeVersionView> {
    return this.types.getVersion(actor, id, versionId);
  }

  @Patch(':id/versions/:versionId')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Replace the content of a draft, with the version that was read' })
  updateDraft(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('versionId', uuid) versionId: string,
    @Body(new ZodValidationPipe(updatePermitTypeDraftSchema)) body: UpdatePermitTypeDraftRequest,
  ): Promise<PermitTypeVersionView> {
    return this.types.updateDraft(actor, id, versionId, body);
  }

  @Post(':id/versions/:versionId/transitions')
  @HttpCode(200)
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Publish a draft (retiring the previous version) or retire a version' })
  transitionVersion(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('versionId', uuid) versionId: string,
    @Body(new ZodValidationPipe(permitTypeVersionTransitionSchema))
    body: PermitTypeVersionTransitionRequest,
  ): Promise<PermitTypeVersionView> {
    return this.types.transitionVersion(actor, id, versionId, body);
  }
}
