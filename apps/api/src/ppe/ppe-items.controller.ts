import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreatePpeItemRequest,
  createPpeItemSchema,
  PERMISSIONS,
  type PpeItemList,
  type PpeItemListQuery,
  ppeItemListQuerySchema,
  type PpeItemView,
  type UpdatePpeItemRequest,
  updatePpeItemSchema,
  uuidParamSchema,
} from '@qhse/shared';
import {
  type Actor,
  AuthenticatedOnly,
  CurrentActor,
  RequirePermission,
} from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { PpeItemsService } from './ppe-items.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const MANAGE_ITEMS = PERMISSIONS.PPE_ITEM_MANAGE;

// Configured on the whole tenant only. No DELETE route: an article is archived and restored.
@ApiTags('ppe')
@ApiBearerAuth()
@Controller('ppe-items')
export class PpeItemsController {
  constructor(private readonly items: PpeItemsService) {}

  @Get()
  // Whoever deals with PPE anywhere, and catalogue managers: the service decides.
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'PPE articles of the tenant' })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(ppeItemListQuerySchema))
    query: PpeItemListQuery,
  ): Promise<PpeItemList> {
    return this.items.list(actor, query);
  }

  @Post()
  @RequirePermission(MANAGE_ITEMS)
  @ApiOperation({ summary: 'Add a PPE article (its code never changes)' })
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createPpeItemSchema))
    body: CreatePpeItemRequest,
  ): Promise<PpeItemView> {
    return this.items.create(actor, body);
  }

  @Patch(':id')
  @RequirePermission(MANAGE_ITEMS)
  @ApiOperation({ summary: 'Change the labels or the lifespan of an article' })
  update(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updatePpeItemSchema))
    body: UpdatePpeItemRequest,
  ): Promise<PpeItemView> {
    return this.items.update(actor, id, body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @RequirePermission(MANAGE_ITEMS)
  archive(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<PpeItemView> {
    return this.items.archive(actor, id);
  }

  @Post(':id/restore')
  @HttpCode(200)
  @RequirePermission(MANAGE_ITEMS)
  restore(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<PpeItemView> {
    return this.items.restore(actor, id);
  }
}
