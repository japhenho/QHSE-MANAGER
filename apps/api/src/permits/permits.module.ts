import { Module } from '@nestjs/common';
import { ChecklistsModule } from '../checklists/checklists.module.js';
import { QualificationsModule } from '../qualifications/qualifications.module.js';
import { PermitTypesController } from './permit-types.controller.js';
import { PermitTypesService } from './permit-types.service.js';

/**
 * Permits to work (lots P3-05 to P3-08). P3-05: permit types and the conditions of their
 * activation; qualification types and checklist templates are read through the services
 * of their modules, never their tables.
 */
@Module({
  imports: [QualificationsModule, ChecklistsModule],
  controllers: [PermitTypesController],
  providers: [PermitTypesService],
  exports: [PermitTypesService],
})
export class PermitsModule {}
