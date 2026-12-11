import { z } from 'zod';
import { type LocalizedLabels, localizedLabelsSchema } from './incident-classification';
import { ARCHIVE_FILTERS, clientIdSchema } from './organization';
import { paginationQuerySchema } from './pagination';
import { qualificationTypeCodeSchema } from './qualifications';

/**
 * Register of critical equipment (lot P4-01, decision D-20 provisional: the platform
 * alone keeps the register).
 *
 * Categories are data of the tenant (code, labels, whether they are measuring
 * instruments, calibrated in P4-03). A piece of equipment belongs to a site: its
 * permissions follow the scope of that site. It is in service, taken out of service
 * with a reason, returned to service, or decommissioned for good with a reason; it is
 * never deleted, and decommissioned it is frozen.
 */
export const EQUIPMENT_STATUSES = ['IN_SERVICE', 'OUT_OF_SERVICE', 'DECOMMISSIONED'] as const;
export type EquipmentStatus = (typeof EQUIPMENT_STATUSES)[number];

export const EQUIPMENT_ACTIONS = [
  'take_out_of_service',
  'return_to_service',
  'decommission',
] as const;
export type EquipmentAction = (typeof EQUIPMENT_ACTIONS)[number];
/** Actions that need a reason; compared with the transition table by a test. */
export const EQUIPMENT_ACTIONS_REQUIRING_REASON: readonly EquipmentAction[] = [
  'take_out_of_service',
  'return_to_service',
  'decommission',
];

/** How much the equipment matters for safety and the environment. */
export const EQUIPMENT_CRITICALITIES = ['CRITICAL', 'IMPORTANT', 'STANDARD'] as const;
export type EquipmentCriticality = (typeof EQUIPMENT_CRITICALITIES)[number];

/** Number of a piece of equipment: `EQP-0001`, drawn by the server. */
export const EQUIPMENT_NUMBER_DEFAULTS = { prefix: 'EQP', padding: 4 } as const;
export const EQUIPMENT_TEXT_MAX_LENGTH = 200;
export const EQUIPMENT_REASON_MAX_LENGTH = 2000;
/** Categories listed at most; a tenant keeps a short list. */
export const EQUIPMENT_CATEGORIES_LIMIT = 500;

const version = z.number().int().min(1);
const text = z.string().trim().min(1).max(EQUIPMENT_TEXT_MAX_LENGTH);
const optionalText = text.nullable().optional();

/**
 * `POST /equipment-categories`. Code and `measuringInstrument` never change: a
 * calibration (P4-03) relies on the second.
 */
export const createEquipmentCategorySchema = z.strictObject({
  id: clientIdSchema.optional(),
  code: qualificationTypeCodeSchema,
  labels: localizedLabelsSchema,
  measuringInstrument: z.boolean(),
});
export type CreateEquipmentCategoryRequest = z.infer<typeof createEquipmentCategorySchema>;

/** `PATCH /equipment-categories/:id`: only the labels. */
export const updateEquipmentCategorySchema = z.strictObject({
  version,
  labels: localizedLabelsSchema,
});
export type UpdateEquipmentCategoryRequest = z.infer<typeof updateEquipmentCategorySchema>;

/** `GET /equipment-categories`. */
export const equipmentCategoryListQuerySchema = z.strictObject({
  status: z.enum(ARCHIVE_FILTERS).default('active'),
});
export type EquipmentCategoryListQuery = z.infer<typeof equipmentCategoryListQuerySchema>;

/** `POST /equipment`. */
export const createEquipmentSchema = z.strictObject({
  id: clientIdSchema.optional(),
  siteId: z.uuid(),
  categoryId: z.uuid(),
  name: text,
  criticality: z.enum(EQUIPMENT_CRITICALITIES),
  manufacturer: optionalText,
  model: optionalText,
  serialNumber: optionalText,
  location: optionalText,
});
export type CreateEquipmentRequest = z.infer<typeof createEquipmentSchema>;

/**
 * `PATCH /equipment/:id`: `null` clears an optional text. Moving to another site needs
 * `equipment:manage` on both.
 */
export const updateEquipmentSchema = z
  .strictObject({
    version,
    siteId: z.uuid().optional(),
    categoryId: z.uuid().optional(),
    name: text.optional(),
    criticality: z.enum(EQUIPMENT_CRITICALITIES).optional(),
    manufacturer: optionalText,
    model: optionalText,
    serialNumber: optionalText,
    location: optionalText,
  })
  .refine((value) => Object.keys(value).length > 1, { message: 'Nothing to change' });
export type UpdateEquipmentRequest = z.infer<typeof updateEquipmentSchema>;

export const EQUIPMENT_SORT_FIELDS = ['number', 'name', 'createdAt'] as const;

/** `GET /equipment`. Decommissioned equipment shows only when asked for by status. */
export const equipmentListQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().max(100).optional(),
  status: z.enum(EQUIPMENT_STATUSES).optional(),
  siteId: z.uuid().optional(),
  categoryId: z.uuid().optional(),
  criticality: z.enum(EQUIPMENT_CRITICALITIES).optional(),
  sort: z.enum(EQUIPMENT_SORT_FIELDS).default('number'),
  order: z.enum(['asc', 'desc']).default('asc'),
});
export type EquipmentListQuery = z.infer<typeof equipmentListQuerySchema>;

/** `POST /equipment/:id/transitions`. */
export const equipmentTransitionSchema = z.strictObject({
  action: z.enum(EQUIPMENT_ACTIONS),
  version,
  reason: z.string().trim().min(1).max(EQUIPMENT_REASON_MAX_LENGTH).optional(),
});
export type EquipmentTransitionRequest = z.infer<typeof equipmentTransitionSchema>;

// ------------------------------------------------------------------ views

export interface EquipmentCategoryView {
  id: string;
  code: string;
  labels: Partial<LocalizedLabels>;
  measuringInstrument: boolean;
  version: number;
  createdAt: string;
  archivedAt: string | null;
}

export interface EquipmentCategoryList {
  items: EquipmentCategoryView[];
  /** Whether the caller may configure the categories (`equipment-category:manage`). */
  canManage: boolean;
}

export interface EquipmentSite {
  id: string;
  name: string;
  /** IANA zone of the site: dates of the equipment are shown in it. */
  timeZone: string;
  companyName: string;
}

export interface EquipmentUser {
  id: string;
  email: string;
}

export interface EquipmentSummary {
  id: string;
  number: string;
  name: string;
  site: EquipmentSite;
  category: Pick<EquipmentCategoryView, 'id' | 'code' | 'labels' | 'measuringInstrument'>;
  criticality: EquipmentCriticality;
  status: EquipmentStatus;
  location: string | null;
}

export interface EquipmentView extends EquipmentSummary {
  manufacturer: string | null;
  model: string | null;
  serialNumber: string | null;
  /** Reason of the last change of status, null while never changed. */
  statusReason: string | null;
  statusChangedAt: string | null;
  createdAt: string;
  createdBy: EquipmentUser;
  version: number;
  /** Random label of its QR code (lot P4-04): `/e/<label>` leads to this equipment. */
  label: string;
  /** Whether the caller may modify this equipment (`equipment:manage` on its site). */
  canManage: boolean;
  availableActions: EquipmentAction[];
}

/** `GET /equipment/options`: where the caller registers equipment, and with what. */
export interface EquipmentFormOptions {
  sites: EquipmentSite[];
  categories: EquipmentCategoryView[];
}

/** One line of an equipment's history, read from the audit log. */
export interface EquipmentHistoryEntry {
  id: string;
  occurredAt: string;
  action: string;
  actorEmail: string | null;
  fromStatus: string | null;
  toStatus: string | null;
  reason: string | null;
}

/** Stable reasons carried in `details.reason` of equipment errors. */
export const EQUIPMENT_ERROR_REASONS = [
  'category_code_taken',
  'category_archived',
  'archived',
  'site_archived',
  'decommissioned',
  'stale_version',
  'id_taken',
  'outside_scope',
  'transition_not_allowed',
  'transition_forbidden',
  'reason_required',
] as const;
export type EquipmentErrorReason = (typeof EQUIPMENT_ERROR_REASONS)[number];
