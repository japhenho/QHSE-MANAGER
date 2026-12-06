import { describe, expect, it } from 'vitest';
import { createPersonSchema, personListQuerySchema, updatePersonSchema } from './people';

const SITE = '018f2b4e-7c1a-7000-8000-000000000001';
const COMPANY = '018f2b4e-7c1a-7000-8000-000000000002';

describe('person schemas', () => {
  it('normalises the staff number and trims names', () => {
    const parsed = createPersonSchema.parse({
      siteId: SITE,
      employerId: COMPANY,
      lastName: '  DÉMO Nom ',
      firstName: 'DÉMO Prénom',
      employeeNumber: ' mat-01/a ',
    });
    expect(parsed).toMatchObject({ lastName: 'DÉMO Nom', employeeNumber: 'MAT-01/A' });
  });

  it('refuses a staff number with spaces or symbols, and any field the server owns', () => {
    const base = { siteId: SITE, employerId: COMPANY, lastName: 'DÉMO', firstName: 'DÉMO' };
    expect(createPersonSchema.safeParse({ ...base, employeeNumber: 'MAT 01' }).success).toBe(false);
    expect(createPersonSchema.safeParse({ ...base, employeeNumber: 'MAT#01' }).success).toBe(false);
    expect(createPersonSchema.safeParse({ ...base, number: 'PER-0001' }).success).toBe(false);
    expect(createPersonSchema.safeParse({ ...base, lastName: '   ' }).success).toBe(false);
  });

  it('an update changes something, with the version read; null clears', () => {
    expect(updatePersonSchema.safeParse({ version: 1 }).success).toBe(false);
    expect(updatePersonSchema.parse({ version: 2, employeeNumber: null, userId: null })).toEqual({
      version: 2,
      employeeNumber: null,
      userId: null,
    });
  });

  it('the list shows active people sorted by name unless asked otherwise', () => {
    expect(personListQuerySchema.parse({})).toMatchObject({
      status: 'active',
      sort: 'lastName',
      order: 'asc',
      page: 1,
    });
  });
});
