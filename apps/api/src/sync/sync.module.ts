import { Module } from '@nestjs/common';
import { SyncReceiptsController } from './sync-receipts.controller.js';
import { SyncReceiptsService } from './sync-receipts.service.js';

/**
 * Sync log (lot P5-02). Its interceptor is registered by the idempotency module, around
 * the idempotency interceptor, so that the order of the global interceptors stays
 * explicit: tenant context, then device receipts, then idempotency.
 */
@Module({
  controllers: [SyncReceiptsController],
  providers: [SyncReceiptsService],
  exports: [SyncReceiptsService],
})
export class SyncModule {}
