import { z } from 'zod';
import { calendarDateSchema } from './capa';
import type { EquipmentSite, EquipmentStatus } from './equipment';
import type { EquipmentCalibrationResult } from './equipment-calibrations';
import { type LocalizedLabels, localizedLabelsSchema } from './incident-classification';
import { ARCHIVE_FILTERS, clientIdSchema } from './organization';
import { paginationQuerySchema } from './pagination';
import { addDays } from './ppe';
import { addMonths, qualificationTypeCodeSchema } from './qualifications';

/**
 * Periodic checks and HSE maintenance of equipment (lot P4-02).
 *
 * A check type is data of the tenant (code, labels, kind, usual interval). A plan says
 * that an equipment undergoes a type of check, every so many months, mandatory or not,
 * from a first due day. A check is recorded once and never changed: a mistake is fixed
 * by a new check that corrects it, with a reason. The next due day of a plan is the day
 * of its last check in force plus its interval, else its first due day.
 *
 * Availability is never written: it is derived, on the day of the site, from the status
 * of the equipment and its plans in force.
 */
export const EQUIPMENT_CHECK_KINDS = ['INSPECTION', 'MAINTENANCE', 'TEST'] as const;
export type EquipmentCheckKind = (typeof EQUIPMENT_CHECK_KINDS)[number];

export const EQUIPMENT_CHECK_RESULTS = ['CONFORMING', 'RESERVATIONS', 'NONCONFORMING'] as const;
export type EquipmentCheckResult = (typeof EQUIPMENT_CHECK_RESULTS)[number];

/** Results that may give rise to a corrective action. */
export const EQUIPMENT_CHECK_ACTIONABLE: readonly EquipmentCheckResult[] = [
  'RESERVATIONS',
  'NONCONFORMING',
];

export const EQUIPMENT_CHECK_INTERVAL_MAX_MONTHS = 120;
/** A check due within this many days is "due soon". */
export const EQUIPMENT_CHECK_SOON_DAYS = 30;
export const EQUIPMENT_CHECK_TEXT_MAX_LENGTH = 2000;
export const EQUIPMENT_CHECK_PERFORMER_MAX_LENGTH = 200;
export const EQUIPMENT_CHECK_TYPES_LIMIT = 500;
/** Checks shown on an equipment page, latest first. */
export const EQUIPMENT_CHECKS_LIMIT = 200;

const version = z.number().int().min(1);
const interval = z.number().int().min(1).max(EQUIPMENT_CHECK_INTERVAL_MAX_MONTHS);

// ------------------------------------------------------------------ check types

/** `POST /equipment-check-types`. Code and kind never change. */
export const createEquipmentCheckTypeSchema = z.strictObject({
  id: clientIdSchema.optional(),
  code: qualificationTypeCodeSchema,
  labels: localizedLabelsSchema,
  kind: z.enum(EQUIPMENT_CHECK_KINDS),
  intervalMonths: interval,
});
export type CreateEquipmentCheckTypeRequest = z.infer<typeof createEquipmentCheckTypeSchema>;

/** `PATCH /equipment-check-types/:id`: the labels and the usual interval of new plans. */
export const updateEquipmentCheckTypeSchema = z
  .strictObject({
    version,
    labels: localizedLabelsSchema.optional(),
    intervalMonths: interval.optional(),
  })
  .refine((value) => Object.keys(value).length > 1, { message: 'Nothing to change' });
export type UpdateEquipmentCheckTypeRequest = z.infer<typeof updateEquipmentCheckTypeSchema>;

/** `GET /equipment-check-types`. */
export const equipmentCheckTypeListQuerySchema = z.strictObject({
  status: z.enum(ARCHIVE_FILTERS).default('active'),
});
export type EquipmentCheckTypeListQuery = z.infer<typeof equipmentCheckTypeListQuerySchema>;

// ------------------------------------------------------------------------ plans

/** `POST /equipment/:id/check-plans`. Without an interval, the type's one. */
export const createEquipmentCheckPlanSchema = z.strictObject({
  id: clientIdSchema.optional(),
  checkTypeId: z.uuid(),
  intervalMonths: interval.optional(),
  mandatory: z.boolean(),
  firstDueOn: calendarDateSchema,
});
export type CreateEquipmentCheckPlanRequest = z.infer<typeof createEquipmentCheckPlanSchema>;

/** `PATCH /equipment/:id/check-plans/:planId`. */
export const updateEquipmentCheckPlanSchema = z
  .strictObject({
    version,
    intervalMonths: interval.optional(),
    mandatory: z.boolean().optional(),
    firstDueOn: calendarDateSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 1, { message: 'Nothing to change' });
export type UpdateEquipmentCheckPlanRequest = z.infer<typeof updateEquipmentCheckPlanSchema>;

/** `POST /equipment/:id/check-plans/:planId/end`: the plan no longer applies. */
export const endEquipmentCheckPlanSchema = z.strictObject({
  version,
  reason: z.string().trim().min(1).max(EQUIPMENT_CHECK_TEXT_MAX_LENGTH),
});
export type EndEquipmentCheckPlanRequest = z.infer<typeof endEquipmentCheckPlanSchema>;

// ----------------------------------------------------------------------- checks

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => (value === undefined || value === '' ? undefined : value));

/**
 * `POST /equipment/:id/checks`, multipart: these fields, and an optional report file
 * `file`. Observations are required unless the check is conforming; a correction names
 * the check it replaces, of the same plan, and its reason.
 */
export const recordEquipmentCheckFieldsSchema = z
  .strictObject({
    id: clientIdSchema.optional(),
    planId: z.uuid(),
    performedOn: calendarDateSchema,
    performedBy: z.string().trim().min(1).max(EQUIPMENT_CHECK_PERFORMER_MAX_LENGTH),
    result: z.enum(EQUIPMENT_CHECK_RESULTS),
    observations: optionalText(EQUIPMENT_CHECK_TEXT_MAX_LENGTH),
    correctsCheckId: z.uuid().optional(),
    correctionReason: optionalText(EQUIPMENT_CHECK_TEXT_MAX_LENGTH),
  })
  .refine((value) => value.result === 'CONFORMING' || value.observations !== undefined, {
    message: 'Observations are required unless the check is conforming',
    path: ['observations'],
  })
  .refine(
    (value) => (value.correctsCheckId === undefined) === (value.correctionReason === undefined),
    {
      message: 'A correction names the check it replaces and its reason',
      path: ['correctionReason'],
    },
  );
export type RecordEquipmentCheckFields = z.infer<typeof recordEquipmentCheckFieldsSchema>;

export const EQUIPMENT_CHECK_DUE_FILTERS = ['overdue', 'soon'] as const;
export type EquipmentCheckDueFilter = (typeof EQUIPMENT_CHECK_DUE_FILTERS)[number];

/** `GET /equipment-checks/due`: plans in force whose check is overdue, or due soon. */
export const equipmentCheckDueQuerySchema = paginationQuerySchema.extend({
  state: z.enum(EQUIPMENT_CHECK_DUE_FILTERS).default('soon'),
  siteId: z.uuid().optional(),
  mandatoryOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
});
export type EquipmentCheckDueQuery = z.infer<typeof equipmentCheckDueQuerySchema>;

// ------------------------------------------------------------------------ rules

/** Next due day of a plan: its last check in force plus its interval, else its first day. */
export function nextCheckDueOn(plan: {
  intervalMonths: number;
  firstDueOn: string;
  lastPerformedOn: string | null;
}): string {
  return plan.lastPerformedOn === null
    ? plan.firstDueOn
    : addMonths(plan.lastPerformedOn, plan.intervalMonths);
}

export const EQUIPMENT_CHECK_DUE_STATES = ['UP_TO_DATE', 'DUE_SOON', 'OVERDUE'] as const;
export type EquipmentCheckDueState = (typeof EQUIPMENT_CHECK_DUE_STATES)[number];

/** Overdue the day after its due day; due soon within `EQUIPMENT_CHECK_SOON_DAYS`. */
export function checkDueState(nextDueOn: string, today: string): EquipmentCheckDueState {
  if (nextDueOn < today) return 'OVERDUE';
  if (nextDueOn <= addDays(today, EQUIPMENT_CHECK_SOON_DAYS)) return 'DUE_SOON';
  return 'UP_TO_DATE';
}

export const EQUIPMENT_UNAVAILABILITY_REASONS = [
  'not_in_service',
  'check_overdue',
  'nonconforming',
  'calibration_missing',
  'calibration_overdue',
  'out_of_tolerance',
] as const;
export type EquipmentUnavailabilityReason = (typeof EQUIPMENT_UNAVAILABILITY_REASONS)[number];

export interface EquipmentAvailability {
  available: boolean;
  reasons: EquipmentUnavailabilityReason[];
}

/**
 * Whether an equipment may be used on a day of its site: in service, no mandatory check
 * overdue, and no plan in force whose last check in force is non-conforming. A check with
 * reservations leaves it available. A measuring instrument (lot P4-03) must also have a
 * current calibration, neither overdue nor out of tolerance; `calibration` is `null` for
 * any other equipment.
 */
export function equipmentAvailability(
  equipment: {
    status: EquipmentStatus;
    plans: readonly {
      mandatory: boolean;
      nextDueOn: string;
      lastResult: EquipmentCheckResult | null;
    }[];
    calibration?: { dueOn: string | null; result: EquipmentCalibrationResult | null } | null;
  },
  today: string,
): EquipmentAvailability {
  const reasons: EquipmentUnavailabilityReason[] = [];
  if (equipment.status !== 'IN_SERVICE') reasons.push('not_in_service');
  if (equipment.plans.some((plan) => plan.mandatory && plan.nextDueOn < today)) {
    reasons.push('check_overdue');
  }
  if (equipment.plans.some((plan) => plan.lastResult === 'NONCONFORMING')) {
    reasons.push('nonconforming');
  }
  const calibration = equipment.calibration;
  if (calibration) {
    if (calibration.dueOn === null) reasons.push('calibration_missing');
    else if (calibration.result === 'OUT_OF_TOLERANCE') reasons.push('out_of_tolerance');
    else if (calibration.dueOn < today) reasons.push('calibration_overdue');
  }
  return { available: reasons.length === 0, reasons };
}

// ------------------------------------------------------------------------ views

export interface EquipmentCheckTypeView {
  id: string;
  code: string;
  labels: Partial<LocalizedLabels>;
  kind: EquipmentCheckKind;
  intervalMonths: number;
  version: number;
  createdAt: string;
  archivedAt: string | null;
}

export interface EquipmentCheckTypeList {
  items: EquipmentCheckTypeView[];
  /** Whether the caller may configure the check types (`equipment-check-type:manage`). */
  canManage: boolean;
}

export type EquipmentCheckTypeRef = Pick<EquipmentCheckTypeView, 'id' | 'code' | 'labels' | 'kind'>;

export interface EquipmentCheckPlanView {
  id: string;
  checkType: EquipmentCheckTypeRef;
  intervalMonths: number;
  mandatory: boolean;
  firstDueOn: string;
  nextDueOn: string;
  dueState: EquipmentCheckDueState;
  lastResult: EquipmentCheckResult | null;
  endedAt: string | null;
  endReason: string | null;
  version: number;
}

export interface EquipmentCheckView {
  id: string;
  /** `EQP-0001-3`: the equipment's number and the check's rank, given by the server. */
  reference: string;
  planId: string;
  checkType: EquipmentCheckTypeRef;
  performedOn: string;
  performedBy: string;
  result: EquipmentCheckResult;
  observations: string | null;
  /** The check this one corrects, with the reason. */
  corrects: { id: string; reference: string } | null;
  correctionReason: string | null;
  /** Corrected since by another check: no longer in force. */
  correctedBy: { id: string; reference: string } | null;
  report: { name: string; mediaType: string; sizeBytes: number } | null;
  /** A non-conforming check, or one with reservations, still in force. */
  actionable: boolean;
  recordedAt: string;
  recordedBy: { id: string; email: string };
}

/** `GET /equipment/:id/checks`: plans and checks of an equipment, with what the caller may do. */
export interface EquipmentChecksView {
  today: string;
  availability: EquipmentAvailability;
  plans: EquipmentCheckPlanView[];
  checks: EquipmentCheckView[];
  canPlan: boolean;
  canRecord: boolean;
  /** Active check types, for a new plan; empty for whoever may not plan. */
  checkTypes: EquipmentCheckTypeView[];
}

export interface EquipmentCheckDueItem {
  planId: string;
  equipment: { id: string; number: string; name: string; site: EquipmentSite };
  checkType: EquipmentCheckTypeRef;
  mandatory: boolean;
  nextDueOn: string;
  dueState: EquipmentCheckDueState;
}

/** Stable reasons carried in `details.reason` of check errors. */
export const EQUIPMENT_CHECK_ERROR_REASONS = [
  'check_type_code_taken',
  'check_type_archived',
  'plan_exists',
  'plan_ended',
  'decommissioned',
  'stale_version',
  'id_taken',
  'outside_scope',
  'date_in_future',
  'not_correctable',
  // Lot P4-03: only a measuring instrument is calibrated.
  'not_measuring_instrument',
] as const;
export type EquipmentCheckErrorReason = (typeof EQUIPMENT_CHECK_ERROR_REASONS)[number];
