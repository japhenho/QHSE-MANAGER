import { describe, expect, it } from 'vitest';
import {
  addDocumentRecipientsSchema,
  addDocumentVersionFieldsSchema,
  DOCUMENT_ACTIONS_REQUIRING_REASON,
  DOCUMENT_RECIPIENTS_MAX_PER_REQUEST,
  DOCUMENT_REVIEW_INTERVAL_MAX_MONTHS,
  DOCUMENT_WORKING_STATUSES,
  documentReviewDueOn,
  documentVersionTransitionSchema,
  isDocumentReviewDue,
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

describe('document circuit (lot P3-13)', () => {
  const REVIEWER = '0193a000-0000-7000-8000-0000000000a1';
  const APPROVER = '0193a000-0000-7000-8000-0000000000a2';

  it('a submission names a reviewer and a distinct approver', () => {
    expect(
      documentVersionTransitionSchema.safeParse({ action: 'submit', version: 1 }).success,
    ).toBe(false);
    expect(
      documentVersionTransitionSchema.safeParse({
        action: 'submit',
        version: 1,
        reviewerId: REVIEWER,
        approverId: REVIEWER,
      }).success,
    ).toBe(false);
    expect(
      documentVersionTransitionSchema.parse({
        action: 'submit',
        version: 1,
        reviewerId: REVIEWER,
        approverId: APPROVER,
        reviewIntervalMonths: 24,
      }),
    ).toMatchObject({ reviewIntervalMonths: 24 });
  });

  it('only a submission names people; the interval stays within bounds', () => {
    expect(
      documentVersionTransitionSchema.safeParse({
        action: 'review',
        version: 1,
        reviewerId: REVIEWER,
      }).success,
    ).toBe(false);
    expect(
      documentVersionTransitionSchema.safeParse({
        action: 'submit',
        version: 1,
        reviewerId: REVIEWER,
        approverId: APPROVER,
        reviewIntervalMonths: DOCUMENT_REVIEW_INTERVAL_MAX_MONTHS + 1,
      }).success,
    ).toBe(false);
  });

  it('a reason, when given, is trimmed and not empty', () => {
    expect(
      documentVersionTransitionSchema.safeParse({ action: 'return', version: 2, reason: '  ' })
        .success,
    ).toBe(false);
    expect(
      documentVersionTransitionSchema.parse({ action: 'return', version: 2, reason: ' Ajouter ' }),
    ).toMatchObject({ reason: 'Ajouter' });
  });

  it('the review falls due months after the publication, at the end of a short month', () => {
    expect(documentReviewDueOn('2026-01-31', 1)).toBe('2026-02-28');
    expect(documentReviewDueOn('2026-03-15', 24)).toBe('2028-03-15');
    expect(documentReviewDueOn('2026-03-15', null)).toBeNull();
    expect(isDocumentReviewDue('2026-03-15', '2026-03-14')).toBe(false);
    expect(isDocumentReviewDue('2026-03-15', '2026-03-15')).toBe(true);
    expect(isDocumentReviewDue(null, '2099-01-01')).toBe(false);
  });

  it('the working statuses are those before publication or abandonment', () => {
    expect(DOCUMENT_WORKING_STATUSES).toEqual(['DRAFT', 'IN_REVIEW', 'IN_APPROVAL']);
    expect(DOCUMENT_ACTIONS_REQUIRING_REASON).toEqual(['return', 'abandon']);
  });

  it('recipients come by batches of at most a hundred', () => {
    expect(addDocumentRecipientsSchema.safeParse({ userIds: [] }).success).toBe(false);
    expect(
      addDocumentRecipientsSchema.safeParse({
        userIds: Array.from({ length: DOCUMENT_RECIPIENTS_MAX_PER_REQUEST + 1 }, () => REVIEWER),
      }).success,
    ).toBe(false);
  });

  it('the list filters default to everything', () => {
    expect(documentListQuerySchema.parse({})).toMatchObject({ workflow: 'all', review: 'all' });
    expect(documentListQuerySchema.parse({ review: 'due' })).toMatchObject({ review: 'due' });
  });
});
