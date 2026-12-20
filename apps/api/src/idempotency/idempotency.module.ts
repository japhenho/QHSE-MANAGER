import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { SyncModule, SyncReceiptInterceptor } from '../sync/index.js';
import { IdempotencyInterceptor } from './idempotency.interceptor.js';

/**
 * Registered after the authentication module, so that it runs INSIDE the tenant context
 * interceptor (global interceptors run in registration order). The receipts of device
 * writes (lot P5-02) wrap the idempotency interceptor: a refused write is recorded once
 * its unit of work is rolled back.
 */
@Module({
  imports: [SyncModule],
  providers: [
    { provide: APP_INTERCEPTOR, useClass: SyncReceiptInterceptor },
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
  ],
})
export class IdempotencyModule {}
