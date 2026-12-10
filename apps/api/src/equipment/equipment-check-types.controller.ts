import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreateEquipmentCheckTypeRequest,
  createEquipmentCheckTypeSchema,
  type EquipmentCheckTypeList,
  type EquipmentCheckTypeListQuery,
  equipmentCheckTypeListQuerySchema,
  type EquipmentCheckTypeView,
  PERMISSIONS,
  type UpdateEquipmentCheckTypeRequest,
  updateEquipmentCheckTypeSchema,
  uuidParamSchema,
} from '@qhse/shared';
import {
  type Actor,
  AuthenticatedOnly,
  CurrentActor,
  RequirePermission,
} from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { EquipmentCheckTypesService } from './equipment-check-types.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const MANAGE_TYPES = PERMISSIONS.EQUIPMENT_CHECK_TYPE_MANAGE;

// Configured on the whole tenant only. No DELETE route: a type is archived and restored.
@ApiTags('equipment')
@ApiBearerAuth()
@Controller('equipment-check-types')
export class EquipmentCheckTypesController {
  constructor(private readonly checkTypes: EquipmentCheckTypesService) {}

  @Get()
  // Whoever deals with equipment anywhere, and type managers: the service decides.
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'Types of periodic check of the tenant' })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(equipmentCheckTypeListQuerySchema))
    query: EquipmentCheckTypeListQuery,
  ): Promise<EquipmentCheckTypeList> {
    return this.checkTypes.list(actor, query);
  }

  @Post()
  @RequirePermission(MANAGE_TYPES)
  @ApiOperation({ summary: 'Add a type of check (its code and kind never change)' })
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createEquipmentCheckTypeSchema))
    body: CreateEquipmentCheckTypeRequest,
  ): Promise<EquipmentCheckTypeView> {
    return this.checkTypes.create(actor, body);
  }

  @Patch(':id')
  @RequirePermission(MANAGE_TYPES)
  @ApiOperation({ summary: 'Change the labels or the usual interval of a type of check' })
  update(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateEquipmentCheckTypeSchema))
    body: UpdateEquipmentCheckTypeRequest,
  ): Promise<EquipmentCheckTypeView> {
    return this.checkTypes.update(actor, id, body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @RequirePermission(MANAGE_TYPES)
  archive(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<EquipmentCheckTypeView> {
    return this.checkTypes.archive(actor, id);
  }

  @Post(':id/restore')
  @HttpCode(200)
  @RequirePermission(MANAGE_TYPES)
  restore(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<EquipmentCheckTypeView> {
    return this.checkTypes.restore(actor, id);
  }
}
