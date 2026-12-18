import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreateConsumptionItemRequest,
  createConsumptionItemSchema,
  type ConsumptionItemList,
  type ConsumptionItemListQuery,
  consumptionItemListQuerySchema,
  type ConsumptionItemView,
  PERMISSIONS,
  type UpdateConsumptionItemRequest,
  updateConsumptionItemSchema,
  uuidParamSchema,
} from '@qhse/shared';
import {
  type Actor,
  AuthenticatedOnly,
  CurrentActor,
  RequirePermission,
} from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { ConsumptionItemsService } from './consumption-items.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const MANAGE = PERMISSIONS.CONSUMPTION_ITEM_MANAGE;

// Configured on the whole tenant only. No DELETE route: an item is archived and restored.
@ApiTags('consumptions')
@ApiBearerAuth()
@Controller('consumption-items')
export class ConsumptionItemsController {
  constructor(private readonly items: ConsumptionItemsService) {}

  @Get()
  // Whoever deals with consumptions anywhere, and item managers: the service decides.
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'Consumption items of the tenant' })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(consumptionItemListQuerySchema))
    query: ConsumptionItemListQuery,
  ): Promise<ConsumptionItemList> {
    return this.items.list(actor, query);
  }

  @Post()
  @RequirePermission(MANAGE)
  @ApiOperation({ summary: 'Add an item (its code and unit never change)' })
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createConsumptionItemSchema))
    body: CreateConsumptionItemRequest,
  ): Promise<ConsumptionItemView> {
    return this.items.create(actor, body);
  }

  @Patch(':id')
  @RequirePermission(MANAGE)
  @ApiOperation({ summary: 'Change the labels of an item' })
  update(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateConsumptionItemSchema))
    body: UpdateConsumptionItemRequest,
  ): Promise<ConsumptionItemView> {
    return this.items.update(actor, id, body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @RequirePermission(MANAGE)
  archive(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<ConsumptionItemView> {
    return this.items.archive(actor, id);
  }

  @Post(':id/restore')
  @HttpCode(200)
  @RequirePermission(MANAGE)
  restore(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<ConsumptionItemView> {
    return this.items.restore(actor, id);
  }
}
