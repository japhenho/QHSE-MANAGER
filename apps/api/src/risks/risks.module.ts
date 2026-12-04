import { Module } from '@nestjs/common';
import { RiskMatricesController } from './risk-matrices.controller.js';
import { RiskMatricesService } from './risk-matrices.service.js';

/** Risk domain: matrices (lot P2-08). */
@Module({
  controllers: [RiskMatricesController],
  providers: [RiskMatricesService],
  exports: [RiskMatricesService],
})
export class RisksModule {}
