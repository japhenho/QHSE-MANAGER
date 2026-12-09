import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type CreatePermitZoneRequest,
  ERROR_CODES,
  PERMISSIONS,
  PERMIT_ZONES_LIMIT,
  type PermitErrorReason,
  type PermitSite,
  type PermitZoneListQuery,
  type PermitZoneOption,
  type PermitZoneView,
  type UpdatePermitZoneRequest,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';

const MANAGE_ZONES = PERMISSIONS.PERMIT_ZONE_MANAGE;
const RESOURCE = 'permit_zone';
const UNIQUE_VIOLATION = 'P2002';
const SITE_LIMIT = 500;

const notFound = (what: string) => new AppException(ERROR_CODES.NOT_FOUND, `${what} not found`);
const conflict = (reason: PermitErrorReason, message: string) =>
  new AppException(ERROR_CODES.CONFLICT, message, {
    status: HttpStatus.CONFLICT,
    details: { reason },
  });
const codeTaken = () => conflict('zone_code_taken', 'Another zone of the site has this code');

const SITE = {
  select: {
    id: true,
    name: true,
    timeZone: true,
    companyId: true,
    archivedAt: true,
    company: { select: { name: true } },
  },
} as const;
const INCLUDE = { site: { select: { id: true, name: true } } } as const;

type ZoneRow = NonNullable<Awaited<ReturnType<PermitZonesService['findManaged']>>>;

const toView = (row: ZoneRow): PermitZoneView => ({
  id: row.id,
  site: row.site,
  code: row.code,
  name: row.name,
  version: row.version,
  createdAt: row.createdAt.toISOString(),
  archivedAt: row.archivedAt?.toISOString() ?? null,
});

/**
 * Work zones of the sites (lot P3-08): data of the tenant, managed with
 * `permit-zone:manage` on the site; elsewhere a zone does not exist (404). The code never
 * changes and a zone is never deleted (database trigger): it is archived, and a permit
 * already placed in it keeps it.
 */
@Injectable()
export class PermitZonesService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  list(actor: Actor, query: PermitZoneListQuery): Promise<PermitZoneView[]> {
    return this.db.run(async (tx) => {
      const rows = await tx.permitZone.findMany({
        where: {
          AND: [
            { site: { is: actor.scopeOf(MANAGE_ZONES).siteFilter() } },
            ...(query.siteId ? [{ siteId: query.siteId }] : []),
            query.status === 'active'
              ? { archivedAt: null }
              : query.status === 'archived'
                ? { archivedAt: { not: null } }
                : {},
          ],
        },
        include: INCLUDE,
        orderBy: [{ code: 'asc' }, { id: 'asc' }],
        take: PERMIT_ZONES_LIMIT,
      });
      return rows.map(toView);
    });
  }

  /** Active sites where the caller manages zones. */
  sites(actor: Actor): Promise<PermitSite[]> {
    return this.db.run(async (tx) => {
      const rows = await tx.site.findMany({
        where: { AND: [{ archivedAt: null }, actor.scopeOf(MANAGE_ZONES).siteFilter()] },
        select: SITE.select,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: SITE_LIMIT,
      });
      return rows.map((site) => ({
        id: site.id,
        name: site.name,
        companyName: site.company.name,
        timeZone: site.timeZone,
      }));
    });
  }

  /** Active zones of a site, for a permit placed there. Joins the caller's unit of work. */
  activeOnSite(siteId: string): Promise<PermitZoneOption[]> {
    return this.db.run(async (tx) => {
      const rows = await tx.permitZone.findMany({
        where: { siteId, archivedAt: null },
        select: { id: true, code: true, name: true },
        orderBy: [{ code: 'asc' }, { id: 'asc' }],
        take: PERMIT_ZONES_LIMIT,
      });
      return rows;
    });
  }

  create(actor: Actor, input: CreatePermitZoneRequest): Promise<PermitZoneView> {
    return this.db.run(async (tx) => {
      if (input.id) {
        const existing = await tx.permitZone.findUnique({
          where: { id: input.id },
          select: { createdBy: true, siteId: true, code: true },
        });
        if (existing) {
          // A retried creation (lost answer) gives the same zone back to its author.
          if (
            existing.createdBy !== actor.userId ||
            existing.siteId !== input.siteId ||
            existing.code !== input.code
          ) {
            throw conflict('id_taken', 'This identifier is already used');
          }
          return toView(await this.require(tx, actor, input.id));
        }
      }
      const site = await tx.site.findFirst({
        where: { AND: [{ id: input.siteId }, actor.scopeOf(MANAGE_ZONES).siteFilter()] },
        select: { id: true, archivedAt: true },
      });
      if (!site) throw notFound('Site');
      if (site.archivedAt !== null) {
        throw conflict('site_archived', 'No zone is added to an archived site');
      }
      if (await tx.permitZone.findFirst({ where: { siteId: site.id, code: input.code } })) {
        throw codeTaken();
      }
      const id = input.id ?? uuidv7();
      try {
        await tx.permitZone.create({
          data: {
            id,
            tenantId: actor.tenantId,
            siteId: site.id,
            code: input.code,
            name: input.name,
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        if ((error as { code?: string }).code === UNIQUE_VIOLATION) throw codeTaken();
        throw error;
      }
      await this.audit.record(tx, {
        action: 'permit_zone.created',
        resource: { type: RESOURCE, id },
        metadata: { siteId: site.id, code: input.code },
      });
      return toView(await this.require(tx, actor, id));
    });
  }

  update(actor: Actor, id: string, input: UpdatePermitZoneRequest): Promise<PermitZoneView> {
    return this.db.run(async (tx) => {
      const row = await this.require(tx, actor, id);
      if (row.archivedAt !== null) throw conflict('archived', 'An archived zone is not changed');
      if (row.version !== input.version) throw this.stale();
      if (row.name === input.name) return toView(row);
      const { count } = await tx.permitZone.updateMany({
        where: { id, version: input.version, archivedAt: null },
        data: { name: input.name, version: { increment: 1 } },
      });
      if (count === 0) throw this.stale();
      await this.audit.record(tx, {
        action: 'permit_zone.renamed',
        resource: { type: RESOURCE, id },
        metadata: { code: row.code },
      });
      return toView(await this.require(tx, actor, id));
    });
  }

  archive(actor: Actor, id: string): Promise<PermitZoneView> {
    return this.setArchived(actor, id, true);
  }

  restore(actor: Actor, id: string): Promise<PermitZoneView> {
    return this.setArchived(actor, id, false);
  }

  findManaged(tx: TenantTransaction, actor: Actor, id: string) {
    return tx.permitZone.findFirst({
      where: { AND: [{ id }, { site: { is: actor.scopeOf(MANAGE_ZONES).siteFilter() } }] },
      include: INCLUDE,
    });
  }

  private setArchived(actor: Actor, id: string, archived: boolean): Promise<PermitZoneView> {
    return this.db.run(async (tx) => {
      const row = await this.require(tx, actor, id);
      if ((row.archivedAt !== null) !== archived) {
        await tx.permitZone.update({
          where: { id },
          data: archived
            ? { archivedAt: this.clock.now(), archivedBy: actor.userId, version: { increment: 1 } }
            : { archivedAt: null, archivedBy: null, version: { increment: 1 } },
        });
        await this.audit.record(tx, {
          action: archived ? 'permit_zone.archived' : 'permit_zone.restored',
          resource: { type: RESOURCE, id },
          transition: archived
            ? { from: 'ACTIVE', to: 'ARCHIVED' }
            : { from: 'ARCHIVED', to: 'ACTIVE' },
          metadata: { code: row.code },
        });
      }
      return toView(await this.require(tx, actor, id));
    });
  }

  private async require(tx: TenantTransaction, actor: Actor, id: string): Promise<ZoneRow> {
    const row = await this.findManaged(tx, actor, id);
    if (!row) throw notFound('Work zone');
    return row;
  }

  private stale(): AppException {
    return conflict('stale_version', 'The zone changed since it was read');
  }
}
