import type { IncidentClassificationRef, IncidentView } from '@qhse/shared';
import type { ExportContext, ExportTable } from '../exports/exports.js';

/** A classification value in the export's language, else in another, else its code. */
function labelOf(value: IncidentClassificationRef | null, context: ExportContext): string | null {
  if (value === null) return null;
  return value.labels[context.locale] ?? Object.values(value.labels).find(Boolean) ?? value.code;
}

/** The incident list as an export (`EXPORT_COLUMNS.incidents`, in that order). */
export function incidentTable(rows: IncidentView[], context: ExportContext): ExportTable {
  const headers = context.labels.headers.incidents;
  return {
    headers: [
      headers.number,
      headers.status,
      headers.company,
      headers.site,
      headers.occurredAt,
      headers.eventType,
      headers.severity,
      headers.title,
      headers.location,
      headers.reportedBy,
      headers.submittedAt,
    ],
    rows: rows.map((row) => [
      row.number,
      context.labels.incidentStatuses[row.status],
      row.companyName,
      row.siteName,
      context.instant(row.occurredAt, row.siteTimeZone),
      labelOf(row.eventType, context),
      labelOf(row.severity, context),
      row.title,
      row.locationDetail,
      row.reportedBy.email,
      context.instant(row.submittedAt, row.siteTimeZone),
    ]),
  };
}
