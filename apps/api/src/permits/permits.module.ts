import { Module } from '@nestjs/common';
import { ChecklistsModule } from '../checklists/checklists.module.js';
import { ContractorsModule } from '../contractors/contractors.module.js';
import { InspectionsModule } from '../inspections/inspections.module.js';
import { NumberingModule } from '../numbering/numbering.module.js';
import { PeopleModule } from '../people/people.module.js';
import { QualificationsModule } from '../qualifications/qualifications.module.js';
import { TaskAnalysesModule } from '../task-analyses/task-analyses.module.js';
import { PermitTypesController } from './permit-types.controller.js';
import { PermitTypesService } from './permit-types.service.js';
import { PermitZonesController } from './permit-zones.controller.js';
import { PermitZonesService } from './permit-zones.service.js';
import { PermitsController } from './permits.controller.js';
import { PermitsService } from './permits.service.js';

/**
 * Permits to work (lots P3-05 to P3-08). P3-05: permit types and the conditions of their
 * activation; P3-06: the permits themselves; P3-07: their lockout; P3-08: work zones and
 * simultaneous operations. Qualification types and qualifications,
 * checklist templates, people, task analyses, inspections and contractors are read through the
 * services of their modules, never their tables.
 */
@Module({
  imports: [
    QualificationsModule,
    ChecklistsModule,
    PeopleModule,
    TaskAnalysesModule,
    InspectionsModule,
    NumberingModule,
    ContractorsModule,
  ],
  controllers: [PermitTypesController, PermitZonesController, PermitsController],
  providers: [PermitTypesService, PermitZonesService, PermitsService],
  exports: [PermitTypesService, PermitsService],
})
export class PermitsModule {}
