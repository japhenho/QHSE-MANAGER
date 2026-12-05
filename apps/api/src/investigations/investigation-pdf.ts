import type { InvestigationHistoryEntry, InvestigationView } from '@qhse/shared';
import { historySection, type PdfAuthorship, type PdfContext, pdfFrame } from '../pdf/pdf.js';
import type { RecordPdf } from '../pdf/record-pdf.js';

/** The investigation report (lot P2-16): incident, team, timeline, causes, approval. */
export function investigationPdf(
  view: InvestigationView,
  history: readonly InvestigationHistoryEntry[],
  context: PdfContext,
  generation: { now: Date; authorship: PdfAuthorship },
): RecordPdf {
  const words = context.labels.investigation;
  const incident = view.incident;
  const zone = incident.siteTimeZone;
  return pdfFrame(
    'investigation',
    context,
    {
      number: view.number,
      subject: incident.title,
      status: words.statuses[view.status],
      timeZone: zone,
      ...generation,
    },
    [
      {
        heading: words.incident,
        blocks: [
          {
            kind: 'fields',
            fields: [
              {
                label: words.incidentNumber,
                value: `${incident.number} — ${context.lists.incidentStatuses[incident.status]}`,
              },
              { label: words.site, value: incident.siteName },
              { label: words.occurredAt, value: context.instant(incident.occurredAt, zone) },
              { label: words.incidentTitle, value: incident.title },
              { label: words.description, value: incident.description },
            ],
          },
        ],
      },
      {
        heading: words.team,
        blocks: [
          {
            kind: 'fields',
            fields: [
              { label: words.lead, value: view.lead.email },
              {
                label: words.members,
                value:
                  view.members.length > 0
                    ? view.members.map((member) => member.email).join(', ')
                    : context.labels.frame.none,
              },
            ],
          },
        ],
      },
      {
        heading: words.timeline,
        blocks: [
          {
            kind: 'entries',
            entries: view.timeline.map((entry) => ({
              heading: context.instant(entry.at, zone) ?? '',
              lines: [entry.text],
            })),
          },
        ],
      },
      { heading: words.immediateCauses, blocks: [{ kind: 'list', items: view.immediateCauses }] },
      { heading: words.rootCauses, blocks: [{ kind: 'list', items: view.rootCauses }] },
      { heading: words.conclusions, blocks: [{ kind: 'text', text: view.conclusions }] },
      {
        heading: words.approval,
        blocks: [
          {
            kind: 'fields',
            fields: [
              { label: words.submittedAt, value: context.instant(view.submittedAt, zone) },
              {
                label: words.approvedAt,
                value: context.instant(view.approvedAt, zone) ?? words.notApproved,
              },
              { label: words.approvedBy, value: view.approvedBy?.email ?? null },
            ],
          },
        ],
      },
      historySection(context, words.history, words.statuses, history, zone),
    ],
  );
}
