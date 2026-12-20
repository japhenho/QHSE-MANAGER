import { Controller, Get, Query, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type ExportParams,
  exportParamsSchema,
  type Paginated,
  PERMISSIONS,
  type SyncReceiptListQuery,
  syncReceiptListQuerySchema,
  type SyncReceiptView,
} from '@qhse/shared';
import { RequirePermission } from '../auth/access.decorators.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { exportFile } from '../exports/exports.js';
import { SyncReceiptsService } from './sync-receipts.service.js';

// Receipts are written by the global guard and interceptors, never through a route:
// the log is read-only, for the whole tenant only.
@ApiTags('sync')
@ApiBearerAuth()
@Controller('sync-receipts')
export class SyncReceiptsController {
  constructor(private readonly receipts: SyncReceiptsService) {}

  @Get()
  @RequirePermission(PERMISSIONS.SYNC_LOG_READ)
  @ApiOperation({ summary: 'Receipts of the writes sent by field devices' })
  list(
    @Query(new ZodValidationPipe(syncReceiptListQuerySchema)) query: SyncReceiptListQuery,
  ): Promise<Paginated<SyncReceiptView>> {
    return this.receipts.list(query);
  }

  @Get('export')
  @RequirePermission(PERMISSIONS.SYNC_LOG_EXPORT)
  @ApiOperation({ summary: 'The sync log with these filters as a CSV or XLSX file' })
  async export(
    @Query(new ZodValidationPipe(syncReceiptListQuerySchema)) query: SyncReceiptListQuery,
    @Query(new ZodValidationPipe(exportParamsSchema)) params: ExportParams,
  ): Promise<StreamableFile> {
    const { table, at } = await this.receipts.exportRows(query, params);
    return exportFile('syncReceipts', params, table, at);
  }
}
