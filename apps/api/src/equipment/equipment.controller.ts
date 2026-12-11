import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreateEquipmentRequest,
  createEquipmentSchema,
  type EquipmentFormOptions,
  type EquipmentHistoryEntry,
  type EquipmentListQuery,
  equipmentListQuerySchema,
  type EquipmentSummary,
  type EquipmentTransitionRequest,
  equipmentTransitionSchema,
  type EquipmentView,
  type Paginated,
  PERMISSIONS,
  type RegenerateEquipmentLabelRequest,
  regenerateEquipmentLabelSchema,
  type UpdateEquipmentRequest,
  updateEquipmentSchema,
  uuidParamSchema,
} from '@qhse/shared';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { EquipmentService } from './equipment.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const READ = PERMISSIONS.EQUIPMENT_READ;
const MANAGE = PERMISSIONS.EQUIPMENT_MANAGE;

// Every route is scoped: the service filters on the equipment's site (404 outside the
// scope). No DELETE route: equipment is decommissioned, never deleted. The status changes
// only through transitions, whose permission the state machine checks on the site.
@ApiTags('equipment')
@ApiBearerAuth()
@Controller('equipment')
export class EquipmentController {
  constructor(private readonly equipment: EquipmentService) {}

  @Get()
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Equipment of the sites of the caller’s scope' })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(equipmentListQuerySchema)) query: EquipmentListQuery,
  ): Promise<Paginated<EquipmentSummary>> {
    return this.equipment.list(actor, query);
  }

  @Get('options')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Sites and categories the caller may register equipment with' })
  options(@CurrentActor() actor: Actor): Promise<EquipmentFormOptions> {
    return this.equipment.options(actor);
  }

  @Post()
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Register equipment on a site (number given by the server)' })
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createEquipmentSchema)) body: CreateEquipmentRequest,
  ): Promise<EquipmentView> {
    return this.equipment.create(actor, body);
  }

  @Get(':id')
  @RequirePermission(READ, { scoped: true })
  get(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<EquipmentView> {
    return this.equipment.get(actor, id);
  }

  @Get(':id/history')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'History of a piece of equipment, read from the audit log' })
  history(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<EquipmentHistoryEntry[]> {
    return this.equipment.history(actor, id);
  }

  @Patch(':id')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Change a piece of equipment, with the version that was read' })
  update(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateEquipmentSchema)) body: UpdateEquipmentRequest,
  ): Promise<EquipmentView> {
    return this.equipment.update(actor, id, body);
  }

  @Post(':id/transitions')
  @HttpCode(200)
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Take out of service, return to service or decommission' })
  transition(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(equipmentTransitionSchema)) body: EquipmentTransitionRequest,
  ): Promise<EquipmentView> {
    return this.equipment.transition(actor, id, body);
  }

  @Post(':id/label')
  @HttpCode(200)
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Give the equipment a new label; the former one leads nowhere' })
  regenerateLabel(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(regenerateEquipmentLabelSchema))
    body: RegenerateEquipmentLabelRequest,
  ): Promise<EquipmentView> {
    return this.equipment.regenerateLabel(actor, id, body);
  }
}
