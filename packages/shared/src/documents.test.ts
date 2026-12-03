import { describe, expect, it } from 'vitest';
import {
  addDocumentVersionFieldsSchema,
  createDocumentSchema,
  DOCUMENT_NUMBER_DEFAULTS,
  DOCUMENT_TYPES,
  documentListQuerySchema,
} from './documents';

const COMPANY = '0193a000-0000-7000-8000-000000000001';

describe('document schemas', () => {
  it('trims the title and accepts an optional site', () => {
    expect(
      createDocumentSchema.parse({
        type: 'PROCEDURE',
        title: '  Consignation ',
        companyId: COMPANY,
      }),
    ).toEqual({ type: 'PROCEDURE', title: 'Consignation', companyId: COMPANY });
  });

  it.each([
    { type: 'MEMO', title: 'Valid', companyId: COMPANY },
    { type: 'FORM', title: 'x', companyId: COMPANY },
    { type: 'FORM', title: 'Valid', companyId: 'not-a-uuid' },
    // The number is attributed by the server only.
    { type: 'FORM', title: 'Valid', companyId: COMPANY, number: 'FOR-0001' },
  ])('refuses %j', (input) => {
    expect(createDocumentSchema.safeParse(input).success).toBe(false);
  });

  it('reads the multipart fields of a version: version as a number, note optional', () => {
    expect(addDocumentVersionFieldsSchema.parse({ version: '3' })).toEqual({ version: 3 });
    expect(addDocumentVersionFieldsSchema.safeParse({ version: '0' }).success).toBe(false);
    expect(
      addDocumentVersionFieldsSchema.safeParse({ version: '1', changeNote: 'x'.repeat(501) })
        .success,
    ).toBe(false);
  });

  it('lists active documents by number by default, within the page limit', () => {
    expect(documentListQuerySchema.parse({})).toMatchObject({
      status: 'active',
      sort: 'number',
      order: 'asc',
    });
    expect(documentListQuerySchema.safeParse({ pageSize: '500' }).success).toBe(false);
  });

  it('gives every type a distinct prefix', () => {
    const prefixes = DOCUMENT_TYPES.map((type) => DOCUMENT_NUMBER_DEFAULTS[type].prefix);
    expect(new Set(prefixes).size).toBe(DOCUMENT_TYPES.length);
  });
});
