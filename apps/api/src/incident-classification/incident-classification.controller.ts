import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type ClassificationValueListQuery,
  classificationValueListQuerySchema,
  type ClassificationValueView,
  type CreateClassificationValueRequest,
  createClassificationValueSchema,
  type Paginated,
  PERMISSIONS,
  type ResolvedClassificationQuery,
  resolvedClassificationQuerySchema,
  type ResolvedClassificationValue,
  type UpdateClassificationValueRequest,
  updateClassificationValueSchema,
  uuidParamSchema,
} from '@qhse/shared';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { IncidentClassificationService } from './incident-classification.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const READ = PERMISSIONS.INCIDENT_CLASSIFICATION_READ;
const MANAGE = PERMISSIONS.INCIDENT_CLASSIFICATION_MANAGE;

// Every route is `scoped`: a site's values follow the scope on that site; the tenant's
// values need the manage permission on the whole tenant (see the service). No DELETE
// route: a value is deactivated, never deleted.
@ApiTags('incident-classification')
@ApiBearerAuth()
@Controller('incident-classification')
export class IncidentClassificationController {
  constructor(private readonly classification: IncidentClassificationService) {}

  @Get('values')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'List classification values (active ones by default)' })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(classificationValueListQuerySchema))
    query: ClassificationValueListQuery,
  ): Promise<Paginated<ClassificationValueView>> {
    return this.classification.list(actor, query);
  }

  @Get('values/:id')
  @RequirePermission(READ, { scoped: true })
  get(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<ClassificationValueView> {
    return this.classification.get(actor, id);
  }

  @Post('values')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Create a value for the whole tenant or for one site' })
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createClassificationValueSchema))
    body: CreateClassificationValueRequest,
  ): Promise<ClassificationValueView> {
    return this.classification.create(actor, body);
  }

  @Patch('values/:id')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Change the labels or the rank (kind, code and level never change)' })
  update(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateClassificationValueSchema))
    body: UpdateClassificationValueRequest,
  ): Promise<ClassificationValueView> {
    return this.classification.update(actor, id, body);
  }

  @Post('values/:id/deactivate')
  @HttpCode(200)
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Deactivate a value (idempotent); it is never deleted' })
  deactivate(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<ClassificationValueView> {
    return this.classification.deactivate(actor, id);
  }

  @Post('values/:id/activate')
  @HttpCode(200)
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Reactivate a value (idempotent)' })
  activate(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<ClassificationValueView> {
    return this.classification.activate(actor, id);
  }

  @Get('resolved')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({
    summary: 'Active values that apply on a site: its own values win over the tenant ones',
  })
  resolved(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(resolvedClassificationQuerySchema))
    query: ResolvedClassificationQuery,
  ): Promise<ResolvedClassificationValue[]> {
    return this.classification.resolved(actor, query);
  }
}
