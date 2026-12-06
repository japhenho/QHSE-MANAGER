import { z } from 'zod';
import type { Locale } from './locales';
import { KPI_PERIOD_MAX_MONTHS, type KpiResult, monthsBetween } from './kpi';
import { periodSchema } from './worked-hours';

/**
 * The dashboard (lot P2-14): what the signed-in user should look at, on their scope.
 * Each widget exists only when its permission is held somewhere; otherwise it is neither
 * computed nor sent.
 */

/** `GET /dashboard`: the indicators over `from`–`to`; the lists are the current state. */
export const dashboardQuerySchema = z
  .strictObject({
    from: periodSchema,
    to: periodSchema,
    siteId: z.uuid().optional(),
  })
  .refine((query) => query.from <= query.to, { message: 'from after to', path: ['from'] })
  .refine((query) => monthsBetween(query.from, query.to).length <= KPI_PERIOD_MAX_MONTHS, {
    message: 'period too long',
    path: ['to'],
  });
export type DashboardQuery = z.infer<typeof dashboardQuerySchema>;

/** Each attention list shows at most this many records; its total is always given. */
export const DASHBOARD_LIST_LIMIT = 5;

export interface DashboardItem {
  id: string;
  number: string;
  /** A title as typed, or labels in each language (a checklist's name), or none. */
  title: string | Record<Locale, string> | null;
  status: string;
  siteName: string;
  /** Occurrence (date and time), due date or planned date (`AAAA-MM-JJ`). */
  date: string | null;
  timeZone: string;
}

export interface DashboardList {
  total: number;
  items: DashboardItem[];
}

export interface DashboardView {
  from: string;
  to: string;
  /** The sites the filter offers: those of every widget the caller has. */
  sites: { id: string; code: string; name: string }[];
  /** `kpi:read`: every active indicator over the period. */
  indicators?: KpiResult[];
  /** `incident:read`: submitted incidents waiting to be processed, oldest first. */
  incidentsToProcess?: DashboardList;
  /** `capa:read`: actions past their due date, the most overdue first. */
  overdueActions?: DashboardList;
  /** `capa:read`: open actions the caller owns, by due date. */
  myActions?: DashboardList;
  /** `inspection:read`: inspections still to do whose day is over. */
  overdueInspections?: DashboardList;
  /** `inspection:read`: inspections the caller is to perform, by planned date. */
  myInspections?: DashboardList;
}
