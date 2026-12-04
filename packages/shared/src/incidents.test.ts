import { describe, expect, it } from 'vitest';
import {
  incidentAttachmentFieldsSchema,
  createIncidentSchema,
  incidentListQuerySchema,
  incidentQualificationSchema,
  incidentTransitionSchema,
  missingIncidentFields,
  updateIncidentSchema,
} from './incidents';

const SITE = '0193a000-0000-7000-8000-000000000001';

describe('incident schemas', () => {
  it('accepts a draft holding nothing but its site', () => {
    expect(createIncidentSchema.parse({ siteId: SITE })).toEqual({ siteId: SITE });
  });

  it('trims the text, and refuses an unknown field such as the status or the number', () => {
    expect(createIncidentSchema.parse({ siteId: SITE, title: '  Chute  ' }).title).toBe('Chute');
    for (const field of [{ status: 'SUBMITTED' }, { number: 'INC-0001' }, { reportedBy: SITE }]) {
      expect(createIncidentSchema.safeParse({ siteId: SITE, ...field }).success).toBe(false);
      expect(updateIncidentSchema.safeParse({ version: 1, ...field }).success).toBe(false);
    }
  });

  it('takes the date as read on the site clocks, without offset', () => {
    expect(
      createIncidentSchema.safeParse({ siteId: SITE, occurredAtLocal: '2026-12-04T10:30' }).success,
    ).toBe(true);
    for (const value of ['2026-12-04T10:30:00Z', '2026-12-04T10:30+01:00', '04/12/2026']) {
      expect(createIncidentSchema.safeParse({ siteId: SITE, occurredAtLocal: value }).success).toBe(
        false,
      );
    }
  });

  it('lets a draft field be emptied with null, and refuses an empty change', () => {
    expect(updateIncidentSchema.parse({ version: 2, title: null })).toEqual({
      version: 2,
      title: null,
    });
    expect(updateIncidentSchema.safeParse({ version: 2 }).success).toBe(false);
  });

  it('knows only the actions of the state machine', () => {
    expect(incidentTransitionSchema.safeParse({ action: 'submit', version: 1 }).success).toBe(true);
    expect(
      incidentTransitionSchema.safeParse({ action: 'reopen', version: 1, reason: ' Erreur ' }).data,
    ).toEqual({ action: 'reopen', version: 1, reason: 'Erreur' });
    expect(incidentTransitionSchema.safeParse({ action: 'delete', version: 1 }).success).toBe(
      false,
    );
    expect(
      incidentTransitionSchema.safeParse({ action: 'reject', version: 1, reason: '   ' }).success,
    ).toBe(false);
  });

  it('takes a complete qualification, with the version, and nothing else', () => {
    const qualification = {
      version: 3,
      eventTypeId: SITE,
      actualSeverityId: SITE,
      potentialSeverityId: SITE,
    };
    expect(incidentQualificationSchema.safeParse(qualification).success).toBe(true);
    expect(
      incidentQualificationSchema.safeParse({ ...qualification, potentialSeverityId: undefined })
        .success,
    ).toBe(false);
    expect(
      incidentQualificationSchema.safeParse({ ...qualification, status: 'CLOSED' }).success,
    ).toBe(false);
  });

  it('lists the newest first by default, and reads `mine` as a boolean', () => {
    expect(incidentListQuerySchema.parse({ mine: 'true' })).toMatchObject({
      mine: true,
      sort: 'createdAt',
      order: 'desc',
    });
  });

  it('says which required fields are still empty', () => {
    expect(
      missingIncidentFields({
        occurredAtLocal: '2026-12-04T10:30',
        eventTypeId: null,
        severityId: SITE,
        title: 'Chute',
        description: null,
      }),
    ).toEqual(['eventTypeId', 'description']);
  });
});

describe('incident attachment fields (P2-04)', () => {
  it('reads the multipart strings, drops an empty caption, bounds the original weight', () => {
    expect(incidentAttachmentFieldsSchema.parse({ caption: '  ', originalSize: '2048' })).toEqual({
      caption: undefined,
      originalSize: 2048,
    });
    expect(incidentAttachmentFieldsSchema.parse({ caption: ' Vue du raccord ' })).toEqual({
      caption: 'Vue du raccord',
    });
    for (const originalSize of ['0', '-1', '1.5', 'abc', String(2 ** 31)]) {
      expect(incidentAttachmentFieldsSchema.safeParse({ originalSize }).success).toBe(false);
    }
    expect(incidentAttachmentFieldsSchema.safeParse({ caption: 'x'.repeat(201) }).success).toBe(
      false,
    );
    expect(incidentAttachmentFieldsSchema.safeParse({ status: 'CLOSED' }).success).toBe(false);
  });
});
