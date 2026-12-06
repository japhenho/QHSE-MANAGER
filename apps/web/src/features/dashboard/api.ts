import type { DashboardView } from '@qhse/shared';
import { apiFetch } from '../../lib/api';
import type { KpiResultsFilters } from '../kpi/api';

export const dashboardKeys = {
  all: ['dashboard'] as const,
  view: (filters: KpiResultsFilters) => ['dashboard', filters] as const,
};

function parseDashboard(data: unknown): DashboardView {
  if (
    typeof data !== 'object' ||
    data === null ||
    !Array.isArray((data as { sites?: unknown }).sites)
  ) {
    throw new TypeError('dashboard');
  }
  return data as DashboardView;
}

/** The caller's dashboard: only the widgets of the permissions they hold. */
export function getDashboard(filters: KpiResultsFilters, signal?: AbortSignal) {
  const query = new URLSearchParams({ from: filters.from, to: filters.to });
  if (filters.siteId) query.set('siteId', filters.siteId);
  return apiFetch(`/dashboard?${query.toString()}`, { signal, parse: parseDashboard });
}
