import type { TrainingSessionView } from '@qhse/shared';
import { fill } from '../pdf/pdf-labels.js';
import { labelOf, type PdfAuthorship, type PdfContext, pdfFrame } from '../pdf/pdf.js';
import type { RecordPdf } from '../pdf/record-pdf.js';
import type { PersonPlacement } from '../people/people.service.js';
import type { DeliveredQualification } from '../qualifications/qualifications.service.js';

/**
 * The attestation of a participant who passed a validated session (lot P3-03): who,
 * which course, when, where, by whom, and the qualification delivered, as recorded.
 */
export function trainingAttestationPdf(
  view: TrainingSessionView,
  person: PersonPlacement,
  qualification: DeliveredQualification | null,
  context: PdfContext,
  generation: { now: Date; authorship: PdfAuthorship },
): RecordPdf {
  const words = context.labels.trainingAttestation;
  const zone = view.site.timeZone;
  const course = labelOf(view.course, context) ?? view.course.code;
  const name = `${person.firstName} ${person.lastName}`;
  return pdfFrame(
    'trainingAttestation',
    context,
    {
      number: view.number,
      subject: course,
      status: words.statuses[view.status],
      timeZone: zone,
      ...generation,
    },
    [
      {
        heading: words.attestation,
        blocks: [
          { kind: 'text', text: fill(words.statement, { name, course }) },
          {
            kind: 'fields',
            fields: [
              { label: words.person, value: name },
              { label: words.personNumber, value: person.number },
              { label: words.course, value: course },
              { label: words.courseCode, value: view.course.code },
              { label: words.site, value: `${view.site.companyName} — ${view.site.name}` },
              {
                label: words.period,
                value: fill(words.periodValue, {
                  from: context.day(view.startsOn) ?? '',
                  to: context.day(view.endsOn) ?? '',
                }),
              },
              { label: words.trainer, value: view.trainer },
              { label: words.result, value: words.passed },
            ],
          },
        ],
      },
      ...(qualification
        ? [
            {
              heading: words.qualification,
              blocks: [
                {
                  kind: 'fields' as const,
                  fields: [
                    {
                      label: words.qualification,
                      value: fill(words.qualificationValue, {
                        type: labelOf(qualification.type, context) ?? qualification.type.code,
                        from: context.day(qualification.obtainedOn) ?? '',
                      }),
                    },
                    {
                      label: words.expiresOn,
                      value: context.day(qualification.expiresOn) ?? words.noExpiry,
                    },
                  ],
                },
              ],
            },
          ]
        : []),
      {
        heading: words.validation,
        blocks: [
          {
            kind: 'fields',
            fields: [
              { label: words.validatedAt, value: context.instant(view.validatedAt, zone) },
              { label: words.validatedBy, value: view.validatedBy?.email ?? null },
            ],
          },
        ],
      },
    ],
  );
}
