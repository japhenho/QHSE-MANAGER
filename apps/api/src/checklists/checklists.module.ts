import { Module } from '@nestjs/common';
import { NumberingModule } from '../numbering/numbering.module.js';
import { ChecklistsController } from './checklists.controller.js';
import { ChecklistsService } from './checklists.service.js';

/**
 * Checklist templates (lot P2-10); inspections (P2-11) read their published versions
 * through `ChecklistsService`, never the tables.
 */
@Module({
  imports: [NumberingModule],
  controllers: [ChecklistsController],
  providers: [ChecklistsService],
  exports: [ChecklistsService],
})
export class ChecklistsModule {}
