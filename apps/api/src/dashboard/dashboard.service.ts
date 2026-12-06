import { Injectable } from '@nestjs/common';
import {
  capaListQuerySchema,
  DASHBOARD_LIST_LIMIT,
  type DashboardItem,
  type DashboardList,
  type DashboardQuery,
  type DashboardView,
  ERROR_CODES,
  incidentListQuerySchema,
  inspectionListQuerySchema,
  type Paginated,
  PERMISSIONS,
  type PermissionKey,
} from '@qhse/shared';
import type { Actor } from '../auth/access.decorators.js';
import { CapaService } from '../capa/capa.service.js';
import { AppException } from '../common/errors/app.exception.js';
import { IncidentsService } from '../incidents/incidents.service.js';
import { InspectionsService } from '../inspections/inspections.service.js';
import { KpiService } from '../kpi/kpi.service.js';
import { TenantDatabase } from '../tenancy/index.js';

/** The permission each widget needs, held somewhere. */
const WIDGET_PERMISSIONS = [
  PERMISSIONS.KPI_READ,
  PERMISSIONS.INCIDENT_READ,
  PERMISSIONS.CAPA_READ,
  PERMISSIONS.INSPECTION_READ,
] as const satisfies readonly PermissionKey[];

const SITE_LIMIT = 500;
const LIST = { page: '1', pageSize: String(DASHBOARD_LIST_LIMIT) };

const listOf = <T>(page: Paginated<T>, item: (row: T) => DashboardItem): DashboardList => ({
  total: page.total,
  items: page.items.map(item),
});

/**
 * The dashboard (lot P2-14): what the caller should look at, on their scope. A widget is
 * computed only when its permission is held somewhere (never computed then hidden), and
 * each one is read through the public method of its domain, with that domain's own scope.
 */
@Injectable()
export class DashboardService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly kpi: KpiService,
    private readonly incidents: IncidentsService,
    private readonly capa: CapaService,
    private readonly inspections: InspectionsService,
  ) {}

  async view(actor: Actor, query: DashboardQuery): Promise<DashboardView> {
    const holds = (permission: PermissionKey) => !actor.scopeOf(permission).isEmpty;
    const held = WIDGET_PERMISSIONS.filter(holds);
    const sites =
      held.length === 0
        ? []
        : await this.db.run((tx) =>
            tx.site.findMany({
              where: {
                AND: [
                  { archivedAt: null },
                  // A permission on the whole tenant opens every site (an empty filter
                  // inside `OR` would not).
                  held.some((permission) => actor.scopeOf(permission).tenantWide)
                    ? {}
                    : { OR: held.map((permission) => actor.scopeOf(permission).siteFilter()) },
                ],
              },
              select: { id: true, code: true, name: true },
              orderBy: [{ company: { name: 'asc' } }, { name: 'asc' }],
              take: SITE_LIMIT,
            }),
          );
    if (query.siteId && !sites.some((site) => site.id === query.siteId)) {
      throw new AppException(ERROR_CODES.NOT_FOUND, 'Site not found');
    }
    const site = query.siteId ? { siteId: query.siteId } : {};

    const [indicators, incidentsToProcess, overdueActions, myActions, overdue, mine] =
      await Promise.all([
        holds(PERMISSIONS.KPI_READ)
          ? this.kpi
              .results(actor, { from: query.from, to: query.to, ...site }, { lenient: true })
              .then((view) => view.results)
          : undefined,
        holds(PERMISSIONS.INCIDENT_READ)
          ? this.incidents
              .list(
                actor,
                incidentListQuerySchema.parse({
                  ...LIST,
                  ...site,
                  status: 'SUBMITTED',
                  sort: 'createdAt',
                  order: 'asc',
                }),
              )
              .then((page) =>
                listOf(page, (row) => ({
                  id: row.id,
                  number: row.number,
                  title: row.title,
                  status: row.status,
                  siteName: row.siteName,
                  date: row.occurredAt,
                  timeZone: row.siteTimeZone,
                })),
              )
          : undefined,
        ...[{ overdue: 'true' }, { mine: 'true', active: 'true' }].map((filter) =>
          holds(PERMISSIONS.CAPA_READ)
            ? this.capa
                .list(
                  actor,
                  capaListQuerySchema.parse({
                    ...LIST,
                    ...site,
                    ...filter,
                    sort: 'dueDate',
                    order: 'asc',
                  }),
                )
                .then((page) =>
                  listOf(page, (row) => ({
                    id: row.id,
                    number: row.number,
                    title: row.title,
                    status: row.status,
                    siteName: row.siteName,
                    date: row.dueDate,
                    timeZone: row.siteTimeZone,
                  })),
                )
            : undefined,
        ),
        ...[{ overdue: 'true' }, { mine: 'true', active: 'true' }].map((filter) =>
          holds(PERMISSIONS.INSPECTION_READ)
            ? this.inspections
                .list(actor, inspectionListQuerySchema.parse({ ...LIST, ...site, ...filter }))
                .then((page) =>
                  listOf(page, (row) => ({
                    id: row.id,
                    number: row.number,
                    title: row.template.title,
                    status: row.status,
                    siteName: row.site.name,
                    date: row.plannedDate,
                    timeZone: row.site.timeZone,
                  })),
                )
            : undefined,
        ),
      ]);
    return {
      from: query.from,
      to: query.to,
      sites,
      ...(indicators ? { indicators } : {}),
      ...(incidentsToProcess ? { incidentsToProcess } : {}),
      ...(overdueActions ? { overdueActions } : {}),
      ...(myActions ? { myActions } : {}),
      ...(overdue ? { overdueInspections: overdue } : {}),
      ...(mine ? { myInspections: mine } : {}),
    };
  }
}
