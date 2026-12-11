import type { WasteManifestHistoryEntry, WasteManifestView, WasteRouteRef } from '@qhse/shared';
import { fill } from '../pdf/pdf-labels.js';
import { historySection, type PdfAuthorship, type PdfContext, pdfFrame } from '../pdf/pdf.js';
import type { RecordPdf } from '../pdf/record-pdf.js';

/**
 * The removal manifest (lot P4-06): the removal (site, type, collector, carrier,
 * destination, planned route), the lots with their exact total, the reception and the
 * history. Quantities are written as the exact decimal text, never rounded.
 */
export function wasteManifestPdf(
  view: WasteManifestView,
  history: readonly WasteManifestHistoryEntry[],
  context: PdfContext,
  generation: { now: Date; authorship: PdfAuthorship },
): RecordPdf {
  const words = context.labels.wasteManifest;
  const zone = view.site.timeZone;
  const unit = words.units[view.type.unit];
  const quantity = (value: string | null) =>
    value === null ? null : `${context.locale === 'fr' ? value.replace('.', ',') : value} ${unit}`;
  const route = (value: WasteRouteRef | null) =>
    value === null
      ? null
      : `${value.code}${
          value.labels
            ? ` — ${value.labels[context.locale] ?? Object.values(value.labels).find(Boolean) ?? ''}`
            : ''
        }`;
  const typeName =
    view.type.labels[context.locale] ?? Object.values(view.type.labels).find(Boolean) ?? '';
  const received = view.receivedOn !== null;
  return pdfFrame(
    'wasteManifest',
    context,
    {
      number: view.number,
      subject: `${view.type.code} — ${typeName}`,
      status: words.statuses[view.status],
      timeZone: zone,
      ...generation,
    },
    [
      {
        heading: words.removal,
        blocks: [
          {
            kind: 'fields',
            fields: [
              { label: words.company, value: view.site.companyName },
              { label: words.site, value: view.site.name },
              { label: words.wasteType, value: `${view.type.code} — ${typeName}` },
              { label: words.hazardous, value: context.yesNo(view.type.hazardous) },
              {
                label: words.collector,
                value: `${view.collector.number} — ${view.collector.name}`,
              },
              { label: words.carrier, value: view.carrier },
              { label: words.destination, value: view.destination },
              { label: words.plannedRoute, value: route(view.plannedRoute) },
              { label: words.removedOn, value: context.day(view.removedOn) },
              { label: words.createdBy, value: view.createdBy.email },
              { label: words.notes, value: view.notes },
            ],
          },
        ],
      },
      {
        heading: words.lots,
        blocks: [
          {
            kind: 'fields',
            fields: [
              ...(view.lots.length === 0
                ? [{ label: words.lots, value: words.noLot }]
                : view.lots.map((lot) => ({
                    label: lot.number,
                    value: fill(words.lotLine, {
                      quantity: quantity(lot.quantity) ?? '',
                      date: context.day(lot.producedOn) ?? '',
                      location: lot.storageLocation,
                    }),
                  }))),
              { label: words.total, value: quantity(view.quantity) },
            ],
          },
        ],
      },
      {
        heading: words.reception,
        blocks: [
          {
            kind: 'fields',
            fields: received
              ? [
                  { label: words.receivedOn, value: context.day(view.receivedOn) },
                  { label: words.receivedQuantity, value: quantity(view.receivedQuantity) },
                  { label: words.actualRoute, value: route(view.actualRoute) },
                  { label: words.discrepancy, value: view.discrepancyReason },
                  {
                    label: words.receiptFiles,
                    value: view.receiptFiles.map((file) => file.originalName).join(', ') || null,
                  },
                ]
              : [{ label: words.reception, value: words.notReceived }],
          },
        ],
      },
      historySection(context, words.history, words.statuses, history, zone),
    ],
  );
}
