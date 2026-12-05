import type { CapaHistoryEntry, CapaView } from '@qhse/shared';
import { historySection, type PdfAuthorship, type PdfContext, pdfFrame } from '../pdf/pdf.js';
import type { RecordPdf } from '../pdf/record-pdf.js';

/** The action record (lot P2-16): the action, its origin, its follow-up, its history. */
export function capaPdf(
  view: CapaView,
  history: readonly CapaHistoryEntry[],
  context: PdfContext,
  generation: { now: Date; authorship: PdfAuthorship },
): RecordPdf {
  const words = context.labels.capa;
  const lists = context.lists;
  const zone = view.siteTimeZone;
  return pdfFrame(
    'capa',
    context,
    {
      number: view.number,
      subject: view.title,
      status: lists.capaStatuses[view.status],
      timeZone: zone,
      ...generation,
    },
    [
      {
        heading: words.action,
        blocks: [
          {
            kind: 'fields',
            fields: [
              { label: words.type, value: lists.capaTypes[view.type] },
              { label: words.priority, value: lists.capaPriorities[view.priority] },
              { label: words.title, value: view.title },
              { label: words.company, value: view.companyName },
              { label: words.site, value: view.siteName },
              {
                label: words.source,
                value: view.source
                  ? `${words.sourceTypes[view.source.type]} ${view.source.reference}`
                  : words.standalone,
              },
              { label: words.owner, value: view.owner.email },
              { label: words.dueDate, value: context.day(view.dueDate) },
              { label: words.overdue, value: context.yesNo(view.overdue) },
              { label: words.createdBy, value: view.createdBy.email },
              { label: words.createdAt, value: context.instant(view.createdAt, zone) },
            ],
          },
          { kind: 'fields', fields: [{ label: words.description, value: view.description }] },
        ],
      },
      {
        heading: words.follow,
        blocks: [
          {
            kind: 'fields',
            fields: [
              { label: words.startedAt, value: context.instant(view.startedAt, zone) },
              { label: words.completedAt, value: context.instant(view.completedAt, zone) },
              {
                label: words.verification,
                value: view.verification
                  ? `${context.instant(view.verification.at, zone) ?? ''} — ${words.verifiedBy} ${view.verification.by.email}`
                  : null,
              },
              { label: words.closedAt, value: context.instant(view.closedAt, zone) },
              { label: words.evidence, value: String(view.evidenceCount) },
              {
                label: words.evidenceRequired,
                value: context.yesNo(view.requirements.evidence),
              },
              {
                label: words.verificationRequired,
                value: context.yesNo(view.requirements.verification),
              },
            ],
          },
        ],
      },
      historySection(context, words.history, lists.capaStatuses, history, zone),
    ],
  );
}
