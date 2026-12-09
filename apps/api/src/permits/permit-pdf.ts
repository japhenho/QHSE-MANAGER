import type { IsolationPointView, PermitHistoryEntry, PermitView } from '@qhse/shared';
import { fill } from '../pdf/pdf-labels.js';
import { historySection, type PdfAuthorship, type PdfContext, pdfFrame } from '../pdf/pdf.js';
import type { RecordPdf } from '../pdf/record-pdf.js';

/**
 * The permit record (lots P3-06 to P3-08): the permit, its people, its approvals, its
 * lockout, its simultaneous operations, its history.
 */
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
  const step = (template: string, by: { email: string } | null, at: string | null) =>
    by && at ? [fill(template, { email: by.email, date: context.instant(at, zone) ?? '' })] : [];
  const steps = (point: IsolationPointView) => [
    ...step(words.appliedBy, point.appliedBy, point.appliedAt),
    ...step(words.verifiedBy, point.verifiedBy, point.verifiedAt),
    ...step(words.removedBy, point.removedBy, point.removedAt),
  ];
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
              {
                label: words.zone,
                value: view.zone ? `${view.zone.code} — ${view.zone.name}` : null,
              },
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
      {
        heading: words.lockout,
        blocks: [
          {
            kind: 'fields',
            fields: [
              {
                label: words.lockout,
                value: view.definition?.lockoutRequired
                  ? words.lockoutRequired
                  : words.lockoutOptional,
              },
              ...(view.isolationPoints.length === 0
                ? [{ label: words.lockout, value: words.noPoint }]
                : view.isolationPoints.map((point) => ({
                    label: fill(words.point, { position: point.position }),
                    value: [
                      `${point.equipment} — ${words.energies[point.energy]} — ${point.method}`,
                      ...(point.lockNumber ? [fill(words.lock, { number: point.lockNumber })] : []),
                      words.pointStatuses[point.status],
                      ...steps(point),
                    ].join(' ; '),
                  }))),
            ],
          },
        ],
      },
      ...(view.zone || view.overlaps.length > 0
        ? [
            {
              heading: words.simops,
              blocks: [
                {
                  kind: 'fields' as const,
                  fields:
                    view.overlaps.length === 0
                      ? [{ label: words.simops, value: words.noOverlap }]
                      : view.overlaps.map(({ permit, decision }) => ({
                          label: permit.number,
                          value: [
                            fill(words.overlapPeriod, {
                              location: permit.location || '-',
                              start: context.instant(permit.startsAt, zone) ?? '',
                              end: context.instant(permit.endsAt, zone) ?? '',
                            }),
                            words.statuses[permit.status],
                            decision
                              ? `${words.decisions[decision.decision]} ${fill(words.decidedBy, {
                                  email: decision.decidedBy.email,
                                  date: context.instant(decision.decidedAt, zone) ?? '',
                                  reason: decision.reason,
                                })}`
                              : words.undecided,
                          ].join(' ; '),
                        })),
                },
              ],
            },
          ]
        : []),
      historySection(
        context,
        words.history,
        { ...words.statuses, ...words.pointStatuses },
        history,
        zone,
      ),
    ],
  );
}
