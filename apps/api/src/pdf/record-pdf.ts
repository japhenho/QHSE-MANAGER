import { readFileSync } from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';

/**
 * The printed record of a file (lot P2-16, ADR 0010), written by the server with PDFKit
 * and fonts embedded in the API: no external service, no browser, no system font.
 * A module builds a `RecordPdf` from its view, in the caller's language; this file only
 * lays it out.
 */

/** One labelled value; an empty value prints the frame's `empty` mark. */
export interface PdfField {
  label: string;
  value: string | null;
}

export type PdfBlock =
  | { kind: 'fields'; fields: PdfField[] }
  /** A paragraph (a description, conclusions); `null` prints `empty`. */
  | { kind: 'text'; text: string | null }
  /** Items one after the other; none prints `empty`. */
  | { kind: 'list'; items: string[] }
  /** Dated lines: the history, a timeline. */
  | { kind: 'entries'; entries: { heading: string; lines: string[] }[] };

export interface PdfSection {
  heading: string;
  blocks: PdfBlock[];
}

export interface RecordPdf {
  /** "Fiche d'incident". */
  documentTitle: string;
  /** Business number of the file: `INC-0001`. */
  number: string;
  /** The file's own title, if any. */
  subject: string | null;
  /** Status label, and the label saying when (`au 05/12/2026 10:15 UTC+1`). */
  status: string;
  statusAt: string;
  generated: { atLabel: string; at: string; byLabel: string; by: string };
  /** The demonstration notice, printed on every page; absent for real data. */
  demo: string | null;
  /** `Page {{page}} / {{pages}}` already filled but for the numbers. */
  page: (page: number, pages: number) => string;
  empty: string;
  sections: PdfSection[];
  /** Instant written in the document's information dictionary. */
  createdAt: Date;
}

const FONTS_DIR = path.join(import.meta.dirname, '../../assets/fonts');
let fonts: { regular: Buffer; bold: Buffer } | undefined;

/** Barlow (SIL OFL 1.1, `assets/fonts/OFL.txt`), read once. */
export function embeddedFonts(): { regular: Buffer; bold: Buffer } {
  fonts ??= {
    regular: readFileSync(path.join(FONTS_DIR, 'Barlow-Regular.ttf')),
    bold: readFileSync(path.join(FONTS_DIR, 'Barlow-Bold.ttf')),
  };
  return fonts;
}

const MARGIN = { top: 56, right: 56, bottom: 72, left: 56 };
const INK = '#1a1f24';
const MUTED = '#59626b';
const LINE = '#b9c0c7';
const DEMO_FILL = '#fff3cd';
const DEMO_INK = '#5c4400';

type Doc = PDFKit.PDFDocument;

function demoBanner(doc: Doc, text: string): void {
  const width = doc.page.width - MARGIN.left - MARGIN.right;
  doc.font('bold').fontSize(10);
  const height = doc.heightOfString(text, { width: width - 16 }) + 10;
  const top = doc.y;
  doc.save().rect(MARGIN.left, top, width, height).fill(DEMO_FILL).restore();
  doc
    .fillColor(DEMO_INK)
    .text(text, MARGIN.left + 8, top + 5, { width: width - 16 })
    .fillColor(INK);
  doc.y = top + height + 10;
  doc.x = MARGIN.left;
}

function heading(doc: Doc, text: string): void {
  const width = doc.page.width - MARGIN.left - MARGIN.right;
  doc.font('bold').fontSize(12);
  // Keep a heading with at least two lines of what follows.
  if (doc.y + doc.heightOfString(text, { width }) + 40 > doc.page.height - MARGIN.bottom) {
    doc.addPage();
  }
  doc.moveDown(0.6);
  doc.fillColor(INK).text(text, MARGIN.left, doc.y, { width });
  const y = doc.y + 2;
  doc
    .save()
    .moveTo(MARGIN.left, y)
    .lineTo(MARGIN.left + width, y)
    .lineWidth(0.75)
    .strokeColor(LINE)
    .stroke()
    .restore();
  doc.y = y + 6;
}

function field(doc: Doc, label: string, value: string, width: number): void {
  doc.font('bold').fontSize(8.5).fillColor(MUTED).text(label, MARGIN.left, doc.y, { width });
  doc.font('regular').fontSize(10.5).fillColor(INK).text(value, MARGIN.left, doc.y, { width });
  doc.moveDown(0.35);
}

function block(doc: Doc, item: PdfBlock, empty: string): void {
  const width = doc.page.width - MARGIN.left - MARGIN.right;
  switch (item.kind) {
    case 'fields':
      for (const entry of item.fields) field(doc, entry.label, entry.value ?? empty, width);
      return;
    case 'text':
      doc
        .font('regular')
        .fontSize(10.5)
        .fillColor(INK)
        .text(item.text ?? empty, MARGIN.left, doc.y, { width });
      doc.moveDown(0.35);
      return;
    case 'list':
      doc.font('regular').fontSize(10.5).fillColor(INK);
      if (item.items.length === 0) doc.text(empty, MARGIN.left, doc.y, { width });
      for (const [index, text] of item.items.entries()) {
        doc.text(`${String(index + 1)}. ${text}`, MARGIN.left, doc.y, { width });
      }
      doc.moveDown(0.35);
      return;
    case 'entries':
      if (item.entries.length === 0) {
        doc
          .font('regular')
          .fontSize(10.5)
          .fillColor(INK)
          .text(empty, MARGIN.left, doc.y, { width });
      }
      for (const entry of item.entries) {
        doc.font('bold').fontSize(9.5).fillColor(INK).text(entry.heading, MARGIN.left, doc.y, {
          width,
        });
        doc.font('regular').fontSize(9.5).fillColor(MUTED);
        for (const line of entry.lines)
          doc.text(line, MARGIN.left + 10, doc.y, { width: width - 10 });
        doc.moveDown(0.3);
      }
      doc.fillColor(INK);
      return;
  }
}

/** Footer of every page: number, generation, page; the demonstration notice. */
function footers(doc: Doc, record: RecordPdf): void {
  const range = doc.bufferedPageRange();
  for (let index = range.start; index < range.start + range.count; index += 1) {
    doc.switchToPage(index);
    const width = doc.page.width - MARGIN.left - MARGIN.right;
    // Writing below the bottom margin would otherwise open a new page.
    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    const y = doc.page.height - MARGIN.bottom + 24;
    doc
      .save()
      .moveTo(MARGIN.left, y - 6)
      .lineTo(MARGIN.left + width, y - 6)
      .lineWidth(0.5)
      .strokeColor(LINE)
      .stroke()
      .restore();
    const left = `${record.number} · ${record.generated.atLabel} ${record.generated.at} · ${record.generated.byLabel} ${record.generated.by}`;
    doc
      .font('regular')
      .fontSize(8)
      .fillColor(MUTED)
      .text(left, MARGIN.left, y, {
        width: width - 80,
        lineBreak: true,
      });
    doc.text(record.page(index + 1, range.count), MARGIN.left + width - 80, y, {
      width: 80,
      align: 'right',
    });
    if (record.demo) {
      doc
        .font('bold')
        .fillColor(DEMO_INK)
        .text(record.demo, MARGIN.left, y + 22, { width });
    }
    doc.page.margins.bottom = bottom;
  }
}

/** Lays a record out on A4 pages and returns the PDF file. */
export function renderRecordPdf(record: RecordPdf): Promise<Uint8Array> {
  const { regular, bold } = embeddedFonts();
  const doc = new PDFDocument({
    size: 'A4',
    margins: MARGIN,
    bufferPages: true,
    autoFirstPage: true,
    info: {
      Title: `${record.documentTitle} ${record.number}`,
      Creator: 'QHSE Manager',
      Producer: 'QHSE Manager',
      CreationDate: record.createdAt,
      ModDate: record.createdAt,
    },
  });
  const chunks: Buffer[] = [];
  const done = new Promise<Uint8Array>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => {
      resolve(new Uint8Array(Buffer.concat(chunks)));
    });
    doc.on('error', reject);
  });
  doc.registerFont('regular', regular);
  doc.registerFont('bold', bold);
  const width = doc.page.width - MARGIN.left - MARGIN.right;

  if (record.demo) demoBanner(doc, record.demo);
  doc.font('bold').fontSize(18).fillColor(INK).text(record.documentTitle, MARGIN.left, doc.y, {
    width,
  });
  doc
    .font('bold')
    .fontSize(13)
    .text(record.subject ? `${record.number} — ${record.subject}` : record.number, { width });
  doc.moveDown(0.4);
  doc
    .font('regular')
    .fontSize(10.5)
    .text(`${record.status} (${record.statusAt})`, { width })
    .fillColor(MUTED)
    .fontSize(9)
    .text(
      `${record.generated.atLabel} ${record.generated.at} · ${record.generated.byLabel} ${record.generated.by}`,
      { width },
    )
    .fillColor(INK);

  for (const section of record.sections) {
    heading(doc, section.heading);
    for (const item of section.blocks) block(doc, item, record.empty);
  }

  footers(doc, record);
  doc.end();
  return done;
}
