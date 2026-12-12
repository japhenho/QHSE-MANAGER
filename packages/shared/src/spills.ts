import { z } from 'zod';
import { clientIdSchema } from './organization';
import { paginationQuerySchema } from './pagination';
import type { IncidentAttachmentList, IncidentAttachmentView } from './incidents';
import { incidentAttachmentFieldsSchema } from './incidents';
import { wasteQuantityUnits } from './waste';
import { localDateTimeSchema } from './zoned-time';

/**
 * Spills (lot P4-07): a product released on a site, contained, cleaned up and closed.
 *
 * Declared → contained (containment measures given) → cleaned (clean-up measures given)
 * → closed (both measures and the recovered quantity known). A step is sent back with a
 * reason. A spill is never deleted; closed, it no longer changes. It may name an incident
 * of its site, checked by the incidents module, and is a source of corrective actions.
 * No regulatory threshold or reporting duty lives in the code (decision D-18).
 */
export const SPILL_STATUSES = ['DECLARED', 'CONTAINED', 'CLEANED', 'CLOSED'] as const;
export type SpillStatus = (typeof SPILL_STATUSES)[number];

export const SPILL_ACTIONS = ['contain', 'clean', 'close', 'return'] as const;
export type SpillAction = (typeof SPILL_ACTIONS)[number];
/** Actions that need a reason; compared with the transition table by a test. */
export const SPILL_ACTIONS_REQUIRING_REASON: readonly SpillAction[] = ['return'];

/** Medium the product reached; at least one. */
export const SPILL_MEDIA = ['SOIL', 'FRESHWATER', 'SEA'] as const;
export type SpillMedium = (typeof SPILL_MEDIA)[number];

export const SPILL_UNITS = ['L', 'M3', 'KG', 'T'] as const;
export type SpillUnit = (typeof SPILL_UNITS)[number];

/** Number of a spill: `DEV-0001`, drawn by the server. */
export const SPILL_NUMBER_DEFAULTS = { prefix: 'DEV', padding: 4 } as const;
export const SPILL_TEXT_MAX_LENGTH = 200;
export const SPILL_LONG_TEXT_MAX_LENGTH = 4000;
export const SPILL_REASON_MAX_LENGTH = 2000;
/** Photos of one spill at most. */
export const SPILL_PHOTO_LIMIT = 20;

const QUANTITY = /^\d{1,15}(\.\d{1,3})?$/;
const quantityText = z.string().trim().regex(QUANTITY, 'At most 15 digits and 3 decimals');

/** An estimated quantity: exact decimal, strictly positive. */
export const spillQuantitySchema = quantityText.refine(
  (value) => QUANTITY.test(value) && wasteQuantityUnits(value) > 0n,
  'must be greater than zero',
);
/** A recovered quantity: exact decimal, zero allowed (nothing could be recovered). */
export const spillRecoveredQuantitySchema = quantityText;

const text = z.string().trim().min(1).max(SPILL_TEXT_MAX_LENGTH);
const longText = z.string().trim().min(1).max(SPILL_LONG_TEXT_MAX_LENGTH).nullable().optional();
const version = z.number().int().min(1);
const media = z
  .array(z.enum(SPILL_MEDIA))
  .min(1)
  .refine((values) => new Set(values).size === values.length, 'Media must be distinct');

const fields = {
  occurredAtLocal: localDateTimeSchema,
  product: text,
  estimatedQuantity: spillQuantitySchema,
  unit: z.enum(SPILL_UNITS),
  media,
  location: z.string().trim().min(1).max(SPILL_TEXT_MAX_LENGTH).nullable().optional(),
  description: longText,
  containmentMeasures: longText,
  cleanupMeasures: longText,
  recoveredQuantity: spillRecoveredQuantitySchema.nullable().optional(),
  incidentId: z.uuid().nullable().optional(),
};

/** `POST /spills`: declared on a site; the time is read on the site's clocks. */
export const createSpillSchema = z.strictObject({
  id: clientIdSchema.optional(),
  siteId: z.uuid(),
  ...fields,
});
export type CreateSpillRequest = z.infer<typeof createSpillSchema>;

/** `PATCH /spills/:id`: until closed; the site never changes. */
export const updateSpillSchema = z
  .strictObject({
    version,
    occurredAtLocal: fields.occurredAtLocal.optional(),
    product: fields.product.optional(),
    estimatedQuantity: fields.estimatedQuantity.optional(),
    unit: fields.unit.optional(),
    media: fields.media.optional(),
    location: fields.location,
    description: fields.description,
    containmentMeasures: fields.containmentMeasures,
    cleanupMeasures: fields.cleanupMeasures,
    recoveredQuantity: fields.recoveredQuantity,
    incidentId: fields.incidentId,
  })
  .refine((value) => Object.keys(value).length > 1, { message: 'Nothing to change' });
export type UpdateSpillRequest = z.infer<typeof updateSpillSchema>;

/** `POST /spills/:id/transitions`. */
export const spillTransitionSchema = z.strictObject({
  action: z.enum(SPILL_ACTIONS),
  version,
  reason: z.string().trim().min(1).max(SPILL_REASON_MAX_LENGTH).optional(),
});
export type SpillTransitionRequest = z.infer<typeof spillTransitionSchema>;

/** Multipart fields of `POST /spills/:id/photos`: those of an incident attachment. */
export const spillPhotoFieldsSchema = incidentAttachmentFieldsSchema;
export type SpillPhotoFields = z.infer<typeof spillPhotoFieldsSchema>;
export type SpillPhotoView = IncidentAttachmentView;
export type SpillPhotoList = IncidentAttachmentList;

export const SPILL_SORT_FIELDS = ['number', 'occurredAt', 'createdAt'] as const;

/** `GET /spills`. */
export const spillListQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().max(100).optional(),
  status: z.enum(SPILL_STATUSES).optional(),
  siteId: z.uuid().optional(),
  medium: z.enum(SPILL_MEDIA).optional(),
  sort: z.enum(SPILL_SORT_FIELDS).default('occurredAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
});
export type SpillListQuery = z.infer<typeof spillListQuerySchema>;

// ------------------------------------------------------------------------ rules

/** What keeps a spill from its next step; the service answers 409 with the first. */
export const SPILL_BLOCKERS = [
  'containment_measures_missing',
  'cleanup_measures_missing',
  'recovered_quantity_missing',
] as const;
export type SpillBlocker = (typeof SPILL_BLOCKERS)[number];

export interface SpillBlockerInput {
  status: SpillStatus;
  containmentMeasures: string | null;
  cleanupMeasures: string | null;
  recoveredQuantity: string | null;
}

const given = (value: string | null) => value !== null && value.trim() !== '';

/**
 * Blockers of the next forward step: containment from declared, clean-up from
 * contained, closure from cleaned (measures taken and recovered quantity). Redone by
 * the database trigger.
 */
export function spillBlockers(input: SpillBlockerInput): SpillBlocker[] {
  const blockers: SpillBlocker[] = [];
  const needs = {
    DECLARED: { containment: true, cleanup: false, recovered: false },
    CONTAINED: { containment: true, cleanup: true, recovered: false },
    CLEANED: { containment: true, cleanup: true, recovered: true },
    CLOSED: { containment: false, cleanup: false, recovered: false },
  }[input.status];
  if (needs.containment && !given(input.containmentMeasures)) {
    blockers.push('containment_measures_missing');
  }
  if (needs.cleanup && !given(input.cleanupMeasures)) blockers.push('cleanup_measures_missing');
  if (needs.recovered && input.recoveredQuantity === null) {
    blockers.push('recovered_quantity_missing');
  }
  return blockers;
}

export const SPILL_ERROR_REASONS = [
  ...SPILL_BLOCKERS,
  'stale_version',
  'id_taken',
  'not_editable',
  'future_date',
  'nonexistent_local_time',
  'site_archived',
  'invalid_reference',
  'outside_scope',
  'transition_not_allowed',
  'transition_forbidden',
  'reason_required',
  'already_removed',
  'too_many_attachments',
] as const;
export type SpillErrorReason = (typeof SPILL_ERROR_REASONS)[number];

// ------------------------------------------------------------------------ views

export interface SpillSite {
  id: string;
  name: string;
  /** IANA zone of the site: the time of the spill is read on its clocks. */
  timeZone: string;
  companyName: string;
}

export interface SpillUser {
  id: string;
  email: string;
}

export interface SpillSummary {
  id: string;
  number: string;
  site: SpillSite;
  /** UTC instant; `occurredAtLocal` is the same time on the site's clocks. */
  occurredAt: string;
  occurredAtLocal: string;
  product: string;
  estimatedQuantity: string;
  unit: SpillUnit;
  media: SpillMedium[];
  recoveredQuantity: string | null;
  status: SpillStatus;
  createdAt: string;
}

export interface SpillView extends SpillSummary {
  location: string | null;
  description: string | null;
  containmentMeasures: string | null;
  cleanupMeasures: string | null;
  /** The incident named, if the caller sees it. */
  incident: { id: string; number: string } | null;
  /** An incident is named that the caller does not see. */
  incidentHidden: boolean;
  statusReason: string | null;
  statusChangedAt: string | null;
  createdBy: SpillUser;
  version: number;
  /** Whether the caller manages spills of the site (`spill:manage`). */
  canManage: boolean;
  blockers: SpillBlocker[];
  availableActions: SpillAction[];
  /** Whether a corrective action may come from it (not closed, `capa:manage` aside). */
  actionable: boolean;
}

/** `GET /spills/options`: sites where the caller declares spills. */
export interface SpillFormOptions {
  sites: SpillSite[];
}

/** One line of a spill's history, read from the audit log. */
export interface SpillHistoryEntry {
  id: string;
  occurredAt: string;
  action: string;
  actorEmail: string | null;
  fromStatus: string | null;
  toStatus: string | null;
  reason: string | null;
  /** Names of the fields an update changed. */
  changes: string[];
}
