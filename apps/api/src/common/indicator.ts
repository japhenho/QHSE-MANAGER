import type { KpiRecord } from '@qhse/shared';

/** The sites and months an indicator measure is taken on (lot P2-13). */
export interface IndicatorScope {
  siteIds: string[];
  from: string;
  to: string;
}

/** The records a measure counts: all of them in `total`, the first ones in `items`. */
export interface IndicatorRecords {
  total: number;
  items: KpiRecord[];
}
