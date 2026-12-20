import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { LoggerModule } from 'nestjs-pino';
import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { ApiExceptionFilter } from './common/filters/api-exception.filter.js';
import { buildLoggerOptions } from './common/logging/logger.options.js';
import { ENV, EnvModule, LOG_STREAM } from './config/index.js';
import { HealthModule } from './health/health.module.js';
import { IdempotencyModule } from './idempotency/idempotency.module.js';
import { MailModule } from './mail/mail.module.js';
import { RbacModule } from './rbac/rbac.module.js';
import { FilesModule } from './files/files.module.js';
import { DocumentsModule } from './documents/documents.module.js';
import { IncidentClassificationModule } from './incident-classification/incident-classification.module.js';
import { IncidentsModule } from './incidents/incidents.module.js';
import { CapaModule } from './capa/capa.module.js';
import { RisksModule } from './risks/risks.module.js';
import { ChecklistsModule } from './checklists/checklists.module.js';
import { WorkedHoursModule } from './worked-hours/worked-hours.module.js';
import { InspectionsModule } from './inspections/inspections.module.js';
import { DashboardModule } from './dashboard/dashboard.module.js';
import { OfflineModule } from './offline/offline.module.js';
import { KpiModule } from './kpi/kpi.module.js';
import { PeopleModule } from './people/people.module.js';
import { QualificationsModule } from './qualifications/qualifications.module.js';
import { TaskAnalysesModule } from './task-analyses/task-analyses.module.js';
import { PermitsModule } from './permits/permits.module.js';
import { PpeModule } from './ppe/ppe.module.js';
import { TrainingsModule } from './trainings/trainings.module.js';
import { InvestigationsModule } from './investigations/investigations.module.js';
import { AuditsModule } from './audits/audits.module.js';
import { ComplianceModule } from './compliance/compliance.module.js';
import { ContractorsModule } from './contractors/contractors.module.js';
import { EquipmentModule } from './equipment/equipment.module.js';
import { UsersModule } from './users/users.module.js';
import { OrganizationModule } from './organization/organization.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { TenancyModule } from './tenancy/tenancy.module.js';
import { WasteModule } from './waste/waste.module.js';
import { SpillsModule } from './spills/spills.module.js';
import { ConsumptionsModule } from './consumptions/consumptions.module.js';
import { DevicesModule } from './devices/devices.module.js';
import { EmissionsModule } from './emissions/emissions.module.js';

@Module({
  imports: [
    EnvModule,
    LoggerModule.forRootAsync({ inject: [ENV, LOG_STREAM], useFactory: buildLoggerOptions }),
    PrismaModule,
    TenancyModule,
    AuditModule,
    AuthModule,
    IdempotencyModule,
    RbacModule,
    OrganizationModule,
    MailModule,
    UsersModule,
    FilesModule,
    DocumentsModule,
    IncidentClassificationModule,
    IncidentsModule,
    InvestigationsModule,
    CapaModule,
    RisksModule,
    ChecklistsModule,
    WorkedHoursModule,
    InspectionsModule,
    KpiModule,
    PeopleModule,
    QualificationsModule,
    TaskAnalysesModule,
    PpeModule,
    PermitsModule,
    TrainingsModule,
    AuditsModule,
    ComplianceModule,
    ContractorsModule,
    EquipmentModule,
    WasteModule,
    SpillsModule,
    EmissionsModule,
    ConsumptionsModule,
    DevicesModule,
    OfflineModule,
    DashboardModule,
    HealthModule,
  ],
  providers: [{ provide: APP_FILTER, useClass: ApiExceptionFilter }],
})
export class AppModule {}
