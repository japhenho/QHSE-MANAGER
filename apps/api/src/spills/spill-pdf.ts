import type { SpillHistoryEntry, SpillView } from '@qhse/shared';
import { historySection, type PdfAuthorship, type PdfContext, pdfFrame } from '../pdf/pdf.js';
import type { RecordPdf } from '../pdf/record-pdf.js';

/**
 * The spill record (lot P4-07): what was released, where and when, the response
 * (containment, clean-up, recovered quantity), the photos and the history. Quantities
 * are written as the exact decimal text, never rounded.
 */
export function spillPdf(
  view: SpillView,
  history: readonly SpillHistoryEntry[],
  photos: readonly string[],
  context: PdfContext,
  generation: { now: Date; authorship: PdfAuthorship },
): RecordPdf {
  const words = context.labels.spill;
  const zone = view.site.timeZone;
  const unit = words.units[view.unit];
  const quantity = (value: string | null) =>
    value === null ? null : `${context.locale === 'fr' ? value.replace('.', ',') : value} ${unit}`;
  return pdfFrame(
    'spill',
    context,
    {
      number: view.number,
      subject: view.product,
      status: words.statuses[view.status],
      timeZone: zone,
      ...generation,
    },
    [
      {
        heading: words.spill,
        blocks: [
          {
            kind: 'fields',
            fields: [
              { label: words.company, value: view.site.companyName },
              { label: words.site, value: view.site.name },
              { label: words.occurredAt, value: context.instant(view.occurredAt, zone) },
              { label: words.product, value: view.product },
              { label: words.estimatedQuantity, value: quantity(view.estimatedQuantity) },
              {
                label: words.media,
                value: view.media.map((medium) => words.mediaNames[medium]).join(', '),
              },
              { label: words.location, value: view.location },
              { label: words.description, value: view.description },
              {
                label: words.incident,
                value: view.incident
                  ? view.incident.number
                  : view.incidentHidden
                    ? words.incidentHidden
                    : null,
              },
              { label: words.createdBy, value: view.createdBy.email },
            ],
          },
        ],
      },
      {
        heading: words.response,
        blocks: [
          {
            kind: 'fields',
            fields: [
              { label: words.containmentMeasures, value: view.containmentMeasures },
              { label: words.cleanupMeasures, value: view.cleanupMeasures },
              { label: words.recoveredQuantity, value: quantity(view.recoveredQuantity) },
              { label: words.photos, value: photos.join(', ') || null },
            ],
          },
        ],
      },
      historySection(context, words.history, words.statuses, history, zone),
    ],
  );
}
