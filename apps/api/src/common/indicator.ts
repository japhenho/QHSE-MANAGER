/**
 * What an indicator measure (lot P2-13) is taken on: sites, and the months `from` to `to`
 * (`2026-01`), each month read on the calendar of its site. The KPI module builds it from
 * the caller's scope; each domain answers through its public service, never by letting
 * the KPI module read its tables.
 */
export interface IndicatorScope {
  siteIds: string[];
  from: string;
  to: string;
}
