import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type ComplianceFrameworkHistoryEntry,
  type ComplianceFrameworkListQuery,
  complianceFrameworkListQuerySchema,
  type ComplianceFrameworkSummary,
  type ComplianceFrameworkTransitionRequest,
  complianceFrameworkTransitionSchema,
  type ComplianceFrameworkView,
  type ComplianceVersionTransitionRequest,
  complianceVersionTransitionSchema,
  type ComplianceVersionView,
  type CreateComplianceDraftRequest,
  createComplianceDraftSchema,
  type CreateComplianceFrameworkRequest,
  createComplianceFrameworkSchema,
  type Paginated,
  PERMISSIONS,
  type UpdateComplianceDraftRequest,
  updateComplianceDraftSchema,
  type UpdateComplianceFrameworkRequest,
  updateComplianceFrameworkSchema,
  uuidParamSchema,
} from '@qhse/shared';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { ComplianceFrameworksService } from './compliance-frameworks.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const MANAGE = PERMISSIONS.COMPLIANCE_FRAMEWORK_MANAGE;

// Frameworks are data of the whole tenant: every route needs
// `compliance-framework:manage` on the whole tenant. No DELETE route; only `transitions`
// changes a status.
@ApiTags('compliance')
@ApiBearerAuth()
@Controller('compliance-frameworks')
export class ComplianceFrameworksController {
  constructor(private readonly frameworks: ComplianceFrameworksService) {}

  @Get()
  @RequirePermission(MANAGE)
  @ApiOperation({ summary: 'Compliance frameworks of the tenant' })
  list(
    @Query(new ZodValidationPipe(complianceFrameworkListQuerySchema))
    query: ComplianceFrameworkListQuery,
  ): Promise<Paginated<ComplianceFrameworkSummary>> {
    return this.frameworks.list(query);
  }

  @Post()
  @RequirePermission(MANAGE)
  @ApiOperation({ summary: 'Create a framework, with an empty first draft' })
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createComplianceFrameworkSchema))
    body: CreateComplianceFrameworkRequest,
  ): Promise<ComplianceFrameworkView> {
    return this.frameworks.create(actor, body);
  }

  @Get(':id')
  @RequirePermission(MANAGE)
  get(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<ComplianceFrameworkView> {
    return this.frameworks.get(actor, id);
  }

  @Patch(':id')
  @RequirePermission(MANAGE)
  @ApiOperation({ summary: 'Change the title or kind of a framework (never its code)' })
  update(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateComplianceFrameworkSchema))
    body: UpdateComplianceFrameworkRequest,
  ): Promise<ComplianceFrameworkView> {
    return this.frameworks.update(actor, id, body);
  }

  @Post(':id/transitions')
  @HttpCode(200)
  @RequirePermission(MANAGE)
  @ApiOperation({ summary: 'Archive (reason) or restore a framework' })
  transition(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(complianceFrameworkTransitionSchema))
    body: ComplianceFrameworkTransitionRequest,
  ): Promise<ComplianceFrameworkView> {
    return this.frameworks.transition(actor, id, body);
  }

  @Get(':id/history')
  @RequirePermission(MANAGE)
  @ApiOperation({ summary: 'What happened to the framework and its versions' })
  history(@Param('id', uuid) id: string): Promise<ComplianceFrameworkHistoryEntry[]> {
    return this.frameworks.history(id);
  }

  @Post(':id/versions')
  @RequirePermission(MANAGE)
  @ApiOperation({ summary: 'Start a new draft, copied from the published version' })
  createDraft(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(createComplianceDraftSchema)) body: CreateComplianceDraftRequest,
  ): Promise<ComplianceVersionView> {
    return this.frameworks.createDraft(actor, id, body);
  }

  @Get(':id/versions/:versionId')
  @RequirePermission(MANAGE)
  getVersion(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('versionId', uuid) versionId: string,
  ): Promise<ComplianceVersionView> {
    return this.frameworks.getVersion(actor, id, versionId);
  }

  @Patch(':id/versions/:versionId')
  @RequirePermission(MANAGE)
  @ApiOperation({ summary: 'Replace the name and requirements of a draft' })
  updateDraft(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('versionId', uuid) versionId: string,
    @Body(new ZodValidationPipe(updateComplianceDraftSchema)) body: UpdateComplianceDraftRequest,
  ): Promise<ComplianceVersionView> {
    return this.frameworks.updateDraft(actor, id, versionId, body);
  }

  @Post(':id/versions/:versionId/transitions')
  @HttpCode(200)
  @RequirePermission(MANAGE)
  @ApiOperation({ summary: 'Publish a draft, retiring the previous version' })
  transitionVersion(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('versionId', uuid) versionId: string,
    @Body(new ZodValidationPipe(complianceVersionTransitionSchema))
    body: ComplianceVersionTransitionRequest,
  ): Promise<ComplianceVersionView> {
    return this.frameworks.transitionVersion(actor, id, versionId, body);
  }
}
