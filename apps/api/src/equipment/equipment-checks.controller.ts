import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreateEquipmentCheckPlanRequest,
  createEquipmentCheckPlanSchema,
  type EndEquipmentCheckPlanRequest,
  endEquipmentCheckPlanSchema,
  type EquipmentCheckDueItem,
  type EquipmentCheckDueQuery,
  equipmentCheckDueQuerySchema,
  type EquipmentChecksView,
  type FileDownloadLink,
  type Paginated,
  PERMISSIONS,
  type RecordEquipmentCheckFields,
  recordEquipmentCheckFieldsSchema,
  type UpdateEquipmentCheckPlanRequest,
  updateEquipmentCheckPlanSchema,
  uuidParamSchema,
} from '@qhse/shared';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { SkipIdempotency } from '../idempotency/skip-idempotency.decorator.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import type { ReceivedFile } from '../files/files.service.js';
import { UploadErrorsInterceptor } from '../files/upload-errors.interceptor.js';
import { EquipmentChecksService } from './equipment-checks.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const READ = PERMISSIONS.EQUIPMENT_READ;
const MANAGE = PERMISSIONS.EQUIPMENT_MANAGE;
const CHECK = PERMISSIONS.EQUIPMENT_CHECK;

// Every route is scoped: the service filters on the equipment's site (404 outside the
// scope). No DELETE route and no change of a check: a plan is ended, a check corrected.
@ApiTags('equipment')
@ApiBearerAuth()
@Controller('equipment')
export class EquipmentChecksController {
  constructor(private readonly checks: EquipmentChecksService) {}

  @Get(':id/checks')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Check plans, checks and availability of a piece of equipment' })
  view(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<EquipmentChecksView> {
    return this.checks.view(actor, id);
  }

  @Post(':id/check-plans')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Plan a type of check for a piece of equipment' })
  addPlan(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(createEquipmentCheckPlanSchema))
    body: CreateEquipmentCheckPlanRequest,
  ): Promise<EquipmentChecksView> {
    return this.checks.addPlan(actor, id, body);
  }

  @Patch(':id/check-plans/:planId')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Change the interval, the obligation or the first due day of a plan' })
  updatePlan(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('planId', uuid) planId: string,
    @Body(new ZodValidationPipe(updateEquipmentCheckPlanSchema))
    body: UpdateEquipmentCheckPlanRequest,
  ): Promise<EquipmentChecksView> {
    return this.checks.updatePlan(actor, id, planId, body);
  }

  @Post(':id/check-plans/:planId/end')
  @HttpCode(200)
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'End a plan, with a reason' })
  endPlan(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('planId', uuid) planId: string,
    @Body(new ZodValidationPipe(endEquipmentCheckPlanSchema)) body: EndEquipmentCheckPlanRequest,
  ): Promise<EquipmentChecksView> {
    return this.checks.endPlan(actor, id, planId, body);
  }

  @Post(':id/checks')
  @ApiConsumes('multipart/form-data')
  // The client identifier makes a retried upload safe; the content is not kept twice.
  @SkipIdempotency()
  @RequirePermission(CHECK, { scoped: true })
  @UseInterceptors(UploadErrorsInterceptor, FileInterceptor('file'))
  @ApiOperation({
    summary: 'Record a check, once and for all (multipart: the fields and an optional "file")',
  })
  record(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @UploadedFile() file: ReceivedFile | undefined,
    @Body(new ZodValidationPipe(recordEquipmentCheckFieldsSchema))
    fields: RecordEquipmentCheckFields,
  ): Promise<EquipmentChecksView> {
    return this.checks.record(actor, id, file, fields);
  }

  @Post(':id/checks/:checkId/report/download-link')
  @HttpCode(200)
  // A link is a credential: it must never be stored to be replayed.
  @SkipIdempotency()
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Short-lived link to download the report of a check' })
  reportLink(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Param('checkId', uuid) checkId: string,
  ): Promise<FileDownloadLink> {
    return this.checks.issueReportLink(actor, id, checkId);
  }
}

@ApiTags('equipment')
@ApiBearerAuth()
@Controller('equipment-checks')
export class EquipmentChecksDueController {
  constructor(private readonly checks: EquipmentChecksService) {}

  @Get('due')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Checks overdue, or due soon, on the sites of the caller’s scope' })
  due(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(equipmentCheckDueQuerySchema)) query: EquipmentCheckDueQuery,
  ): Promise<Paginated<EquipmentCheckDueItem>> {
    return this.checks.due(actor, query);
  }
}
