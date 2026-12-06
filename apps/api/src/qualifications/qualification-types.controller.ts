import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreateQualificationTypeRequest,
  createQualificationTypeSchema,
  PERMISSIONS,
  type QualificationTypeList,
  type QualificationTypeListQuery,
  qualificationTypeListQuerySchema,
  type QualificationTypeView,
  type UpdateQualificationTypeRequest,
  updateQualificationTypeSchema,
  uuidParamSchema,
} from '@qhse/shared';
import {
  type Actor,
  AuthenticatedOnly,
  CurrentActor,
  RequirePermission,
} from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { QualificationTypesService } from './qualification-types.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const MANAGE_TYPES = PERMISSIONS.QUALIFICATION_TYPE_MANAGE;

// Configured on the whole tenant only. No DELETE route: a type is archived and restored.
@ApiTags('qualifications')
@ApiBearerAuth()
@Controller('qualification-types')
export class QualificationTypesController {
  constructor(private readonly types: QualificationTypesService) {}

  @Get()
  // Readers and grantors of qualifications anywhere, and type managers: the service decides.
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'Qualification types of the tenant' })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(qualificationTypeListQuerySchema))
    query: QualificationTypeListQuery,
  ): Promise<QualificationTypeList> {
    return this.types.list(actor, query);
  }

  @Post()
  @RequirePermission(MANAGE_TYPES)
  @ApiOperation({ summary: 'Add a qualification type (its code never changes)' })
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createQualificationTypeSchema))
    body: CreateQualificationTypeRequest,
  ): Promise<QualificationTypeView> {
    return this.types.create(actor, body);
  }

  @Patch(':id')
  @RequirePermission(MANAGE_TYPES)
  @ApiOperation({ summary: 'Change the labels or default validity of a type' })
  update(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateQualificationTypeSchema))
    body: UpdateQualificationTypeRequest,
  ): Promise<QualificationTypeView> {
    return this.types.update(actor, id, body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @RequirePermission(MANAGE_TYPES)
  archive(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<QualificationTypeView> {
    return this.types.archive(actor, id);
  }

  @Post(':id/restore')
  @HttpCode(200)
  @RequirePermission(MANAGE_TYPES)
  restore(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<QualificationTypeView> {
    return this.types.restore(actor, id);
  }
}
