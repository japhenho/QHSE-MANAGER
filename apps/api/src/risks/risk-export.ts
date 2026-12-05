import type { RiskLevelView, RiskSummary } from '@qhse/shared';
import type { ExportContext, ExportTable } from '../exports/exports.js';

/** A level in the export's language, else in the other, else its code. */
function levelOf(level: RiskLevelView | null, context: ExportContext): string | null {
  if (level === null) return null;
  return level.labels[context.locale] || Object.values(level.labels).find(Boolean) || level.code;
}

/** The risk register as an export (`EXPORT_COLUMNS.risks`, in that order). */
export function riskTable(rows: RiskSummary[], context: ExportContext): ExportTable {
  const headers = context.labels.headers.risks;
  return {
    headers: [
      headers.number,
      headers.status,
      headers.site,
      headers.activity,
      headers.hazard,
      headers.initialLevel,
      headers.residualLevel,
      headers.assessedAt,
    ],
    rows: rows.map((row) => [
      row.number,
      context.labels.riskStatuses[row.status],
      row.siteName,
      row.activity,
      row.hazard,
      levelOf(row.initialLevel, context),
      levelOf(row.residualLevel, context),
      context.instant(row.assessedAt, row.siteTimeZone),
    ]),
  };
}
