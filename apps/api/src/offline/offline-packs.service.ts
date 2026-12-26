import { HttpStatus, Injectable } from '@nestjs/common';
import {
  ERROR_CODES,
  OFFLINE_PACK_FORMAT,
  OFFLINE_PACK_LIMITS,
  type OfflinePack,
  type OfflinePackList,
  type OfflineSiteList,
  PERMISSIONS,
  type PermissionKey,
  todayIn,
} from '@qhse/shared';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { EquipmentChecksService } from '../equipment/equipment-checks.service.js';
import { IncidentClassificationService } from '../incident-classification/incident-classification.service.js';
import { InspectionsService } from '../inspections/inspections.service.js';
import { PermitsService } from '../permits/permits.service.js';
import { TenantDatabase } from '../tenancy/index.js';

/**
 * Permissions that open a section of the pack on a site: each domain method checks its own
 * again; this list only says which sites are worth offering (`sites`).
 */
const SECTION_PERMISSIONS: readonly PermissionKey[] = [
  PERMISSIONS.INCIDENT_REPORT,
  PERMISSIONS.EQUIPMENT_READ,
  PERMISSIONS.EQUIPMENT_MANAGE,
  PERMISSIONS.INSPECTION_PERFORM,
  PERMISSIONS.PERMIT_READ,
];

const siteNotFound = () => new AppException(ERROR_CODES.NOT_FOUND, 'Site not found');

/** Beyond a cap the pack is refused, never cut short (ADR 0012, § 3). */
function assertWithin(list: OfflinePackList, count: number | undefined): void {
  const max = OFFLINE_PACK_LIMITS[list];
  if (count !== undefined && count > max) {
    throw new AppException(ERROR_CODES.BAD_REQUEST, 'The offline pack would exceed its cap', {
      status: HttpStatus.PAYLOAD_TOO_LARGE,
      details: { reason: 'offline_pack_too_large', list, max },
    });
  }
}

/**
 * Offline packs of a site (lot P5-03, ADR 0012 § 3; scope of ADR 0013).
 *
 * A full snapshot of what a field device needs on a site, assembled by the public methods
 * of each domain's service, each filtered by the caller's permissions on that site; this
 * module reads no table of those domains (architecture test). A section whose permission
 * is not held on the site is `null`; with none, the site does not exist (404), like an
 * archived site or one of another tenant. Nothing is written.
 */
@Injectable()
export class OfflinePacksService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly clock: Clock,
    private readonly classification: IncidentClassificationService,
    private readonly equipment: EquipmentChecksService,
    private readonly inspections: InspectionsService,
    private readonly permits: PermitsService,
  ) {}

  /** Active sites where the caller holds at least one section of the pack. */
  async sites(actor: Actor): Promise<OfflineSiteList> {
    const scopes = SECTION_PERMISSIONS.map((permission) => actor.scopeOf(permission));
    if (scopes.every((scope) => scope.isEmpty)) return { items: [] };
    // A `{}` inside an `OR` does not mean "everything": a tenant-wide scope drops the filter.
    const where = scopes.some((scope) => scope.tenantWide)
      ? { archivedAt: null }
      : {
          archivedAt: null,
          OR: scopes.filter((scope) => !scope.isEmpty).map((scope) => scope.siteFilter()),
        };
    const rows = await this.db.run((tx) =>
      tx.site.findMany({
        where,
        select: { id: true, name: true, timeZone: true, company: { select: { name: true } } },
        orderBy: [{ company: { name: 'asc' } }, { name: 'asc' }, { id: 'asc' }],
      }),
    );
    return {
      items: rows.map((row) => ({
        id: row.id,
        name: row.name,
        companyName: row.company.name,
        timeZone: row.timeZone,
      })),
    };
  }

  pack(actor: Actor, siteId: string): Promise<OfflinePack> {
    // One unit of work: every section is read from the same snapshot of the data.
    return this.db.run(async (tx) => {
      const site = await tx.site.findFirst({
        where: { id: siteId, archivedAt: null },
        select: {
          id: true,
          name: true,
          timeZone: true,
          companyId: true,
          company: { select: { name: true } },
        },
      });
      if (!site) throw siteNotFound();
      const location = { id: site.id, companyId: site.companyId };

      const classification = await this.classification.forOfflineReport(actor, location);
      const equipment = await this.equipment.forOffline(
        actor,
        { ...location, timeZone: site.timeZone },
        OFFLINE_PACK_LIMITS.equipment,
      );
      const inspections = await this.inspections.assignedForOffline(
        actor,
        location,
        OFFLINE_PACK_LIMITS.inspections,
      );
      const permits = await this.permits.inProgressForOffline(
        actor,
        location,
        OFFLINE_PACK_LIMITS.permits,
      );
      if (!classification && !equipment && !inspections && !permits) throw siteNotFound();

      assertWithin('equipment', equipment?.items.length);
      assertWithin('inspections', inspections?.length);
      assertWithin('permits', permits?.length);
      return {
        format: OFFLINE_PACK_FORMAT,
        site: {
          id: site.id,
          name: site.name,
          companyName: site.company.name,
          timeZone: site.timeZone,
          today: todayIn(site.timeZone, this.clock.now()),
        },
        classification,
        equipment,
        inspections,
        permits,
      };
    });
  }
}
