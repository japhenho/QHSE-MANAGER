import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { embeddedFonts } from '../pdf/record-pdf.js';

/**
 * A sheet of equipment labels (lot P4-04): A4 pages of 2 × 8 labels, cut along the
 * dotted lines. Each label carries the QR code of `<web>/e/<label>`, drawn as vector
 * squares (no image, sharp at any size), the number, the name and the site of the
 * equipment. Nothing else: the QR code holds no identifier and no data of the tenant.
 */

export interface EquipmentLabelItem {
  /** Address the QR code leads to: `<web>/e/<label>`. */
  url: string;
  number: string;
  name: string;
  site: string;
}

export interface EquipmentLabelSheet {
  title: string;
  /** Printed on each label of a demonstration tenant; null for real data. */
  demo: string | null;
  scan: string;
  items: EquipmentLabelItem[];
  createdAt: Date;
}

const PAGE = { width: 595.28, height: 841.89 };
const MARGIN = 28;
const COLUMNS = 2;
const ROWS = 8;
export const LABELS_PER_PAGE = COLUMNS * ROWS;
const CELL = {
  width: (PAGE.width - 2 * MARGIN) / COLUMNS,
  height: (PAGE.height - 2 * MARGIN) / ROWS,
};
const PADDING = 8;
const QR_SIZE = CELL.height - 2 * PADDING;
const INK = '#000000';
const MUTED = '#4a5259';
const CUT = '#9aa3ab';

type Doc = PDFKit.PDFDocument;

/**
 * The QR code as filled runs, its quiet zone included in `size`. Dark modules of a row
 * are joined into one rectangle: no hairline between them once printed.
 */
function qrCode(doc: Doc, text: string, x: number, y: number, size: number): void {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const quiet = 2;
  const unit = size / (modules.size + 2 * quiet);
  doc.save().fillColor(INK);
  for (let row = 0; row < modules.size; row += 1) {
    let column = 0;
    while (column < modules.size) {
      if (!modules.get(row, column)) {
        column += 1;
        continue;
      }
      const start = column;
      while (column < modules.size && modules.get(row, column)) column += 1;
      // A slight overlap with the next row closes the seams between rows as well.
      doc.rect(
        x + (start + quiet) * unit,
        y + (row + quiet) * unit,
        (column - start) * unit,
        unit + 0.05,
      );
    }
  }
  doc.fill().restore();
}

function label(
  doc: Doc,
  sheet: EquipmentLabelSheet,
  item: EquipmentLabelItem,
  x: number,
  y: number,
): void {
  doc
    .save()
    .dash(2, { space: 3 })
    .lineWidth(0.4)
    .strokeColor(CUT)
    .rect(x, y, CELL.width, CELL.height)
    .stroke()
    .undash()
    .restore();
  qrCode(doc, item.url, x + PADDING, y + PADDING, QR_SIZE);

  const left = x + PADDING + QR_SIZE + PADDING;
  const width = CELL.width - (left - x) - PADDING;
  let top = y + PADDING + 2;
  if (sheet.demo) {
    doc
      .font('bold')
      .fontSize(8)
      .fillColor(MUTED)
      .text(sheet.demo, left, top, { width, lineBreak: false });
    top += 11;
  }
  doc.font('bold').fontSize(14).fillColor(INK).text(item.number, left, top, {
    width,
    lineBreak: false,
    ellipsis: true,
  });
  top += 18;
  doc.font('regular').fontSize(9.5).fillColor(INK).text(item.name, left, top, {
    width,
    height: 36,
    ellipsis: true,
  });
  doc
    .font('regular')
    .fontSize(7.5)
    .fillColor(MUTED)
    .text(item.site, left, y + CELL.height - PADDING - 20, {
      width,
      lineBreak: false,
      ellipsis: true,
    })
    .text(sheet.scan, left, y + CELL.height - PADDING - 10, {
      width,
      lineBreak: false,
      ellipsis: true,
    });
}

/** Lays the labels out, in the order given, and returns the PDF file. */
export function renderEquipmentLabelSheet(sheet: EquipmentLabelSheet): Promise<Uint8Array> {
  const { regular, bold } = embeddedFonts();
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: 0, right: 0, bottom: 0, left: 0 },
    autoFirstPage: false,
    info: {
      Title: sheet.title,
      Creator: 'QHSE Manager',
      Producer: 'QHSE Manager',
      CreationDate: sheet.createdAt,
      ModDate: sheet.createdAt,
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

  sheet.items.forEach((item, index) => {
    const slot = index % LABELS_PER_PAGE;
    if (slot === 0) doc.addPage();
    const column = slot % COLUMNS;
    const row = Math.floor(slot / COLUMNS);
    label(doc, sheet, item, MARGIN + column * CELL.width, MARGIN + row * CELL.height);
  });
  doc.end();
  return done;
}
