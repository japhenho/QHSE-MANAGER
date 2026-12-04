import { Module } from '@nestjs/common';
import { NumberingModule } from '../numbering/numbering.module.js';
import { RiskMatricesController } from './risk-matrices.controller.js';
import { RiskMatricesService } from './risk-matrices.service.js';
import { RisksController } from './risks.controller.js';
import { RisksService } from './risks.service.js';

/** Risk domain: matrices (lot P2-08) and register (lot P2-09). */
@Module({
  imports: [NumberingModule],
  controllers: [RiskMatricesController, RisksController],
  providers: [RiskMatricesService, RisksService],
  exports: [RiskMatricesService, RisksService],
})
export class RisksModule {}
