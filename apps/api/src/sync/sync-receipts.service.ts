import { Injectable, Logger } from '@nestjs/common';
import {
  type ExportParams,
  type Paginated,
  type SyncOutcome,
  syncOutcomeOf,
  type SyncReceiptListQuery,
  type SyncReceiptView,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import { Clock } from '../common/clock.js';
import { resolveError } from '../common/filters/api-exception.filter.js';
import {
  assertExportable,
  type ExportContext,
  exportAuditEntry,
  exportContext,
  type ExportTable,
} from '../exports/exports.js';
import {
  runInTenantContext,
  TenantDatabase,
  type TenantTransaction,
  uuidv7,
} from '../tenancy/index.js';
import type { DeviceRequest } from './device-request.js';

/** Who sent the request: from the session, never from the request. */
export interface SyncIdentity {
  tenantId: string;
  userId: string;
}

const WITH_REFERENCES = {
  user: { select: { id: true, email: true } },
  device: { select: { id: true, label: true } },
} as const;

interface ReceiptRow {
  id: string;
  user: { id: string; email: string };
  device: { id: string; label: string };
  eventKey: string | null;
  method: string;
  route: string;
  clientRecordedAt: Date | null;
  receivedAt: Date;
  outcome: SyncOutcome;
  httpStatus: number;
  errorCode: string | null;
  errorReason: string | null;
}

const DAY_MS = 24 * 3600 * 1000;

function toView(row: ReceiptRow): SyncReceiptView {
  return {
    id: row.id,
    user: row.user,
    device: row.device,
    eventKey: row.eventKey,
    method: row.method,
    route: row.route,
    clientRecordedAt: row.clientRecordedAt?.toISOString() ?? null,
    receivedAt: row.receivedAt.toISOString(),
    outcome: row.outcome,
    httpStatus: row.httpStatus,
    errorCode: row.errorCode,
    errorReason: row.errorReason,
  };
}

/** The stable code and reason of an error, as the client receives them. */
function failureOf(error: unknown): {
  httpStatus: number;
  errorCode: string;
  errorReason: string | null;
} {
  const { status, body } = resolveError(error);
  const details: unknown = body.details;
  const reason =
    typeof details === 'object' &&
    details !== null &&
    'reason' in details &&
    typeof details.reason === 'string'
      ? details.reason.slice(0, 100)
      : null;
  return { httpStatus: status, errorCode: body.code, errorReason: reason };
}

function receiptTable(rows: SyncReceiptView[], context: ExportContext): ExportTable {
  const headers = context.labels.headers.syncReceipts;
  return {
    headers: [
      headers.receivedAt,
      headers.clientRecordedAt,
      headers.user,
      headers.device,
      headers.method,
      headers.route,
      headers.eventKey,
      headers.outcome,
      headers.httpStatus,
      headers.errorCode,
      headers.errorReason,
    ],
    rows: rows.map((row) => [
      context.instant(row.receivedAt, 'UTC'),
      row.clientRecordedAt,
      row.user.email,
      row.device.label,
      row.method,
      row.route,
      row.eventKey,
      context.labels.syncOutcomes[row.outcome],
      row.httpStatus,
      row.errorCode,
      row.errorReason,
    ]),
  };
}

/**
 * The sync log (ADR 0012, § 2, lot P5-02): one receipt per write a field device sends.
 * An accepted or replayed write records its receipt in the unit of work of the write;
 * a refused one records it afterwards, alone, once the write is rolled back. A receipt
 * holds references only (who, which device, which route, when, the stable code).
 */
@Injectable()
export class SyncReceiptsService {
  private readonly logger = new Logger(SyncReceiptsService.name);

  constructor(
    private readonly db: TenantDatabase,
    private readonly clock: Clock,
    private readonly audit: AuditService,
  ) {}

  /** Receipt of a write that succeeded, in the unit of work of that write. */
  async recordSuccess(
    tx: TenantTransaction,
    identity: SyncIdentity,
    request: DeviceRequest,
    outcome: Extract<SyncOutcome, 'ACCEPTED' | 'REPLAYED'>,
    httpStatus: number,
  ): Promise<void> {
    await tx.syncReceipt.create({
      data: {
        ...this.base(identity, request),
        outcome,
        httpStatus,
        errorCode: null,
        errorReason: null,
      },
    });
    request.recorded = true;
  }

  /**
   * Receipt of a write that succeeded outside an idempotent unit of work (a route that
   * skips idempotency, such as a one-time link or an upload under a client identifier): in
   * a unit of work of its own.
   */
  async recordSuccessAlone(
    identity: SyncIdentity,
    request: DeviceRequest,
    outcome: Extract<SyncOutcome, 'ACCEPTED' | 'REPLAYED'>,
    httpStatus: number,
  ): Promise<void> {
    await this.alone(request, () =>
      runInTenantContext(identity, () =>
        this.db.run((tx) => this.recordSuccess(tx, identity, request, outcome, httpStatus)),
      ),
    );
  }

  /**
   * Receipt of a write that failed, in a unit of work of its own: the write is already
   * rolled back. Never throws: failing to record must not hide the answer of the route.
   */
  async recordFailure(
    identity: SyncIdentity,
    request: DeviceRequest,
    error: unknown,
  ): Promise<void> {
    const failure = failureOf(error);
    await this.alone(request, () =>
      runInTenantContext(identity, () =>
        this.db.run(async (tx) => {
          await tx.syncReceipt.create({
            data: {
              ...this.base(identity, request),
              outcome: syncOutcomeOf(failure.httpStatus),
              ...failure,
            },
          });
          request.recorded = true;
        }),
      ),
    );
  }

  /** Writes a receipt on its own; a failure is logged, never thrown over the answer. */
  private async alone(request: DeviceRequest, write: () => Promise<void>): Promise<void> {
    try {
      await write();
    } catch (recordError) {
      this.logger.error(
        { err: recordError, route: request.route, method: request.method },
        'Could not record the receipt of a device request',
      );
    }
  }

  list(query: SyncReceiptListQuery): Promise<Paginated<SyncReceiptView>> {
    const where = this.listWhere(query);
    return this.db.run(async (tx) => {
      const total = await tx.syncReceipt.count({ where });
      const rows = await tx.syncReceipt.findMany({
        where,
        include: WITH_REFERENCES,
        orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      });
      return { items: rows.map(toView), page: query.page, pageSize: query.pageSize, total };
    });
  }

  exportRows(
    query: SyncReceiptListQuery,
    params: ExportParams,
  ): Promise<{ table: ExportTable; at: Date }> {
    const where = this.listWhere(query);
    return this.db.run(async (tx) => {
      assertExportable(await tx.syncReceipt.count({ where }));
      const rows = await tx.syncReceipt.findMany({
        where,
        include: WITH_REFERENCES,
        orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
      });
      await this.audit.record(tx, exportAuditEntry('syncReceipts', params, query, rows.length));
      return {
        table: receiptTable(rows.map(toView), exportContext(params.locale)),
        at: this.clock.now(),
      };
    });
  }

  private base(identity: SyncIdentity, request: DeviceRequest) {
    return {
      id: uuidv7(),
      tenantId: identity.tenantId,
      userId: identity.userId,
      deviceId: request.deviceId,
      eventKey: request.eventKey,
      method: request.method,
      route: request.route,
      clientRecordedAt: request.clientRecordedAt,
      receivedAt: this.clock.now(),
    };
  }

  /** What the log shows with these filters (shared by the list and its export). */
  private listWhere(query: SyncReceiptListQuery) {
    const from = query.receivedFrom ? new Date(`${query.receivedFrom}T00:00:00.000Z`) : undefined;
    const to = query.receivedTo
      ? new Date(new Date(`${query.receivedTo}T00:00:00.000Z`).getTime() + DAY_MS)
      : undefined;
    return {
      ...(query.deviceId ? { deviceId: query.deviceId } : {}),
      ...(query.userId ? { userId: query.userId } : {}),
      ...(query.outcome ? { outcome: query.outcome } : {}),
      ...(from || to
        ? { receivedAt: { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) } }
        : {}),
    };
  }
}
