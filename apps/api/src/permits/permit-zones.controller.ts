import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreatePermitZoneRequest,
  createPermitZoneSchema,
  PERMISSIONS,
  type PermitSite,
  type PermitZoneListQuery,
  permitZoneListQuerySchema,
  type PermitZoneView,
  type UpdatePermitZoneRequest,
  updatePermitZoneSchema,
  uuidParamSchema,
} from '@qhse/shared';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { PermitZonesService } from './permit-zones.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const MANAGE_ZONES = PERMISSIONS.PERMIT_ZONE_MANAGE;

// Every route is scoped: the service filters with the permission on the zone's site (404
// outside it). No DELETE: a zone is archived and restored.
@ApiTags('permits')
@ApiBearerAuth()
@Controller('permit-zones')
export class PermitZonesController {
  constructor(private readonly zones: PermitZonesService) {}

  @Get()
  @RequirePermission(MANAGE_ZONES, { scoped: true })
  @ApiOperation({ summary: 'Work zones of the sites where the caller manages them' })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(permitZoneListQuerySchema)) query: PermitZoneListQuery,
  ): Promise<PermitZoneView[]> {
    return this.zones.list(actor, query);
  }

  @Get('sites')
  @RequirePermission(MANAGE_ZONES, { scoped: true })
  @ApiOperation({ summary: 'Active sites where the caller manages work zones' })
  sites(@CurrentActor() actor: Actor): Promise<PermitSite[]> {
    return this.zones.sites(actor);
  }

  @Post()
  @RequirePermission(MANAGE_ZONES, { scoped: true })
  @ApiOperation({ summary: 'Add a work zone to a site (its code never changes)' })
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createPermitZoneSchema)) body: CreatePermitZoneRequest,
  ): Promise<PermitZoneView> {
    return this.zones.create(actor, body);
  }

  @Patch(':id')
  @RequirePermission(MANAGE_ZONES, { scoped: true })
  @ApiOperation({ summary: 'Rename a work zone' })
  update(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updatePermitZoneSchema)) body: UpdatePermitZoneRequest,
  ): Promise<PermitZoneView> {
    return this.zones.update(actor, id, body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @RequirePermission(MANAGE_ZONES, { scoped: true })
  @ApiOperation({ summary: 'Archive a work zone; permits placed in it keep it' })
  archive(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<PermitZoneView> {
    return this.zones.archive(actor, id);
  }

  @Post(':id/restore')
  @HttpCode(200)
  @RequirePermission(MANAGE_ZONES, { scoped: true })
  @ApiOperation({ summary: 'Restore an archived work zone' })
  restore(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<PermitZoneView> {
    return this.zones.restore(actor, id);
  }
}
