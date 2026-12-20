import { HttpStatus, StreamableFile } from '@nestjs/common';
import {
  ERROR_CODES,
  EXPORT_LABELS,
  EXPORT_MAX_ROWS,
  EXPORT_MEDIA_TYPES,
  type ExportLabels,
  type ExportList,
  type ExportParams,
  formatCalendarDate,
  formatDateTime,
  type Locale,
} from '@qhse/shared';
import type { AuditEntry } from '../audit/audit-entry.js';
import { AppException } from '../common/errors/app.exception.js';
import { type Cell, type Table, writeCsv, writeXlsx } from './spreadsheet.js';

/**
 * Exports (lot P2-15), the part every list shares. A list's service reads its export with
 * the very filter of its list, narrowed to the sites where the caller may export, then:
 * `assertExportable` before reading the rows, `exportAuditEntry` in the same unit of work,
 * and the controller sends `exportFile`.
 */

const DOMAIN: Record<ExportList, string> = {
  incidents: 'incident',
  capa: 'capa',
  risks: 'risk',
  inspections: 'inspection',
  syncReceipts: 'sync_log',
};

/** Refuses an export over the maximum: never a file cut short. */
export function assertExportable(count: number): void {
  if (count > EXPORT_MAX_ROWS) {
    throw new AppException(
      ERROR_CODES.BAD_REQUEST,
      `The export would hold ${String(count)} rows, over the maximum of ${String(EXPORT_MAX_ROWS)}: narrow the filters`,
      {
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        details: { reason: 'export_too_large', count, max: EXPORT_MAX_ROWS },
      },
    );
  }
}

/** The filters as the caller sent them, without paging nor what was left out. */
function filtersOf(query: object): Record<string, string | number | boolean> {
  const filters: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(query)) {
    if (key === 'page' || key === 'pageSize') continue;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      filters[key] = value;
    }
  }
  return filters;
}

/** `<domain>.exported`: who (the actor of the context), which list, filters, format, rows. */
export function exportAuditEntry(
  list: ExportList,
  params: ExportParams,
  query: object,
  rows: number,
): AuditEntry {
  return {
    action: `${DOMAIN[list]}.exported`,
    metadata: { format: params.format, locale: params.locale, filters: filtersOf(query), rows },
  };
}

/** The content of an export file: its header row and rows. */
export type ExportTable = Omit<Table, 'sheet'>;

/** What the cells of an export need: the words of its language, and how to write a time. */
export interface ExportContext {
  locale: Locale;
  labels: ExportLabels;
  /** An instant in the time zone given (the record's site), the offset written out. */
  instant(value: string | null, timeZone: string): Cell;
  /** A day of a site's calendar (`YYYY-MM-DD`): no time, hence no zone. */
  day(value: string | null): Cell;
  yesNo(value: boolean): string;
}

export function exportContext(locale: Locale): ExportContext {
  const labels = EXPORT_LABELS[locale];
  return {
    locale,
    labels,
    instant: (value, timeZone) =>
      value === null ? null : formatDateTime(value, { locale, timeZone, showZone: true }),
    day: (value) => (value === null ? null : formatCalendarDate(value, locale)),
    yesNo: (value) => (value ? labels.yes : labels.no),
  };
}

/** The file of an export: `<list>-<YYYY-MM-DD>.<format>`, dated with the server's UTC day. */
export function exportFile(
  list: ExportList,
  params: ExportParams,
  table: ExportTable,
  now: Date,
): StreamableFile {
  const name = EXPORT_LABELS[params.locale].files[list];
  const full: Table = { ...table, sheet: name };
  const content = params.format === 'csv' ? writeCsv(full) : writeXlsx(full);
  const fileName = `${name}-${now.toISOString().slice(0, 10)}.${params.format}`;
  return new StreamableFile(Buffer.from(content), {
    type: EXPORT_MEDIA_TYPES[params.format],
    disposition: `attachment; filename="${fileName}"`,
    length: content.byteLength,
  });
}
