import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  type StreamableFile,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreateIncidentRequest,
  type ExportParams,
  exportParamsSchema,
  createIncidentSchema,
  type IncidentHistoryEntry,
  type IncidentListQuery,
  type IncidentQualificationRequest,
  incidentQualificationSchema,
  incidentListQuerySchema,
  type IncidentTransitionRequest,
  incidentTransitionSchema,
  type IncidentView,
  type Paginated,
  PERMISSIONS,
  type ReportingSite,
  type ResolvedClassificationValue,
  type UpdateIncidentRequest,
  updateIncidentSchema,
  type PdfParams,
  pdfParamsSchema,
  uuidParamSchema,
} from '@qhse/shared';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { pdfFile } from '../pdf/pdf.js';
import { exportFile } from '../exports/exports.js';
import { IncidentsService } from './incidents.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const READ = PERMISSIONS.INCIDENT_READ;
const REPORT = PERMISSIONS.INCIDENT_REPORT;
const QUALIFY = PERMISSIONS.INCIDENT_QUALIFY;

// Every route is `scoped`: incidents are located on a site (see the service). No DELETE
// route, and no route that writes the status: only `transitions`, through the state
// machine, changes it.
@ApiTags('incidents')
@ApiBearerAuth()
@Controller('incidents')
export class IncidentsController {
  constructor(private readonly incidents: IncidentsService) {}

  @Get()
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'List the caller’s drafts and the submitted incidents in scope' })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(incidentListQuerySchema)) query: IncidentListQuery,
  ): Promise<Paginated<IncidentView>> {
    return this.incidents.list(actor, query);
  }

  @Get('export')
  @RequirePermission(PERMISSIONS.INCIDENT_EXPORT, { scoped: true })
  @ApiOperation({
    summary: 'The incident list with these filters as a CSV or XLSX file (sites where exporting)',
  })
  async export(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(incidentListQuerySchema)) query: IncidentListQuery,
    @Query(new ZodValidationPipe(exportParamsSchema)) params: ExportParams,
  ): Promise<StreamableFile> {
    const { table, at } = await this.incidents.exportRows(actor, query, params);
    return exportFile('incidents', params, table, at);
  }

  @Get('reporting-sites')
  @RequirePermission(REPORT, { scoped: true })
  @ApiOperation({ summary: 'Active sites where the caller may report an incident' })
  reportingSites(@CurrentActor() actor: Actor): Promise<ReportingSite[]> {
    return this.incidents.reportingSites(actor);
  }

  @Get('reporting-sites/:siteId/classification')
  @RequirePermission(REPORT, { scoped: true })
  @ApiOperation({ summary: 'Event types and severities that apply on a site, for reporting' })
  reportingClassification(
    @CurrentActor() actor: Actor,
    @Param('siteId', uuid) siteId: string,
  ): Promise<ResolvedClassificationValue[]> {
    return this.incidents.reportingClassification(actor, siteId);
  }

  @Get(':id')
  @RequirePermission(READ, { scoped: true })
  get(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<IncidentView> {
    return this.incidents.get(actor, id);
  }

  @Get(':id/pdf')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'The record of the incident as a PDF, in the language asked (audited)' })
  async pdf(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Query(new ZodValidationPipe(pdfParamsSchema)) params: PdfParams,
  ): Promise<StreamableFile> {
    const { number, content } = await this.incidents.pdf(actor, id, params);
    return pdfFile('incident', number, params, content);
  }

  @Get(':id/history')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'What happened to the incident, read from the audit log' })
  history(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<IncidentHistoryEntry[]> {
    return this.incidents.history(actor, id);
  }

  @Get(':id/applicable-classification')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Event types and severities that apply on the site of the incident' })
  applicableClassification(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<ResolvedClassificationValue[]> {
    return this.incidents.applicableClassification(actor, id);
  }

  @Put(':id/qualification')
  @RequirePermission(QUALIFY, { scoped: true })
  @ApiOperation({
    summary: 'Set the confirmed event type and the actual and potential severities',
  })
  qualify(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(incidentQualificationSchema)) body: IncidentQualificationRequest,
  ): Promise<IncidentView> {
    return this.incidents.qualify(actor, id, body);
  }

  @Post()
  @RequirePermission(REPORT, { scoped: true })
  @ApiOperation({ summary: 'Start a draft on a site; its number is drawn by the server' })
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createIncidentSchema)) body: CreateIncidentRequest,
  ): Promise<IncidentView> {
    return this.incidents.create(actor, body);
  }

  @Patch(':id')
  @RequirePermission(REPORT, { scoped: true })
  @ApiOperation({ summary: 'Change a draft (its reporter only), with the version read' })
  update(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateIncidentSchema)) body: UpdateIncidentRequest,
  ): Promise<IncidentView> {
    return this.incidents.update(actor, id, body);
  }

  @Post(':id/transitions')
  @HttpCode(200)
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({
    summary: 'Apply an action of the incident state machine (each one needs its own permission)',
  })
  transition(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(incidentTransitionSchema)) body: IncidentTransitionRequest,
  ): Promise<IncidentView> {
    return this.incidents.transition(actor, id, body);
  }
}
