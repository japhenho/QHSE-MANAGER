import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type ApplyComplianceFrameworkRequest,
  applyComplianceFrameworkSchema,
  type ComplianceAssessmentQuery,
  complianceAssessmentQuerySchema,
  type ComplianceAssessmentView,
  type ComplianceRegister,
  type ComplianceSite,
  createComplianceAssessmentSchema,
  type CreateComplianceAssessmentRequest,
  PERMISSIONS,
  uuidParamSchema,
  type WithdrawComplianceFrameworkRequest,
  withdrawComplianceFrameworkSchema,
} from '@qhse/shared';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { ComplianceRegisterService } from './compliance-register.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const READ = PERMISSIONS.COMPLIANCE_READ;
const ASSESS = PERMISSIONS.COMPLIANCE_ASSESS;

// Every route is scoped on the site: the service filters with `actor.scopeOf(...)`; a site
// outside the caller's scope answers 404. The register is a self-assessment, append-only.
@ApiTags('compliance')
@ApiBearerAuth()
@Controller('compliance/sites')
export class ComplianceRegisterController {
  constructor(private readonly register: ComplianceRegisterService) {}

  @Get()
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Active sites whose compliance register the caller reads' })
  sites(@CurrentActor() actor: Actor): Promise<ComplianceSite[]> {
    return this.register.sites(actor);
  }

  @Get(':siteId')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'The compliance register of a site (internal self-assessment)' })
  get(
    @CurrentActor() actor: Actor,
    @Param('siteId', uuid) siteId: string,
  ): Promise<ComplianceRegister> {
    return this.register.register(actor, siteId);
  }

  @Post(':siteId/frameworks')
  @HttpCode(200)
  @RequirePermission(ASSESS, { scoped: true })
  @ApiOperation({ summary: 'Apply a published framework to the site' })
  apply(
    @CurrentActor() actor: Actor,
    @Param('siteId', uuid) siteId: string,
    @Body(new ZodValidationPipe(applyComplianceFrameworkSchema))
    body: ApplyComplianceFrameworkRequest,
  ): Promise<ComplianceRegister> {
    return this.register.apply(actor, siteId, body);
  }

  @Post(':siteId/frameworks/:frameworkId/withdraw')
  @HttpCode(200)
  @RequirePermission(ASSESS, { scoped: true })
  @ApiOperation({ summary: 'Withdraw a framework from the site, with a reason' })
  withdraw(
    @CurrentActor() actor: Actor,
    @Param('siteId', uuid) siteId: string,
    @Param('frameworkId', uuid) frameworkId: string,
    @Body(new ZodValidationPipe(withdrawComplianceFrameworkSchema))
    body: WithdrawComplianceFrameworkRequest,
  ): Promise<ComplianceRegister> {
    return this.register.withdraw(actor, siteId, frameworkId, body);
  }

  @Post(':siteId/assessments')
  @RequirePermission(ASSESS, { scoped: true })
  @ApiOperation({ summary: 'Record the state of a requirement on the site' })
  assess(
    @CurrentActor() actor: Actor,
    @Param('siteId', uuid) siteId: string,
    @Body(new ZodValidationPipe(createComplianceAssessmentSchema))
    body: CreateComplianceAssessmentRequest,
  ): Promise<ComplianceAssessmentView> {
    return this.register.assess(actor, siteId, body);
  }

  @Get(':siteId/assessments')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'The assessments of a requirement on the site, newest first' })
  assessments(
    @CurrentActor() actor: Actor,
    @Param('siteId', uuid) siteId: string,
    @Query(new ZodValidationPipe(complianceAssessmentQuerySchema))
    query: ComplianceAssessmentQuery,
  ): Promise<ComplianceAssessmentView[]> {
    return this.register.assessments(actor, siteId, query);
  }
}
