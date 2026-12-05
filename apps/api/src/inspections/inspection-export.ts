import type { InspectionSummary } from '@qhse/shared';
import type { ExportContext, ExportTable } from '../exports/exports.js';

/** The inspection list as an export (`EXPORT_COLUMNS.inspections`, in that order). */
export function inspectionTable(rows: InspectionSummary[], context: ExportContext): ExportTable {
  const headers = context.labels.headers.inspections;
  return {
    headers: [
      headers.number,
      headers.status,
      headers.site,
      headers.template,
      headers.inspector,
      headers.plannedDate,
      headers.overdue,
      headers.findings,
    ],
    rows: rows.map((row) => [
      row.number,
      context.labels.inspectionStatuses[row.status],
      row.site.name,
      `${row.template.number} — ${
        row.template.title[context.locale] || Object.values(row.template.title).find(Boolean) || ''
      }`,
      row.inspector.email,
      context.day(row.plannedDate),
      context.yesNo(row.overdue),
      row.findings,
    ]),
  };
}
