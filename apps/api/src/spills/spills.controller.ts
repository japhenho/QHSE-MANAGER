import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  StreamableFile,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreateSpillRequest,
  createSpillSchema,
  type Paginated,
  type PdfParams,
  pdfParamsSchema,
  PERMISSIONS,
  type SpillFormOptions,
  type SpillHistoryEntry,
  type SpillListQuery,
  spillListQuerySchema,
  type SpillSummary,
  type SpillTransitionRequest,
  spillTransitionSchema,
  type SpillView,
  type UpdateSpillRequest,
  updateSpillSchema,
  uuidParamSchema,
} from '@qhse/shared';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { pdfFile } from '../pdf/pdf.js';
import { SpillsService } from './spills.service.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const READ = PERMISSIONS.SPILL_READ;
const REPORT = PERMISSIONS.SPILL_REPORT;
const MANAGE = PERMISSIONS.SPILL_MANAGE;

// Every route is scoped: the service filters on the spill's site (404 outside the
// scope). No DELETE route: a spill is closed, never deleted. The status changes only
// through transitions, whose permission the state machine checks on the site.
@ApiTags('spills')
@ApiBearerAuth()
@Controller('spills')
export class SpillsController {
  constructor(private readonly spills: SpillsService) {}

  @Get()
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Spills of the sites of the caller’s scope' })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(spillListQuerySchema)) query: SpillListQuery,
  ): Promise<Paginated<SpillSummary>> {
    return this.spills.list(actor, query);
  }

  @Get('options')
  @RequirePermission(REPORT, { scoped: true })
  @ApiOperation({ summary: 'Sites where the caller reports spills' })
  options(@CurrentActor() actor: Actor): Promise<SpillFormOptions> {
    return this.spills.options(actor);
  }

  @Post()
  @RequirePermission(REPORT, { scoped: true })
  @ApiOperation({ summary: 'Report a spill on a site (number given by the server)' })
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodValidationPipe(createSpillSchema)) body: CreateSpillRequest,
  ): Promise<SpillView> {
    return this.spills.create(actor, body);
  }

  @Get(':id')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'A spill, with its blockers and the actions offered' })
  get(@CurrentActor() actor: Actor, @Param('id', uuid) id: string): Promise<SpillView> {
    return this.spills.get(actor, id);
  }

  @Get(':id/history')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'History of a spill, read from the audit log' })
  history(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
  ): Promise<SpillHistoryEntry[]> {
    return this.spills.history(actor, id);
  }

  @Patch(':id')
  @RequirePermission(MANAGE, { scoped: true })
  @ApiOperation({ summary: 'Complete or correct a spill until closed, with the version read' })
  update(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateSpillSchema)) body: UpdateSpillRequest,
  ): Promise<SpillView> {
    return this.spills.update(actor, id, body);
  }

  @Post(':id/transitions')
  @HttpCode(200)
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'Contain, clean up, close, or send back a step with a reason' })
  transition(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(spillTransitionSchema)) body: SpillTransitionRequest,
  ): Promise<SpillView> {
    return this.spills.transition(actor, id, body);
  }

  @Get(':id/pdf')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'The spill as a PDF, in the language asked (audited)' })
  async pdf(
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Query(new ZodValidationPipe(pdfParamsSchema)) params: PdfParams,
  ): Promise<StreamableFile> {
    const { number, content } = await this.spills.pdf(actor, id, params);
    return pdfFile('spill', number, params, content);
  }
}
