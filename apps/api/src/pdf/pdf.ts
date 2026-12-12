import { StreamableFile } from '@nestjs/common';
import {
  EXPORT_LABELS,
  type ExportLabels,
  formatCalendarDate,
  formatDateTime,
  type Locale,
  PDF_MEDIA_TYPE,
  type PdfParams,
} from '@qhse/shared';
import type { AuditEntry } from '../audit/audit-entry.js';
import type { Actor } from '../auth/access.decorators.js';
import type { TenantTransaction } from '../tenancy/index.js';
import { fill, PDF_LABELS, type PdfDocumentKind, type PdfLabels } from './pdf-labels.js';
import type { PdfBlock, PdfSection, RecordPdf } from './record-pdf.js';

/**
 * Printed records (lot P2-16), the part every module shares. A module's service reads
 * its view as the detail route does (same visibility), then in the same unit of work:
 * `pdfAuthorship` (who prints, demonstration data or not) and `pdfAuditEntry`; it builds
 * its sections with a `PdfContext` and `pdfFrame`, and the controller sends `pdfFile`.
 */

/**
 * Names of the demonstration tenants begin with this mark (`pnpm demo:seed` names its
 * tenant `DÉMO — <slug>`; `seed-demo.ts`, `DEMO_LABEL`, a test keeps both equal).
 */
export const DEMO_MARK = 'DÉMO';

export interface PdfAuthorship {
  /** E-mail of the caller, printed as the author of the generation. */
  by: string;
  /** The tenant holds demonstration data: every page says so. */
  demo: boolean;
}

/** Who prints, and whether the tenant is a demonstration one. */
export async function pdfAuthorship(tx: TenantTransaction, actor: Actor): Promise<PdfAuthorship> {
  // One after the other: a transaction holds a single connection.
  const user = await tx.user.findUnique({ where: { id: actor.userId }, select: { email: true } });
  const tenant = await tx.tenant.findUnique({
    where: { id: actor.tenantId },
    select: { name: true },
  });
  return { by: user?.email ?? '', demo: tenant?.name.startsWith(DEMO_MARK) ?? false };
}

const DOMAIN: Record<PdfDocumentKind, string> = {
  incident: 'incident',
  investigation: 'investigation',
  capa: 'capa',
  permit: 'permit',
  trainingAttestation: 'training_session',
  audit: 'audit',
  equipmentLabels: 'equipment',
  wasteManifest: 'waste_manifest',
  spill: 'spill',
};

/** `<domain>.pdf_generated` on the file: it appears in the file's history. */
export function pdfAuditEntry(kind: PdfDocumentKind, id: string, params: PdfParams): AuditEntry {
  return {
    action: `${DOMAIN[kind]}.pdf_generated`,
    resource: { type: DOMAIN[kind], id },
    metadata: { locale: params.locale },
  };
}

/** What the sections of a document need: words, and how to write times. */
export interface PdfContext {
  locale: Locale;
  labels: PdfLabels;
  /** Statuses and enumerations shared with the lists and their exports. */
  lists: ExportLabels;
  /** An instant in the given time zone (the file's site), the offset written out. */
  instant(value: string | null, timeZone: string): string | null;
  /** A day of a site's calendar (`YYYY-MM-DD`). */
  day(value: string | null): string | null;
  yesNo(value: boolean): string;
}

export function pdfContext(locale: Locale): PdfContext {
  const labels = PDF_LABELS[locale];
  return {
    locale,
    labels,
    lists: EXPORT_LABELS[locale],
    instant: (value, timeZone) =>
      value === null ? null : formatDateTime(value, { locale, timeZone, showZone: true }),
    day: (value) => (value === null ? null : formatCalendarDate(value, locale)),
    yesNo: (value) => (value ? labels.frame.yes : labels.frame.no),
  };
}

/** A label of a multilingual value: the language asked, else another, else its code. */
export function labelOf(
  value: { code: string; labels: Partial<Record<string, string>> } | null,
  context: PdfContext,
): string | null {
  if (value === null) return null;
  return value.labels[context.locale] ?? Object.values(value.labels).find(Boolean) ?? value.code;
}

/** The frame of a document: title, number, status at the instant, generation, notice. */
export function pdfFrame(
  kind: PdfDocumentKind,
  context: PdfContext,
  file: {
    number: string;
    subject: string | null;
    status: string;
    timeZone: string;
    now: Date;
    authorship: PdfAuthorship;
  },
  sections: PdfSection[],
): RecordPdf {
  const { frame } = context.labels;
  const at = context.instant(file.now.toISOString(), file.timeZone) ?? '';
  return {
    documentTitle: context.labels.titles[kind],
    number: file.number,
    subject: file.subject,
    status: fill(frame.status, { status: file.status }),
    statusAt: fill(frame.statusAt, { date: at }),
    generated: {
      atLabel: frame.generatedAt,
      at,
      byLabel: frame.generatedBy,
      by: file.authorship.by,
    },
    demo: file.authorship.demo ? frame.demo : null,
    page: (page, pages) => fill(frame.page, { page, pages }),
    empty: frame.empty,
    sections,
    createdAt: file.now,
  };
}

interface HistoryEntry {
  occurredAt: string;
  action: string;
  actorEmail: string | null;
  fromStatus: string | null;
  toStatus: string | null;
  reason: string | null;
}

/** The history of a file, read from the audit log, as dated entries. */
export function historySection(
  context: PdfContext,
  events: Record<string, string>,
  statuses: Record<string, string>,
  entries: readonly HistoryEntry[],
  timeZone: string,
): PdfSection {
  const { frame } = context.labels;
  const block: PdfBlock = {
    kind: 'entries',
    entries: entries.map((entry) => {
      const event = events[entry.action.slice(entry.action.indexOf('.') + 1)];
      const lines = [entry.actorEmail ?? frame.historySystem];
      if (entry.fromStatus && entry.toStatus && entry.fromStatus !== entry.toStatus) {
        lines.push(
          fill(frame.historyTransition, {
            from: statuses[entry.fromStatus] ?? entry.fromStatus,
            to: statuses[entry.toStatus] ?? entry.toStatus,
          }),
        );
      }
      if (entry.reason) lines.push(fill(frame.historyReason, { reason: entry.reason }));
      return {
        heading: `${context.instant(entry.occurredAt, timeZone) ?? ''} — ${event ?? frame.historyEvent}`,
        lines,
      };
    }),
  };
  return { heading: frame.history, blocks: [block] };
}

/** The PDF as a download: `<document>-<number>.pdf`, never cached. */
export function pdfFile(
  kind: PdfDocumentKind,
  number: string,
  params: PdfParams,
  content: Uint8Array,
): StreamableFile {
  const name = `${PDF_LABELS[params.locale].files[kind]}-${number}.pdf`;
  return new StreamableFile(Buffer.from(content), {
    type: PDF_MEDIA_TYPE,
    disposition: `attachment; filename="${name}"`,
    length: content.byteLength,
  });
}
