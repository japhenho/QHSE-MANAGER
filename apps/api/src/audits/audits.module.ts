import { Module } from '@nestjs/common';
import { ChecklistsModule } from '../checklists/checklists.module.js';
import { NumberingModule } from '../numbering/numbering.module.js';
import { PeopleModule } from '../people/people.module.js';
import { AuditsController } from './audits.controller.js';
import { AuditsService } from './audits.service.js';

/** Internal audits (lot P3-09); their findings are a source of corrective actions (CAPA). */
@Module({
  imports: [NumberingModule, ChecklistsModule, PeopleModule],
  controllers: [AuditsController],
  providers: [AuditsService],
  exports: [AuditsService],
})
export class AuditsModule {}
