import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreateEmissionParameterRequest,
  createEmissionParameterSchema,
  type EmissionParameterList,
  type EmissionParameterListQuery,
  emissionParameterListQuerySchema,
  type EmissionParameterView,
  PERMISSIONS,
  type UpdateEmissionParameterRequest,
  updateEmissionParameterSchema,
  uuidParamSchema,
} from '@qhse/shared';
import {
  type Actor,
  AuthenticatedOnly,
  CurrentActor,
  RequirePermission,
} from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { EmissionParametersService } from './emission-parameters.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const MANAGE = PERMISSIONS.EMISSION_PARAMETER_MANAGE;

// Configured on the whole tenant only. No DELETE route: a parameter is archived and restored.
@ApiTags('emissions')
@ApiBearerAuth()
@Controller('emission-parameters')
export class EmissionParametersController {
  constructor(private readonly parameters: EmissionParametersService) {}

  @Get()
  // Whoever deals with emissions anywhere, and parameter managers: the service decides.
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'Emission parameters of the tenant' })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(emissionParameterListQuerySchema))
    query: EmissionParameterListQuery,
  ): Promise<EmissionParameterList> {
    return this.parameters.list(actor, query);
  }

  @Post()
  @RequirePermission(MANAGE)
  @ApiOperation({ summary: 'Add a parameter (its code and unit never change)' })
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createEmissionParameterSchema))
    body: CreateEmissionParameterRequest,
  ): Promise<EmissionParameterView> {
    return this.parameters.create(actor, body);
  }

  @Patch(':id')
  @RequirePermission(MANAGE)
  @ApiOperation({ summary: 'Change the labels of a parameter' })
  update(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateEmissionParameterSchema))
    body: UpdateEmissionParameterRequest,
  ): Promise<EmissionParameterView> {
    return this.parameters.update(actor, id, body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @RequirePermission(MANAGE)
  archive(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<EmissionParameterView> {
    return this.parameters.archive(actor, id);
  }

  @Post(':id/restore')
  @HttpCode(200)
  @RequirePermission(MANAGE)
  restore(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<EmissionParameterView> {
    return this.parameters.restore(actor, id);
  }
}
