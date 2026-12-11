import { z } from 'zod';
import { EQUIPMENT_REASON_MAX_LENGTH } from './equipment';
import { pdfParamsSchema } from './pdf';

/**
 * Labels of equipment (lot P4-04, decision D-19 provisional: option A).
 *
 * Each piece of equipment carries a random label: 16 random bytes written in base64url
 * (22 characters). It holds no identifier, no number and nothing of the tenant: whoever
 * reads it on site learns nothing. The QR code of a label points to `<web>/e/<label>`,
 * a page of the signed-in application: without an account, the reader only sees the
 * sign-in page; signed in, `GET /equipment-labels/:label` gives the equipment if the
 * caller may read it, else the answer of an unknown label (404). A regenerated label
 * leads nowhere any more.
 */
export const EQUIPMENT_LABEL_PATTERN = /^[A-Za-z0-9_-]{22}$/;
export const equipmentLabelSchema = z.string().regex(EQUIPMENT_LABEL_PATTERN);

/** Path of the web page a label leads to. */
export const EQUIPMENT_LABEL_ROUTE = '/e';
export function equipmentLabelPath(label: string): string {
  return `${EQUIPMENT_LABEL_ROUTE}/${label}`;
}

/** Labels printed at most on one sheet request (4 A4 pages of 24 labels). */
export const EQUIPMENT_LABEL_SHEET_LIMIT = 96;

/** `POST /equipment/:id/label`: a new label, with a reason; the former one stops working. */
export const regenerateEquipmentLabelSchema = z.strictObject({
  version: z.number().int().min(1),
  reason: z.string().trim().min(1).max(EQUIPMENT_REASON_MAX_LENGTH),
});
export type RegenerateEquipmentLabelRequest = z.infer<typeof regenerateEquipmentLabelSchema>;

/**
 * `GET /equipment-labels/sheet?ids=<id>,<id>&locale=fr`: an A4 sheet of labels (QR,
 * number, name). Every equipment asked must be readable, or the answer is 404.
 */
export const equipmentLabelSheetQuerySchema = pdfParamsSchema.extend({
  ids: z
    .string()
    .transform((value) => value.split(',').map((id) => id.trim()))
    .pipe(z.array(z.uuid()).min(1).max(EQUIPMENT_LABEL_SHEET_LIMIT))
    .refine((ids) => new Set(ids).size === ids.length, { message: 'Duplicate identifier' }),
});
export type EquipmentLabelSheetQuery = z.infer<typeof equipmentLabelSheetQuerySchema>;

/** `GET /equipment-labels/:label`: the equipment a label leads to. */
export interface EquipmentLabelTarget {
  equipmentId: string;
}
