import type { IncidentHistoryEntry, IncidentView } from '@qhse/shared';
import {
  historySection,
  labelOf,
  type PdfAuthorship,
  type PdfContext,
  pdfFrame,
} from '../pdf/pdf.js';
import type { RecordPdf } from '../pdf/record-pdf.js';

/** The incident record (lot P2-16): declaration, qualification, investigation, history. */
export function incidentPdf(
  view: IncidentView,
  history: readonly IncidentHistoryEntry[],
  context: PdfContext,
  generation: { now: Date; authorship: PdfAuthorship },
): RecordPdf {
  const words = context.labels.incident;
  const zone = view.siteTimeZone;
  const qualification = view.qualification;
  return pdfFrame(
    'incident',
    context,
    {
      number: view.number,
      subject: view.title,
      status: context.lists.incidentStatuses[view.status],
      timeZone: zone,
      ...generation,
    },
    [
      {
        heading: words.declaration,
        blocks: [
          {
            kind: 'fields',
            fields: [
              { label: words.company, value: view.companyName },
              { label: words.site, value: view.siteName },
              { label: words.occurredAt, value: context.instant(view.occurredAt, zone) },
              { label: words.eventType, value: labelOf(view.eventType, context) },
              { label: words.severity, value: labelOf(view.severity, context) },
              { label: words.title, value: view.title },
              { label: words.location, value: view.locationDetail },
              { label: words.reportedBy, value: view.reportedBy.email },
              { label: words.submittedAt, value: context.instant(view.submittedAt, zone) },
            ],
          },
          { kind: 'fields', fields: [{ label: words.description, value: view.description }] },
        ],
      },
      {
        heading: words.qualification,
        blocks: qualification
          ? [
              {
                kind: 'fields',
                fields: [
                  { label: words.confirmedType, value: labelOf(qualification.eventType, context) },
                  {
                    label: words.actualSeverity,
                    value: labelOf(qualification.actualSeverity, context),
                  },
                  {
                    label: words.potentialSeverity,
                    value: labelOf(qualification.potentialSeverity, context),
                  },
                  { label: words.qualifiedBy, value: qualification.qualifiedBy.email },
                  {
                    label: words.qualifiedAt,
                    value: context.instant(qualification.qualifiedAt, zone),
                  },
                ],
              },
            ]
          : [{ kind: 'text', text: words.notQualified }],
      },
      {
        heading: words.investigation,
        blocks: [
          {
            kind: 'text',
            text: view.investigation
              ? `${view.investigation.number} — ${context.labels.investigation.statuses[view.investigation.status]}`
              : words.noInvestigation,
          },
        ],
      },
      historySection(context, words.history, context.lists.incidentStatuses, history, zone),
    ],
  );
}
