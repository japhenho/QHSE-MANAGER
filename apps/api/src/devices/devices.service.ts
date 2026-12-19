import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type DeviceErrorReason,
  type DeviceListQuery,
  type DevicePlatform,
  type DeviceView,
  ERROR_CODES,
  type Paginated,
  type RevokeDeviceRequest,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import type { Prisma } from '../generated/prisma/client.js';
import { TenantDatabase, type TenantTransaction } from '../tenancy/index.js';

const notFound = () => new AppException(ERROR_CODES.NOT_FOUND, 'Device not found');
const conflict = (reason: DeviceErrorReason, message: string) =>
  new AppException(ERROR_CODES.CONFLICT, message, {
    status: HttpStatus.CONFLICT,
    details: { reason },
  });

const WITH_USER = { user: { select: { id: true, email: true } } } as const;

interface DeviceRow {
  id: string;
  label: string;
  platform: DevicePlatform;
  appVersion: string;
  createdAt: Date;
  lastSeenAt: Date;
  revokedAt: Date | null;
  revokedReason: string | null;
  version: number;
  user: { id: string; email: string };
}

function toView(row: DeviceRow): DeviceView {
  return {
    id: row.id,
    user: { id: row.user.id, email: row.user.email },
    label: row.label,
    platform: row.platform,
    appVersion: row.appVersion,
    status: row.revokedAt === null ? 'ACTIVE' : 'REVOKED',
    createdAt: row.createdAt.toISOString(),
    lastSeenAt: row.lastSeenAt.toISOString(),
    revokedAt: row.revokedAt?.toISOString() ?? null,
    revokedReason: row.revokedReason,
    version: row.version,
  };
}

/**
 * Field devices (lot P5-01, ADR 0011). A device is registered by its own login
 * (`AuthService.deviceLogin`); here it is listed and revoked, by its owner (session
 * routes, own devices only) or by a holder of `device:manage` on the whole tenant.
 * Revoking a device revokes all its sessions in the same unit of work.
 */
@Injectable()
export class DevicesService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  /** The devices of the caller, active first, most recently seen first. */
  mine(actor: Actor): Promise<DeviceView[]> {
    return this.db.run(async (tx) => {
      const rows = await tx.device.findMany({
        where: { userId: actor.userId },
        include: WITH_USER,
        orderBy: [{ revokedAt: { sort: 'desc', nulls: 'first' } }, { lastSeenAt: 'desc' }],
      });
      return rows.map(toView);
    });
  }

  list(query: DeviceListQuery): Promise<Paginated<DeviceView>> {
    const where: Prisma.DeviceWhereInput = {
      ...(query.userId ? { userId: query.userId } : {}),
      ...(query.status === 'ACTIVE' ? { revokedAt: null } : {}),
      ...(query.status === 'REVOKED' ? { revokedAt: { not: null } } : {}),
      ...(query.search
        ? {
            OR: [
              { label: { contains: query.search, mode: 'insensitive' } },
              { user: { email: { contains: query.search, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
    return this.db.run(async (tx) => {
      const [total, rows] = [
        await tx.device.count({ where }),
        await tx.device.findMany({
          where,
          include: WITH_USER,
          orderBy: [{ lastSeenAt: 'desc' }, { id: 'asc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
      ];
      return { items: rows.map(toView), page: query.page, pageSize: query.pageSize, total };
    });
  }

  get(id: string): Promise<DeviceView> {
    return this.db.run(async (tx) => {
      const row = await tx.device.findUnique({ where: { id }, include: WITH_USER });
      if (!row) throw notFound();
      return toView(row);
    });
  }

  /** Revocation by a holder of `device:manage`. */
  revoke(actor: Actor, id: string, input: RevokeDeviceRequest): Promise<DeviceView> {
    return this.db.run((tx) => this.revokeIn(tx, actor, id, input, false));
  }

  /** Revocation of one's own device: another account's device is `404`. */
  revokeMine(actor: Actor, id: string, input: RevokeDeviceRequest): Promise<DeviceView> {
    return this.db.run((tx) => this.revokeIn(tx, actor, id, input, true));
  }

  private async revokeIn(
    tx: TenantTransaction,
    actor: Actor,
    id: string,
    input: RevokeDeviceRequest,
    ownOnly: boolean,
  ): Promise<DeviceView> {
    const row = await tx.device.findUnique({ where: { id } });
    if (!row || (ownOnly && row.userId !== actor.userId)) throw notFound();
    if (row.version !== input.version) {
      throw conflict('stale_version', 'The device changed since it was read');
    }
    if (row.revokedAt !== null) throw conflict('device_revoked', 'The device is already revoked');

    const now = this.clock.now();
    const { count } = await tx.device.updateMany({
      where: { id, version: input.version, revokedAt: null },
      data: {
        revokedAt: now,
        revokedBy: actor.userId,
        revokedReason: input.reason,
        version: { increment: 1 },
      },
    });
    if (count === 0) throw conflict('stale_version', 'The device changed since it was read');
    const sessions = await tx.authSession.updateMany({
      where: { deviceId: id, revokedAt: null },
      data: { revokedAt: now, revokedReason: 'device_revoked' },
    });
    await this.audit.record(tx, {
      action: 'device.revoked',
      resource: { type: 'device', id },
      transition: { from: 'ACTIVE', to: 'REVOKED', reason: input.reason },
      metadata: { userId: row.userId, sessionsRevoked: sessions.count },
    });
    const updated = await tx.device.findUnique({ where: { id }, include: WITH_USER });
    if (!updated) throw notFound();
    return toView(updated);
  }
}
