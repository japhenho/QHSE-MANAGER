import type { CapaSummary } from '@qhse/shared';
import type { ExportContext, ExportTable } from '../exports/exports.js';

/** The action list as an export (`EXPORT_COLUMNS.capa`, in that order). */
export function capaTable(rows: CapaSummary[], context: ExportContext): ExportTable {
  const headers = context.labels.headers.capa;
  const labels = context.labels;
  return {
    headers: [
      headers.number,
      headers.status,
      headers.type,
      headers.priority,
      headers.title,
      headers.site,
      headers.owner,
      headers.dueDate,
      headers.overdue,
      headers.source,
      headers.createdAt,
    ],
    rows: rows.map((row) => [
      row.number,
      labels.capaStatuses[row.status],
      labels.capaTypes[row.type],
      labels.capaPriorities[row.priority],
      row.title,
      row.siteName,
      row.owner.email,
      context.day(row.dueDate),
      context.yesNo(row.overdue),
      row.source?.reference ?? null,
      context.instant(row.createdAt, row.siteTimeZone),
    ]),
  };
}
