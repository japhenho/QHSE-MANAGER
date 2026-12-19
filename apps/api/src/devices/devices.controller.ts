import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type DeviceListQuery,
  deviceListQuerySchema,
  type DeviceView,
  type Paginated,
  PERMISSIONS,
  type RevokeDeviceRequest,
  revokeDeviceSchema,
  uuidParamSchema,
} from '@qhse/shared';
import {
  type Actor,
  AuthenticatedOnly,
  CurrentActor,
  RequirePermission,
} from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { DevicesService } from './devices.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const MANAGE = PERMISSIONS.DEVICE_MANAGE;

// Devices register themselves at login (`/auth/device/login`). No DELETE route: a device
// is revoked, never removed. The `mine` routes are declared before `:id`.
@ApiTags('devices')
@ApiBearerAuth()
@Controller('devices')
export class DevicesController {
  constructor(private readonly devices: DevicesService) {}

  @Get('mine')
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'The devices of the signed-in user' })
  mine(@CurrentActor() actor: Actor): Promise<DeviceView[]> {
    return this.devices.mine(actor);
  }

  @Post('mine/:id/revoke')
  @HttpCode(200)
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'Revoke one of my devices (ends all its sessions)' })
  revokeMine(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(revokeDeviceSchema)) body: RevokeDeviceRequest,
  ): Promise<DeviceView> {
    return this.devices.revokeMine(actor, id, body);
  }

  @Get()
  @RequirePermission(MANAGE)
  @ApiOperation({ summary: 'Devices of the tenant' })
  list(
    @Query(new ZodValidationPipe(deviceListQuerySchema)) query: DeviceListQuery,
  ): Promise<Paginated<DeviceView>> {
    return this.devices.list(query);
  }

  @Get(':id')
  @RequirePermission(MANAGE)
  @ApiOperation({ summary: 'One device of the tenant' })
  get(@Param('id', uuid) id: string): Promise<DeviceView> {
    return this.devices.get(id);
  }

  @Post(':id/revoke')
  @HttpCode(200)
  @RequirePermission(MANAGE)
  @ApiOperation({ summary: 'Revoke a device of the tenant (ends all its sessions)' })
  revoke(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(revokeDeviceSchema)) body: RevokeDeviceRequest,
  ): Promise<DeviceView> {
    return this.devices.revoke(actor, id, body);
  }
}
