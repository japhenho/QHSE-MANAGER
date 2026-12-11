import { z } from 'zod';
import { calendarDateSchema } from './capa';
import type { ContractorFlag, ContractorOption, ContractorRef } from './contractors';
import type { LocalizedLabels } from './incident-classification';
import { clientIdSchema } from './organization';
import { paginationQuerySchema } from './pagination';
import { qualificationTypeCodeSchema } from './qualifications';
import {
  WASTE_NOTES_MAX_LENGTH,
  WASTE_REASON_MAX_LENGTH,
  WASTE_TEXT_MAX_LENGTH,
  type WasteLotSummary,
  wasteQuantitySchema,
  wasteQuantityUnits,
  type WasteSite,
  type WasteTypeSummary,
  type WasteTypeView,
  type WasteUser,
} from './waste';

/**
 * Waste removals and their tracking manifests (lot P4-06, decision D-18 provisional,
 * option A: no regulatory manifest model, the number is internal).
 *
 * A manifest groups lots in stock of one site and one type. It names a collector taken
 * from the contractor register, a carrier, a destination and the planned treatment
 * route. Draft → removed (the collector must be qualified on the day of removal, the
 * lots leave the stock) → received (date, quantity and actual route; a gap with the
 * removed quantity needs a reason) → closed (with a receipt file). A draft is cancelled
 * with a reason and gives its lots back. A lot is in one active manifest at most.
 */
export const WASTE_MANIFEST_STATUSES = [
  'DRAFT',
  'REMOVED',
  'RECEIVED',
  'CLOSED',
  'CANCELLED',
] as const;
export type WasteManifestStatus = (typeof WASTE_MANIFEST_STATUSES)[number];

export const WASTE_MANIFEST_ACTIONS = ['remove', 'receive', 'close', 'cancel'] as const;
export type WasteManifestAction = (typeof WASTE_MANIFEST_ACTIONS)[number];
/** Actions that need a reason; compared with the transition table by a test. */
export const WASTE_MANIFEST_ACTIONS_REQUIRING_REASON: readonly WasteManifestAction[] = ['cancel'];

/** Number of a manifest: `ENL-0001`, drawn by the server. */
export const WASTE_MANIFEST_NUMBER_DEFAULTS = { prefix: 'ENL', padding: 4 } as const;
/** Lots of one manifest at most. */
export const WASTE_MANIFEST_LOTS_LIMIT = 200;

const version = z.number().int().min(1);
const text = z.string().trim().min(1).max(WASTE_TEXT_MAX_LENGTH);
const notes = z.string().trim().min(1).max(WASTE_NOTES_MAX_LENGTH).nullable().optional();
const reason = z.string().trim().min(1).max(WASTE_REASON_MAX_LENGTH);

/** `POST /waste-manifests`: a draft, without lots yet. */
export const createWasteManifestSchema = z.strictObject({
  id: clientIdSchema.optional(),
  siteId: z.uuid(),
  typeId: z.uuid(),
  collectorId: z.uuid(),
  carrier: text,
  destination: text,
  plannedRouteCode: qualificationTypeCodeSchema,
  notes,
});
export type CreateWasteManifestRequest = z.infer<typeof createWasteManifestSchema>;

/** `PATCH /waste-manifests/:id`: a draft only; site and type never change. */
export const updateWasteManifestSchema = z
  .strictObject({
    version,
    collectorId: z.uuid().optional(),
    carrier: text.optional(),
    destination: text.optional(),
    plannedRouteCode: qualificationTypeCodeSchema.optional(),
    notes,
  })
  .refine((value) => Object.keys(value).length > 1, { message: 'Nothing to change' });
export type UpdateWasteManifestRequest = z.infer<typeof updateWasteManifestSchema>;

/** `PUT /waste-manifests/:id/lots`: the full list of lots of a draft. */
export const setWasteManifestLotsSchema = z.strictObject({
  version,
  lotIds: z
    .array(z.uuid())
    .max(WASTE_MANIFEST_LOTS_LIMIT)
    .refine((ids) => new Set(ids).size === ids.length, 'Lots must be distinct'),
});
export type SetWasteManifestLotsRequest = z.infer<typeof setWasteManifestLotsSchema>;

/**
 * `PUT /waste-manifests/:id/receipt`: what the destination received, recorded while the
 * manifest is removed. The quantity is in the unit of the type; a gap with the removed
 * quantity needs a reason.
 */
export const recordWasteReceiptSchema = z.strictObject({
  version,
  receivedOn: calendarDateSchema,
  receivedQuantity: wasteQuantitySchema,
  actualRouteCode: qualificationTypeCodeSchema,
  discrepancyReason: reason.nullable().optional(),
});
export type RecordWasteReceiptRequest = z.infer<typeof recordWasteReceiptSchema>;

/** `POST /waste-manifests/:id/transitions`. */
export const wasteManifestTransitionSchema = z.strictObject({
  action: z.enum(WASTE_MANIFEST_ACTIONS),
  version,
  reason: reason.optional(),
});
export type WasteManifestTransitionRequest = z.infer<typeof wasteManifestTransitionSchema>;

/** Multipart fields of `POST /waste-manifests/:id/receipt-files`. */
export const wasteReceiptFileFieldsSchema = z.strictObject({
  id: clientIdSchema.optional(),
});
export type WasteReceiptFileFields = z.infer<typeof wasteReceiptFileFieldsSchema>;

export const WASTE_MANIFEST_SORT_FIELDS = ['number', 'createdAt', 'removedOn'] as const;

/** `GET /waste-manifests`. */
export const wasteManifestListQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().max(100).optional(),
  status: z.enum(WASTE_MANIFEST_STATUSES).optional(),
  siteId: z.uuid().optional(),
  typeId: z.uuid().optional(),
  collectorId: z.uuid().optional(),
  sort: z.enum(WASTE_MANIFEST_SORT_FIELDS).default('number'),
  order: z.enum(['asc', 'desc']).default('desc'),
});
export type WasteManifestListQuery = z.infer<typeof wasteManifestListQuerySchema>;

// ------------------------------------------------------------------------ rules

/** What keeps a manifest from its next step; the service answers 409 with the first. */
export const WASTE_MANIFEST_BLOCKERS = [
  'no_lots',
  'collector_not_cleared',
  'receipt_missing',
  'discrepancy_reason_required',
  'receipt_file_required',
] as const;
export type WasteManifestBlocker = (typeof WASTE_MANIFEST_BLOCKERS)[number];

export interface WasteManifestBlockerInput {
  status: WasteManifestStatus;
  lotCount: number;
  /** Whether the collector is qualified on today's day of the site (draft only). */
  collectorCleared: boolean;
  removedQuantity: string | null;
  receivedOn: string | null;
  receivedQuantity: string | null;
  actualRouteCode: string | null;
  discrepancyReason: string | null;
  receiptFileCount: number;
}

/** Whether the received quantity differs from the removed one, compared exactly. */
export function wasteQuantitiesDiffer(removed: string | null, received: string | null): boolean {
  if (removed === null || received === null) return false;
  return wasteQuantityUnits(removed) !== wasteQuantityUnits(received);
}

/**
 * Blockers of the next step of a manifest: removal from a draft, reception of a removed
 * manifest, closure of a received one. Redone by the database triggers.
 */
export function wasteManifestBlockers(input: WasteManifestBlockerInput): WasteManifestBlocker[] {
  const blockers: WasteManifestBlocker[] = [];
  switch (input.status) {
    case 'DRAFT':
      if (input.lotCount === 0) blockers.push('no_lots');
      if (!input.collectorCleared) blockers.push('collector_not_cleared');
      break;
    case 'REMOVED':
      if (!input.receivedOn || !input.receivedQuantity || !input.actualRouteCode) {
        blockers.push('receipt_missing');
      } else if (
        wasteQuantitiesDiffer(input.removedQuantity, input.receivedQuantity) &&
        !input.discrepancyReason?.trim()
      ) {
        blockers.push('discrepancy_reason_required');
      }
      break;
    case 'RECEIVED':
      if (input.receiptFileCount === 0) blockers.push('receipt_file_required');
      break;
    default:
      break;
  }
  return blockers;
}

// ------------------------------------------------------------------------ views

export interface WasteRouteRef {
  code: string;
  /** Labels of the route as the type defines it now; null if it no longer does. */
  labels: Partial<LocalizedLabels> | null;
}

export interface WasteManifestSummary {
  id: string;
  number: string;
  site: WasteSite;
  type: WasteTypeSummary;
  collector: ContractorRef;
  status: WasteManifestStatus;
  lotCount: number;
  /** Exact sum of the lots, in the unit of the type: frozen once removed. */
  quantity: string;
  removedOn: string | null;
  receivedQuantity: string | null;
  createdAt: string;
}

export interface WasteReceiptFile {
  id: string;
  originalName: string;
  mediaType: string;
  sizeBytes: number;
  createdAt: string;
  createdBy: WasteUser;
}

export interface WasteManifestView extends WasteManifestSummary {
  carrier: string;
  destination: string;
  plannedRoute: WasteRouteRef;
  notes: string | null;
  lots: WasteLotSummary[];
  /** Standing of the collector today on the site's calendar, while a draft. */
  collectorStanding: { cleared: boolean; flags: ContractorFlag[] } | null;
  receivedOn: string | null;
  actualRoute: WasteRouteRef | null;
  discrepancyReason: string | null;
  /** Receipt files, newest first; never deleted. */
  receiptFiles: WasteReceiptFile[];
  statusReason: string | null;
  statusChangedAt: string | null;
  createdBy: WasteUser;
  version: number;
  /** Whether the caller manages the waste of the site (`waste:manage`). */
  canManage: boolean;
  blockers: WasteManifestBlocker[];
  availableActions: WasteManifestAction[];
}

/** `GET /waste-manifests/options`: where the caller creates manifests, with what. */
export interface WasteManifestFormOptions {
  sites: WasteSite[];
  types: WasteTypeView[];
  /** Contractors that are not rejected; qualification is checked on the day of removal. */
  collectors: ContractorOption[];
}

/** One line of a manifest's history, read from the audit log. */
export interface WasteManifestHistoryEntry {
  id: string;
  occurredAt: string;
  action: string;
  actorEmail: string | null;
  fromStatus: string | null;
  toStatus: string | null;
  reason: string | null;
}
