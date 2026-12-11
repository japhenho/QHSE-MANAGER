import { z } from 'zod';
import { calendarDateSchema, todayIn } from './capa';
import { type LocalizedLabels, localizedLabelsSchema } from './incident-classification';
import { ARCHIVE_FILTERS, clientIdSchema } from './organization';
import { paginationQuerySchema } from './pagination';
import { qualificationTypeCodeSchema } from './qualifications';
import type { WasteManifestStatus } from './waste-manifests';

/**
 * Waste: types and register of produced lots (lot P4-05, decision D-18 provisional,
 * option A).
 *
 * Waste types are data of the tenant: no regulatory nomenclature lives in the code, the
 * seed or the tests. A type has an immutable code, unit and hazard flag, FR/EN labels
 * and the treatment routes it accepts. A lot is produced on a site, in the unit of its
 * type, on a day of the site calendar that is never in the future; it stays in stock
 * until a removal manifest takes it away (lot P4-06, `REMOVED`), or is cancelled with a
 * reason. It is never deleted.
 */
export const WASTE_UNITS = ['KG', 'T', 'L', 'M3'] as const;
export type WasteUnit = (typeof WASTE_UNITS)[number];

export const WASTE_LOT_STATUSES = ['IN_STOCK', 'REMOVED', 'CANCELLED'] as const;
export type WasteLotStatus = (typeof WASTE_LOT_STATUSES)[number];

export const WASTE_LOT_ACTIONS = ['cancel'] as const;
export type WasteLotAction = (typeof WASTE_LOT_ACTIONS)[number];
/** Actions that need a reason; compared with the transition table by a test. */
export const WASTE_LOT_ACTIONS_REQUIRING_REASON: readonly WasteLotAction[] = ['cancel'];

/** Number of a lot: `DEC-0001`, drawn by the server. */
export const WASTE_LOT_NUMBER_DEFAULTS = { prefix: 'DEC', padding: 4 } as const;
export const WASTE_TEXT_MAX_LENGTH = 200;
export const WASTE_NOTES_MAX_LENGTH = 2000;
export const WASTE_REASON_MAX_LENGTH = 2000;
/** Types listed at most; a tenant keeps a short list. */
export const WASTE_TYPES_LIMIT = 500;
/** Treatment routes of one type at most. */
export const WASTE_ROUTES_LIMIT = 20;

/** Decimals kept for a quantity (`numeric(18, 3)`). */
export const WASTE_QUANTITY_DECIMALS = 3;
const SCALE = 10n ** BigInt(WASTE_QUANTITY_DECIMALS);
const QUANTITY = /^\d{1,15}(\.\d{1,3})?$/;

/** Exact value of a quantity in thousandths, for sums and comparisons without rounding. */
export function wasteQuantityUnits(value: string): bigint {
  const [whole = '0', fraction = ''] = value.split('.');
  return BigInt(whole) * SCALE + BigInt(fraction.padEnd(WASTE_QUANTITY_DECIMALS, '0'));
}

/** Text of a quantity in thousandths, without useless zeros: `1500n` → `'1.5'`. */
export function formatWasteQuantityUnits(units: bigint): string {
  const whole = units / SCALE;
  const fraction = (units % SCALE).toString().padStart(WASTE_QUANTITY_DECIMALS, '0');
  const trimmed = fraction.replace(/0+$/, '');
  return trimmed ? `${whole}.${trimmed}` : whole.toString();
}

/** Exact sum of quantities written as text. */
export function sumWasteQuantities(values: readonly string[]): string {
  return formatWasteQuantityUnits(
    values.reduce((sum, value) => sum + wasteQuantityUnits(value), 0n),
  );
}

/** A positive quantity written as text, at most 15 digits before the point and 3 after. */
export const wasteQuantitySchema = z
  .string()
  .trim()
  .regex(QUANTITY, 'A positive number with at most 15 digits and 3 decimals')
  .refine(
    (value) => QUANTITY.test(value) && wasteQuantityUnits(value) > 0n,
    'must be greater than zero',
  );

/** A lot is never produced after today on the clocks of its site. */
export function isFutureDay(day: string, timeZone: string, now: Date): boolean {
  return day > todayIn(timeZone, now);
}

const version = z.number().int().min(1);
const text = z.string().trim().min(1).max(WASTE_TEXT_MAX_LENGTH);
const notes = z.string().trim().min(1).max(WASTE_NOTES_MAX_LENGTH).nullable().optional();
const reason = z.string().trim().min(1).max(WASTE_REASON_MAX_LENGTH);

/** A treatment route a type accepts: a code of the tenant and its labels. */
export const wasteRouteSchema = z.strictObject({
  code: qualificationTypeCodeSchema,
  labels: localizedLabelsSchema,
});
export type WasteRoute = z.infer<typeof wasteRouteSchema>;

const routes = z
  .array(wasteRouteSchema)
  .min(1)
  .max(WASTE_ROUTES_LIMIT)
  .refine(
    (list) => new Set(list.map((route) => route.code)).size === list.length,
    'Route codes must be distinct',
  );

/**
 * `POST /waste-types`. Code, unit and hazard flag never change: the quantities and
 * removals of the lots rely on them.
 */
export const createWasteTypeSchema = z.strictObject({
  id: clientIdSchema.optional(),
  code: qualificationTypeCodeSchema,
  labels: localizedLabelsSchema,
  hazardous: z.boolean(),
  unit: z.enum(WASTE_UNITS),
  routes,
});
export type CreateWasteTypeRequest = z.infer<typeof createWasteTypeSchema>;

/** `PATCH /waste-types/:id`: labels and accepted routes. */
export const updateWasteTypeSchema = z
  .strictObject({
    version,
    labels: localizedLabelsSchema.optional(),
    routes: routes.optional(),
  })
  .refine((value) => Object.keys(value).length > 1, { message: 'Nothing to change' });
export type UpdateWasteTypeRequest = z.infer<typeof updateWasteTypeSchema>;

/** `GET /waste-types`. */
export const wasteTypeListQuerySchema = z.strictObject({
  status: z.enum(ARCHIVE_FILTERS).default('active'),
});
export type WasteTypeListQuery = z.infer<typeof wasteTypeListQuerySchema>;

/** `POST /waste-lots`. The quantity is in the unit of the type. */
export const createWasteLotSchema = z.strictObject({
  id: clientIdSchema.optional(),
  siteId: z.uuid(),
  typeId: z.uuid(),
  quantity: wasteQuantitySchema,
  producedOn: calendarDateSchema,
  storageLocation: text,
  notes,
});
export type CreateWasteLotRequest = z.infer<typeof createWasteLotSchema>;

/**
 * `PATCH /waste-lots/:id`: correction of a lot in stock, always with a reason. The site
 * never changes: a lot recorded on the wrong site is cancelled and recorded again.
 */
export const updateWasteLotSchema = z
  .strictObject({
    version,
    reason,
    typeId: z.uuid().optional(),
    quantity: wasteQuantitySchema.optional(),
    producedOn: calendarDateSchema.optional(),
    storageLocation: text.optional(),
    notes,
  })
  .refine((value) => Object.keys(value).length > 2, { message: 'Nothing to change' });
export type UpdateWasteLotRequest = z.infer<typeof updateWasteLotSchema>;

export const WASTE_LOT_SORT_FIELDS = ['number', 'producedOn', 'createdAt'] as const;

/** `GET /waste-lots`. */
export const wasteLotListQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().max(100).optional(),
  status: z.enum(WASTE_LOT_STATUSES).optional(),
  siteId: z.uuid().optional(),
  typeId: z.uuid().optional(),
  /** Only the lots in no active removal manifest (lot P4-06). */
  unassigned: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
  sort: z.enum(WASTE_LOT_SORT_FIELDS).default('number'),
  order: z.enum(['asc', 'desc']).default('desc'),
});
export type WasteLotListQuery = z.infer<typeof wasteLotListQuerySchema>;

/** `GET /waste-lots/stock`: what is waiting for removal, per site and type. */
export const wasteStockQuerySchema = z.strictObject({
  siteId: z.uuid().optional(),
  typeId: z.uuid().optional(),
});
export type WasteStockQuery = z.infer<typeof wasteStockQuerySchema>;

/** `POST /waste-lots/:id/transitions`. */
export const wasteLotTransitionSchema = z.strictObject({
  action: z.enum(WASTE_LOT_ACTIONS),
  version,
  reason: reason.optional(),
});
export type WasteLotTransitionRequest = z.infer<typeof wasteLotTransitionSchema>;

// ------------------------------------------------------------------ views

export interface WasteTypeView {
  id: string;
  code: string;
  labels: Partial<LocalizedLabels>;
  hazardous: boolean;
  unit: WasteUnit;
  routes: WasteRoute[];
  version: number;
  createdAt: string;
  archivedAt: string | null;
}

export interface WasteTypeList {
  items: WasteTypeView[];
  /** Whether the caller may configure the types (`waste-type:manage`). */
  canManage: boolean;
}

export interface WasteSite {
  id: string;
  name: string;
  /** IANA zone of the site: its calendar dates the lots. */
  timeZone: string;
  companyName: string;
}

export interface WasteUser {
  id: string;
  email: string;
}

export type WasteTypeSummary = Pick<WasteTypeView, 'id' | 'code' | 'labels' | 'hazardous' | 'unit'>;

export interface WasteLotSummary {
  id: string;
  number: string;
  site: WasteSite;
  type: WasteTypeSummary;
  /** In the unit of the type, as exact decimal text. */
  quantity: string;
  producedOn: string;
  storageLocation: string;
  status: WasteLotStatus;
  /** The active removal manifest the lot is in (lot P4-06), null otherwise. */
  manifest: WasteLotManifestRef | null;
}

export interface WasteLotManifestRef {
  id: string;
  number: string;
  status: WasteManifestStatus;
}

export interface WasteLotView extends WasteLotSummary {
  notes: string | null;
  /** Reason of the cancellation, null otherwise. */
  statusReason: string | null;
  statusChangedAt: string | null;
  createdAt: string;
  createdBy: WasteUser;
  version: number;
  /** Whether the caller may correct or cancel this lot (`waste:manage` on its site). */
  canManage: boolean;
  availableActions: WasteLotAction[];
}

/** `GET /waste-lots/options`: where the caller records lots, and of which types. */
export interface WasteLotFormOptions {
  sites: WasteSite[];
  types: WasteTypeView[];
}

/** One line of the stock: lots in stock of one type on one site. */
export interface WasteStockLine {
  site: WasteSite;
  type: WasteTypeSummary;
  /** Exact sum, in the unit of the type. */
  quantity: string;
  lotCount: number;
  oldestProducedOn: string;
}

export interface WasteStock {
  items: WasteStockLine[];
}

/** One line of a lot's history, read from the audit log. */
export interface WasteLotHistoryEntry {
  id: string;
  occurredAt: string;
  action: string;
  actorEmail: string | null;
  fromStatus: string | null;
  toStatus: string | null;
  reason: string | null;
  /** Fields a correction changed. */
  changes: string[];
}

/** Stable reasons carried in `details.reason` of waste errors. */
export const WASTE_ERROR_REASONS = [
  'type_code_taken',
  'type_archived',
  'archived',
  'site_archived',
  'future_date',
  'cancelled',
  'stale_version',
  'id_taken',
  'outside_scope',
  'transition_not_allowed',
  'transition_forbidden',
  'reason_required',
  // Removal manifests (lot P4-06).
  'in_manifest',
  'lot_taken',
  'lot_not_in_stock',
  'lot_mismatch',
  'route_unknown',
  'collector_unknown',
  'collector_not_cleared',
  'no_lots',
  'receipt_missing',
  'discrepancy_reason_required',
  'receipt_file_required',
  'before_removal',
  'not_editable',
] as const;
export type WasteErrorReason = (typeof WASTE_ERROR_REASONS)[number];
