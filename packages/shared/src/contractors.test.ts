import { describe, expect, it } from 'vitest';
import {
  contractorDocumentFileFieldsSchema,
  contractorDocumentState,
  contractorHoursEntrySchema,
  contractorQualificationBlockers,
  contractorStanding,
  createContractorSchema,
  type ContractorStandingInput,
} from './contractors';
import { permitTypeDefinitionSchema } from './permits';
import { PERMIT_ACTIVATION_CONDITIONS, PERMIT_ACTIVATION_REFUSALS } from './work-permits';

const doc = (
  validUntil: string | null | undefined,
  options: { required?: boolean; withdrawn?: boolean } = {},
): ContractorStandingInput['documents'][number] => ({
  required: options.required ?? true,
  withdrawn: options.withdrawn ?? false,
  current: validUntil === undefined ? null : { validUntil },
});

describe('contractorDocumentState', () => {
  it('is missing without a file and valid without an end', () => {
    expect(contractorDocumentState(null, '2027-01-10')).toBe('missing');
    expect(contractorDocumentState({ validUntil: null }, '2027-01-10')).toBe('valid');
  });

  it('holds on its last day, then expires', () => {
    expect(contractorDocumentState({ validUntil: '2027-01-10' }, '2027-01-10')).toBe('expiring');
    expect(contractorDocumentState({ validUntil: '2027-01-09' }, '2027-01-10')).toBe('expired');
  });

  it('is expiring within thirty days, valid beyond', () => {
    expect(contractorDocumentState({ validUntil: '2027-02-09' }, '2027-01-10')).toBe('expiring');
    expect(contractorDocumentState({ validUntil: '2027-02-10' }, '2027-01-10')).toBe('valid');
  });
});

describe('contractorStanding', () => {
  it('clears a qualified contractor whose required documents are valid', () => {
    const standing = contractorStanding(
      { status: 'QUALIFIED', documents: [doc('2027-06-30'), doc(null)] },
      '2027-01-10',
    );
    expect(standing).toEqual({ cleared: true, flags: [] });
  });

  it('flags a contractor not qualified, whatever its documents', () => {
    for (const status of ['PENDING', 'SUSPENDED', 'REJECTED'] as const) {
      expect(contractorStanding({ status, documents: [] }, '2027-01-10').flags).toEqual([
        'not_qualified',
      ]);
    }
  });

  it('flags a missing or expired required document, in a fixed order', () => {
    const standing = contractorStanding(
      { status: 'QUALIFIED', documents: [doc('2027-01-09'), doc(undefined)] },
      '2027-01-10',
    );
    expect(standing).toEqual({
      cleared: false,
      flags: ['document_missing', 'document_expired'],
    });
  });

  it('ignores optional and withdrawn documents', () => {
    const standing = contractorStanding(
      {
        status: 'QUALIFIED',
        documents: [doc(undefined, { required: false }), doc('2020-01-01', { withdrawn: true })],
      },
      '2027-01-10',
    );
    expect(standing.cleared).toBe(true);
  });

  it('gives what qualifying waits for, the status aside', () => {
    expect(contractorQualificationBlockers({ documents: [doc(undefined)] }, '2027-01-10')).toEqual([
      'document_missing',
    ]);
    expect(contractorQualificationBlockers({ documents: [] }, '2027-01-10')).toEqual([]);
  });
});

describe('contractor requests', () => {
  it('trims the name and defaults the activity', () => {
    expect(createContractorSchema.parse({ name: '  DÉMO Levage  ' })).toEqual({
      name: 'DÉMO Levage',
      activity: '',
    });
    expect(createContractorSchema.safeParse({ name: ' ' }).success).toBe(false);
  });

  it('takes a calendar day as the validity of a file', () => {
    expect(contractorDocumentFileFieldsSchema.safeParse({ validUntil: '2027-02-30' }).success).toBe(
      false,
    );
    expect(contractorDocumentFileFieldsSchema.parse({ validUntil: '2027-02-28' })).toEqual({
      validUntil: '2027-02-28',
    });
  });

  it('takes whole hours of a month', () => {
    const entry = {
      siteId: '0190a000-0000-7000-8000-000000000001',
      contractorId: '0190a000-0000-7000-8000-000000000002',
      period: '2027-01',
      hours: 120,
      version: null,
    };
    expect(contractorHoursEntrySchema.safeParse(entry).success).toBe(true);
    expect(contractorHoursEntrySchema.safeParse({ ...entry, hours: 1.5 }).success).toBe(false);
    expect(contractorHoursEntrySchema.safeParse({ ...entry, period: '2027-13' }).success).toBe(
      false,
    );
  });
});

describe('permit types and contractors', () => {
  it('reads a version written before P3-12 as not asking for cleared contractors', () => {
    const definition = permitTypeDefinitionSchema.parse({
      maxDurationHours: 8,
      extensions: { maxCount: 0, maxHours: null },
      approvals: { steps: [], separationOfDuties: true },
      qualificationTypeIds: [],
      taskAnalysisRequired: false,
      checklistTemplateId: null,
      lockoutRequired: false,
    });
    expect(definition.contractorsClearedRequired).toBe(false);
  });

  it('has a refusal for the contractor condition', () => {
    expect(PERMIT_ACTIVATION_CONDITIONS).toContain('contractors_cleared');
    expect(PERMIT_ACTIVATION_REFUSALS.contractors_cleared).toBe('contractor_not_cleared');
  });
});
