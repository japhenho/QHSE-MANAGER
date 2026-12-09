import { Module } from '@nestjs/common';
import { AuditsModule } from '../audits/audits.module.js';
import { CapaModule } from '../capa/capa.module.js';
import { ComplianceFrameworksController } from './compliance-frameworks.controller.js';
import { ComplianceFrameworksService } from './compliance-frameworks.service.js';
import { ComplianceRegisterController } from './compliance-register.controller.js';
import { ComplianceRegisterService } from './compliance-register.service.js';

/** Compliance frameworks and the compliance register of sites (lot P3-10). */
@Module({
  imports: [AuditsModule, CapaModule],
  controllers: [ComplianceFrameworksController, ComplianceRegisterController],
  providers: [ComplianceFrameworksService, ComplianceRegisterService],
})
export class ComplianceModule {}
