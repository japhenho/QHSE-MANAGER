import { Controller, Get, Param, Query, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type EquipmentLabelSheetQuery,
  equipmentLabelSchema,
  equipmentLabelSheetQuerySchema,
  type EquipmentLabelTarget,
  PERMISSIONS,
} from '@qhse/shared';
import { type Actor, CurrentActor, RequirePermission } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { pdfFile } from '../pdf/pdf.js';
import { EquipmentLabelsService } from './equipment-labels.service.js';

const READ = PERMISSIONS.EQUIPMENT_READ;

// Labels are read by a signed-in caller only (decision D-19 provisional): no public
// route. Both routes are scoped: equipment outside the caller's scope does not exist.
@ApiTags('equipment')
@ApiBearerAuth()
@Controller('equipment-labels')
export class EquipmentLabelsController {
  constructor(private readonly labels: EquipmentLabelsService) {}

  // Declared before `:label`, which it would otherwise match.
  @Get('sheet')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'A4 sheet of labels (QR code, number, name) of equipment (PDF)' })
  async sheet(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(equipmentLabelSheetQuerySchema)) query: EquipmentLabelSheetQuery,
  ): Promise<StreamableFile> {
    const { number, content } = await this.labels.sheet(actor, query);
    return pdfFile('equipmentLabels', number, query, content);
  }

  @Get(':label')
  @RequirePermission(READ, { scoped: true })
  @ApiOperation({ summary: 'The equipment a scanned label leads to' })
  resolve(
    @CurrentActor() actor: Actor,
    @Param('label', new ZodValidationPipe(equipmentLabelSchema)) label: string,
  ): Promise<EquipmentLabelTarget> {
    return this.labels.resolve(actor, label);
  }
}
