import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreateEquipmentCategoryRequest,
  createEquipmentCategorySchema,
  PERMISSIONS,
  type EquipmentCategoryList,
  type EquipmentCategoryListQuery,
  equipmentCategoryListQuerySchema,
  type EquipmentCategoryView,
  type UpdateEquipmentCategoryRequest,
  updateEquipmentCategorySchema,
  uuidParamSchema,
} from '@qhse/shared';
import {
  type Actor,
  AuthenticatedOnly,
  CurrentActor,
  RequirePermission,
} from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { EquipmentCategoriesService } from './equipment-categories.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const MANAGE_CATEGORIES = PERMISSIONS.EQUIPMENT_CATEGORY_MANAGE;

// Configured on the whole tenant only. No DELETE route: a category is archived and restored.
@ApiTags('equipment')
@ApiBearerAuth()
@Controller('equipment-categories')
export class EquipmentCategoriesController {
  constructor(private readonly categories: EquipmentCategoriesService) {}

  @Get()
  // Whoever deals with equipment anywhere, and category managers: the service decides.
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'Equipment categories of the tenant' })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(equipmentCategoryListQuerySchema))
    query: EquipmentCategoryListQuery,
  ): Promise<EquipmentCategoryList> {
    return this.categories.list(actor, query);
  }

  @Post()
  @RequirePermission(MANAGE_CATEGORIES)
  @ApiOperation({ summary: 'Add a category (its code and kind never change)' })
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createEquipmentCategorySchema))
    body: CreateEquipmentCategoryRequest,
  ): Promise<EquipmentCategoryView> {
    return this.categories.create(actor, body);
  }

  @Patch(':id')
  @RequirePermission(MANAGE_CATEGORIES)
  @ApiOperation({ summary: 'Change the labels of a category' })
  update(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateEquipmentCategorySchema))
    body: UpdateEquipmentCategoryRequest,
  ): Promise<EquipmentCategoryView> {
    return this.categories.update(actor, id, body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @RequirePermission(MANAGE_CATEGORIES)
  archive(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<EquipmentCategoryView> {
    return this.categories.archive(actor, id);
  }

  @Post(':id/restore')
  @HttpCode(200)
  @RequirePermission(MANAGE_CATEGORIES)
  restore(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<EquipmentCategoryView> {
    return this.categories.restore(actor, id);
  }
}
