import {
  AUDIT_FINDING_CLASSES,
  type AuditFindingView,
  type AuditHistoryEntry,
  type AuditView,
} from '@qhse/shared';
import { fill } from '../pdf/pdf-labels.js';
import { historySection, type PdfAuthorship, type PdfContext, pdfFrame } from '../pdf/pdf.js';
import type { RecordPdf } from '../pdf/record-pdf.js';

/**
 * The audit report (lot P3-09): the plan, the team, a summary of the findings by class,
 * each finding (withdrawn ones marked), the conclusion and the history.
 */
export function auditPdf(
  view: AuditView,
  history: readonly AuditHistoryEntry[],
  context: PdfContext,
  generation: { now: Date; authorship: PdfAuthorship },
): RecordPdf {
  const words = context.labels.audit;
  const zone = view.site.timeZone;
  const gridTitle = view.template.title[context.locale] || view.template.number;
  const findingValue = (finding: AuditFindingView) =>
    [
      words.classes[finding.classification],
      finding.section !== null && finding.point !== null
        ? fill(words.onPoint, { section: finding.section, point: finding.point })
        : words.general,
      finding.description,
      ...(finding.requirement
        ? [fill(words.requirement, { requirement: finding.requirement })]
        : []),
      fill(words.recordedBy, {
        email: finding.createdBy.email,
        date: context.instant(finding.createdAt, zone) ?? '',
      }),
      ...(finding.withdrawnAt ? [words.withdrawn] : []),
    ].join(' ; ');
  return pdfFrame(
    'audit',
    context,
    {
      number: view.number,
      subject: view.title,
      status: words.statuses[view.status],
      timeZone: zone,
      ...generation,
    },
    [
      {
        heading: words.audit,
        blocks: [
          {
            kind: 'fields',
            fields: [
              { label: words.title, value: view.title },
              { label: words.company, value: view.site.companyName },
              { label: words.site, value: view.site.name },
              { label: words.plannedDate, value: context.day(view.plannedDate) },
              {
                label: words.grid,
                value: view.checklist
                  ? `${view.template.number} — ${gridTitle}, ${fill(words.gridVersion, { number: view.checklist.versionNumber })}`
                  : `${view.template.number} — ${gridTitle}`,
              },
              { label: words.createdBy, value: view.createdBy },
            ],
          },
          { kind: 'fields', fields: [{ label: words.scope, value: view.scope }] },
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
                value: view.members.map((member) => member.email).join(', ') || null,
              },
            ],
          },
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
              { label: words.closedAt, value: context.instant(view.closedAt, zone) },
              { label: words.cancelledAt, value: context.instant(view.cancelledAt, zone) },
            ],
          },
        ],
      },
      {
        heading: words.findings,
        blocks: [
          {
            kind: 'fields',
            fields: [
              {
                label: words.summary,
                value: AUDIT_FINDING_CLASSES.map((value) =>
                  fill(words.classCount, {
                    class: words.classes[value],
                    count: view.findings[value],
                  }),
                ).join(' ; '),
              },
              ...(view.findingList.length === 0
                ? [{ label: words.findings, value: words.noFinding }]
                : view.findingList.map((finding) => ({
                    label: finding.reference,
                    value: findingValue(finding),
                  }))),
            ],
          },
        ],
      },
      {
        heading: words.conclusion,
        blocks: [
          {
            kind: 'fields',
            fields: [{ label: words.conclusion, value: view.conclusion ?? words.noConclusion }],
          },
        ],
      },
      historySection(context, words.history, words.statuses, history, zone),
    ],
  );
}
