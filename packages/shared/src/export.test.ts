import { describe, expect, it } from 'vitest';
import {
  EXPORT_COLUMNS,
  EXPORT_LABELS,
  type ExportList,
  exportParamsSchema,
  neutralizeCell,
} from './export';
import { SUPPORTED_LOCALES } from './locales';

describe('exports', () => {
  it('names every column of every list in every language, and nothing else', () => {
    for (const locale of SUPPORTED_LOCALES) {
      for (const list of Object.keys(EXPORT_COLUMNS) as ExportList[]) {
        const headers = EXPORT_LABELS[locale].headers[list];
        expect(Object.keys(headers).sort()).toEqual([...EXPORT_COLUMNS[list]].sort());
        for (const header of Object.values(headers)) expect(header.trim()).not.toBe('');
      }
    }
  });

  it('needs a format, and writes in French unless asked otherwise', () => {
    expect(exportParamsSchema.safeParse({}).success).toBe(false);
    expect(exportParamsSchema.safeParse({ format: 'pdf' }).success).toBe(false);
    expect(exportParamsSchema.parse({ format: 'csv', page: '3' })).toEqual({
      format: 'csv',
      locale: 'fr',
    });
    expect(exportParamsSchema.parse({ format: 'xlsx', locale: 'en' }).locale).toBe('en');
    expect(exportParamsSchema.safeParse({ format: 'csv', locale: 'de' }).success).toBe(false);
  });

  it.each([
    ['=HYPERLINK("http://x")', '\'=HYPERLINK("http://x")'],
    ['+33 6', "'+33 6"],
    ['-1+1', "'-1+1"],
    ['@SUM(A1)', "'@SUM(A1)"],
    ['\t=1', "'\t=1"],
    ['\r=1', "'\r=1"],
  ])('neutralizes a would-be formula: %j', (value, expected) => {
    expect(neutralizeCell(value)).toBe(expected);
  });

  it.each(['DÉMO Fuite', 'a=b', '2026-12-05', ' =1', ''])('leaves ordinary text: %j', (value) => {
    expect(neutralizeCell(value)).toBe(value);
  });
});
