import type { PermitHistoryEntry, PermitView } from '@qhse/shared';
import { fill } from '../pdf/pdf-labels.js';
import { historySection, type PdfAuthorship, type PdfContext, pdfFrame } from '../pdf/pdf.js';
import type { RecordPdf } from '../pdf/record-pdf.js';

/** The permit record (lot P3-06): the permit, its people, its approvals, its history. */
export function permitPdf(
  view: PermitView,
  history: readonly PermitHistoryEntry[],
  context: PdfContext,
  generation: { now: Date; authorship: PdfAuthorship },
): RecordPdf {
  const words = context.labels.permit;
  const zone = view.site.timeZone;
  const person = (value: { number: string; name: string } | null) =>
    value ? `${value.name} (${value.number})` : null;
  const typeTitle = view.type.title[context.locale] || view.type.code;
  return pdfFrame(
    'permit',
    context,
    {
      number: view.number,
      subject: `${view.type.code} — ${typeTitle}`,
      status: words.statuses[view.status],
      timeZone: zone,
      ...generation,
    },
    [
      {
        heading: words.permit,
        blocks: [
          {
            kind: 'fields',
            fields: [
              {
                label: words.type,
                value:
                  view.type.versionNumber === null
                    ? `${view.type.code} — ${typeTitle}`
                    : `${view.type.code} — ${typeTitle}, ${fill(words.typeVersion, { number: view.type.versionNumber })}`,
              },
              { label: words.company, value: view.site.companyName },
              { label: words.site, value: view.site.name },
              { label: words.location, value: view.location },
              { label: words.startsAt, value: context.instant(view.startsAt, zone) },
              { label: words.endsAt, value: context.instant(view.endsAt, zone) },
              { label: words.extensions, value: String(view.extensionCount) },
              { label: words.responsible, value: person(view.responsible) },
              {
                label: words.workers,
                value: view.workers.map((worker) => person(worker)).join(', ') || null,
              },
              {
                label: words.taskAnalysis,
                value: view.taskAnalysis
                  ? `${view.taskAnalysis.number} — ${view.taskAnalysis.title}`
                  : null,
              },
              { label: words.inspection, value: view.inspection?.number ?? null },
              { label: words.requestedBy, value: view.createdBy.email },
              { label: words.createdAt, value: context.instant(view.createdAt, zone) },
            ],
          },
          { kind: 'fields', fields: [{ label: words.description, value: view.description }] },
        ],
      },
      {
        heading: words.approvals,
        blocks: [
          {
            kind: 'fields',
            fields:
              view.approvals.length === 0
                ? [{ label: words.approvals, value: words.noApproval }]
                : view.approvals.map((approval) => ({
                    label: fill(words.step, { number: approval.stepNumber }),
                    value: `${approval.approver.email} — ${context.instant(approval.approvedAt, zone) ?? ''}`,
                  })),
          },
        ],
      },
      {
        heading: words.follow,
        blocks: [
          {
            kind: 'fields',
            fields: [
              { label: words.submittedAt, value: context.instant(view.submittedAt, zone) },
              { label: words.approvedAt, value: context.instant(view.approvedAt, zone) },
              { label: words.activatedAt, value: context.instant(view.activatedAt, zone) },
              { label: words.completedAt, value: context.instant(view.completedAt, zone) },
              { label: words.closedAt, value: context.instant(view.closedAt, zone) },
            ],
          },
        ],
      },
      historySection(context, words.history, words.statuses, history, zone),
    ],
  );
}
