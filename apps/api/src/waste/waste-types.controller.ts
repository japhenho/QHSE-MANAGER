import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreateWasteTypeRequest,
  createWasteTypeSchema,
  PERMISSIONS,
  type UpdateWasteTypeRequest,
  updateWasteTypeSchema,
  uuidParamSchema,
  type WasteTypeList,
  type WasteTypeListQuery,
  wasteTypeListQuerySchema,
  type WasteTypeView,
} from '@qhse/shared';
import {
  type Actor,
  AuthenticatedOnly,
  CurrentActor,
  RequirePermission,
} from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { WasteTypesService } from './waste-types.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const MANAGE_TYPES = PERMISSIONS.WASTE_TYPE_MANAGE;

// Configured on the whole tenant only. No DELETE route: a type is archived and restored.
@ApiTags('waste')
@ApiBearerAuth()
@Controller('waste-types')
export class WasteTypesController {
  constructor(private readonly types: WasteTypesService) {}

  @Get()
  // Whoever deals with waste anywhere, and type managers: the service decides.
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'Waste types of the tenant' })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(wasteTypeListQuerySchema)) query: WasteTypeListQuery,
  ): Promise<WasteTypeList> {
    return this.types.list(actor, query);
  }

  @Post()
  @RequirePermission(MANAGE_TYPES)
  @ApiOperation({ summary: 'Add a waste type (its code, unit and hazard never change)' })
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createWasteTypeSchema)) body: CreateWasteTypeRequest,
  ): Promise<WasteTypeView> {
    return this.types.create(actor, body);
  }

  @Patch(':id')
  @RequirePermission(MANAGE_TYPES)
  @ApiOperation({ summary: 'Change the labels or the accepted routes of a waste type' })
  update(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateWasteTypeSchema)) body: UpdateWasteTypeRequest,
  ): Promise<WasteTypeView> {
    return this.types.update(actor, id, body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @RequirePermission(MANAGE_TYPES)
  archive(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<WasteTypeView> {
    return this.types.archive(actor, id);
  }

  @Post(':id/restore')
  @HttpCode(200)
  @RequirePermission(MANAGE_TYPES)
  restore(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<WasteTypeView> {
    return this.types.restore(actor, id);
  }
}
