import { neutralizeCell } from '@qhse/shared';
import { strToU8, zipSync } from 'fflate';

/** A cell: text, a whole or decimal number, or empty. */
export type Cell = string | number | null;

/** What an export file holds: one header row, then the rows, all of the same width. */
export interface Table {
  /** Name of the worksheet (XLSX); at most 31 characters, as spreadsheets require. */
  sheet: string;
  headers: readonly string[];
  rows: readonly (readonly Cell[])[];
}

/** UTF-8 byte order mark: spreadsheets then read accented letters right. */
const BOM = '\uFEFF';
/**
 * Field separator of the CSV files. The semicolon is what spreadsheets set to French
 * read by default (the comma being the decimal separator there).
 */
export const CSV_SEPARATOR = ';';

function csvField(cell: Cell): string {
  if (cell === null) return '';
  const text = typeof cell === 'number' ? String(cell) : neutralizeCell(cell);
  return /[";\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** RFC 4180 CSV (CRLF line ends, quoted where needed), semicolon-separated, with a BOM. */
export function writeCsv(table: Table): Uint8Array {
  const lines = [table.headers, ...table.rows].map((row) =>
    row.map((cell) => csvField(cell)).join(CSV_SEPARATOR),
  );
  return strToU8(`${BOM}${lines.join('\r\n')}\r\n`);
}

// ---------------------------------------------------------------- XLSX

/** Characters XML 1.0 refuses, even escaped: dropped from the cells. */
// eslint-disable-next-line no-control-regex
const XML_INVALID = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

function xml(text: string): string {
  return text
    .replace(XML_INVALID, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/** `A`, `B`, … `Z`, `AA`, … for a 0-based column. */
export function columnName(index: number): string {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}

function xlsxCell(cell: Cell, reference: string, header: boolean): string {
  const style = header ? ' s="1"' : '';
  if (cell === null) return '';
  if (typeof cell === 'number') return `<c r="${reference}"${style}><v>${String(cell)}</v></c>`;
  // Inline text: never evaluated, and neutralized all the same if copied elsewhere.
  return `<c r="${reference}"${style} t="inlineStr"><is><t xml:space="preserve">${xml(neutralizeCell(cell))}</t></is></c>`;
}

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE_RELS = 'http://schemas.openxmlformats.org/package/2006/relationships';

function worksheet(table: Table): string {
  const rows = [table.headers, ...table.rows].map((row, r) => {
    const cells = row.map((cell, c) => xlsxCell(cell, `${columnName(c)}${String(r + 1)}`, r === 0));
    return `<row r="${String(r + 1)}">${cells.join('')}</row>`;
  });
  // The header row stays in view while scrolling.
  return (
    `${XML_HEAD}<worksheet xmlns="${MAIN}">` +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" ' +
    'activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    `<sheetData>${rows.join('')}</sheetData></worksheet>`
  );
}

/**
 * Office Open XML workbook of one worksheet, written by hand: the minimal parts a
 * spreadsheet needs (content types, relationships, workbook, styles, sheet), zipped.
 */
export function writeXlsx(table: Table): Uint8Array {
  const sheet = xml(table.sheet.slice(0, 31));
  const parts: Record<string, string> = {
    '[Content_Types].xml':
      `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      '</Types>',
    '_rels/.rels':
      `${XML_HEAD}<Relationships xmlns="${PACKAGE_RELS}">` +
      `<Relationship Id="rId1" Type="${RELS}/officeDocument" Target="xl/workbook.xml"/>` +
      '</Relationships>',
    'xl/workbook.xml':
      `${XML_HEAD}<workbook xmlns="${MAIN}" xmlns:r="${RELS}">` +
      `<sheets><sheet name="${sheet}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels':
      `${XML_HEAD}<Relationships xmlns="${PACKAGE_RELS}">` +
      `<Relationship Id="rId1" Type="${RELS}/worksheet" Target="worksheets/sheet1.xml"/>` +
      `<Relationship Id="rId2" Type="${RELS}/styles" Target="styles.xml"/>` +
      '</Relationships>',
    // Style 0: default; style 1: bold (the header row).
    'xl/styles.xml':
      `${XML_HEAD}<styleSheet xmlns="${MAIN}">` +
      '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font>' +
      '<font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
      '<fills count="2"><fill><patternFill patternType="none"/></fill>' +
      '<fill><patternFill patternType="gray125"/></fill></fills>' +
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
      '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>' +
      '</styleSheet>',
    'xl/worksheets/sheet1.xml': worksheet(table),
  };
  return zipSync(
    Object.fromEntries(Object.entries(parts).map(([name, content]) => [name, strToU8(content)])),
    { level: 6, mtime: new Date('2026-01-01T00:00:00Z') },
  );
}
