import { Module } from '@nestjs/common';
import { CapaModule } from '../capa/capa.module.js';
import { IncidentsModule } from '../incidents/incidents.module.js';
import { InspectionsModule } from '../inspections/inspections.module.js';
import { KpiModule } from '../kpi/kpi.module.js';
import { DashboardController } from './dashboard.controller.js';
import { DashboardService } from './dashboard.service.js';

@Module({
  imports: [KpiModule, IncidentsModule, CapaModule, InspectionsModule],
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
