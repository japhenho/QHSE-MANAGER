import { Module } from '@nestjs/common';
import { CapaModule } from '../capa/capa.module.js';
import { IncidentClassificationModule } from '../incident-classification/incident-classification.module.js';
import { IncidentsModule } from '../incidents/incidents.module.js';
import { InspectionsModule } from '../inspections/inspections.module.js';
import { WorkedHoursModule } from '../worked-hours/worked-hours.module.js';
import { KpiController } from './kpi.controller.js';
import { KpiService } from './kpi.service.js';

@Module({
  imports: [
    IncidentClassificationModule,
    IncidentsModule,
    CapaModule,
    InspectionsModule,
    WorkedHoursModule,
  ],
  controllers: [KpiController],
  providers: [KpiService],
  exports: [KpiService],
})
export class KpiModule {}
