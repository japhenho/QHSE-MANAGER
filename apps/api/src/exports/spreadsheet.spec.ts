import { describe, expect, it } from '@jest/globals';
import { strFromU8, unzipSync } from 'fflate';
import { columnName, CSV_SEPARATOR, type Table, writeCsv, writeXlsx } from './spreadsheet.js';

const TABLE: Table = {
  sheet: 'incidents',
  headers: ['Numéro', 'Titre', 'Constats'],
  rows: [
    ['INC-0001', 'DÉMO Fuite; "bras" de chargement\nsuite', 2],
    ['INC-0002', '=HYPERLINK("http://example.test")', null],
    ['INC-0003', '<b>DÉMO</b> & co', 0],
  ],
};

describe('CSV', () => {
  const bytes = writeCsv(TABLE);
  // Decoding drops the byte order mark: it is read from the bytes.
  const text = strFromU8(bytes);

  it('starts with a byte order mark, separates with semicolons, ends lines with CRLF', () => {
    expect(CSV_SEPARATOR).toBe(';');
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(text.startsWith('Numéro;Titre;Constats\r\n')).toBe(true);
    expect(text.endsWith('\r\n')).toBe(true);
  });

  it('quotes what holds a separator, a quote or a line break, doubling the quotes', () => {
    expect(text).toContain('INC-0001;"DÉMO Fuite; ""bras"" de chargement\nsuite";2\r\n');
  });

  it('neutralizes a would-be formula, and leaves an empty cell empty', () => {
    expect(text).toContain('INC-0002;"\'=HYPERLINK(""http://example.test"")";\r\n');
  });
});

describe('XLSX', () => {
  const parts = unzipSync(writeXlsx(TABLE));
  const read = (name: string) => strFromU8(parts[name] ?? new Uint8Array());

  it('holds the parts a spreadsheet needs', () => {
    expect(Object.keys(parts).sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/workbook.xml',
      'xl/worksheets/sheet1.xml',
    ]);
    expect(read('xl/workbook.xml')).toContain('<sheet name="incidents" sheetId="1" r:id="rId1"/>');
  });

  it('writes text inline (never a formula), numbers as numbers, the header in bold', () => {
    const sheet = read('xl/worksheets/sheet1.xml');
    expect(sheet).not.toContain('<f>');
    expect(sheet).toContain(
      '<c r="A1" s="1" t="inlineStr"><is><t xml:space="preserve">Numéro</t></is></c>',
    );
    expect(sheet).toContain('<c r="C2"><v>2</v></c>');
    expect(sheet).toContain(
      '<t xml:space="preserve">\'=HYPERLINK(&quot;http://example.test&quot;)</t>',
    );
    expect(sheet).toContain('&lt;b&gt;DÉMO&lt;/b&gt; &amp; co');
    // The empty cell of row 3 is absent.
    expect(sheet).not.toContain('r="C3"');
    expect(sheet).toContain('state="frozen"');
  });

  it('drops the characters XML cannot hold', () => {
    const sheet = strFromU8(
      unzipSync(writeXlsx({ sheet: 's', headers: ['a\u0001b'], rows: [] }))[
        'xl/worksheets/sheet1.xml'
      ] ?? new Uint8Array(),
    );
    expect(sheet).toContain('>ab</t>');
  });

  it('names the columns like a spreadsheet', () => {
    expect([0, 1, 25, 26, 27, 51, 52, 701, 702].map(columnName)).toEqual([
      'A',
      'B',
      'Z',
      'AA',
      'AB',
      'AZ',
      'BA',
      'ZZ',
      'AAA',
    ]);
  });
});
