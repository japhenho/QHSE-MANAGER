import { z } from 'zod';
import { calendarDateSchema } from './capa';
import type { EquipmentSite } from './equipment';
import {
  checkDueState,
  EQUIPMENT_CHECK_INTERVAL_MAX_MONTHS,
  EQUIPMENT_CHECK_PERFORMER_MAX_LENGTH,
  EQUIPMENT_CHECK_SOON_DAYS,
  EQUIPMENT_CHECK_TEXT_MAX_LENGTH,
  type EquipmentCheckDueState,
} from './equipment-checks';
import { clientIdSchema } from './organization';
import { paginationQuerySchema } from './pagination';
import { addDays } from './ppe';
import { addMonths } from './qualifications';

/**
 * Calibrations of measuring instruments (lot P4-03).
 *
 * An equipment whose category is a measuring instrument is calibrated: on a day, by a
 * provider, for a quantity over an optional range, against a tolerance chosen by the
 * client. The deviation found, and the one left after an adjustment, are numbers; the
 * result is never entered: it is computed from them (`calibrationResult`), by the server
 * and again by the database. A calibration is recorded once and never changed: a mistake
 * is fixed by a new calibration that corrects it, with a reason. Its due day is its day
 * plus its interval.
 *
 * "Calibrated on day D" (`calibrationStateOn`) is what the readings of lot P4-08 will
 * ask: a calibration in force on or before D, not out of tolerance, not overdue on D, and
 * no later calibration that found the instrument out of tolerance — the readings taken
 * since the previous calibration are then to be reviewed.
 */
export const EQUIPMENT_CALIBRATION_RESULTS = [
  'WITHIN_TOLERANCE',
  'ADJUSTED',
  'OUT_OF_TOLERANCE',
] as const;
export type EquipmentCalibrationResult = (typeof EQUIPMENT_CALIBRATION_RESULTS)[number];

/** Results whose deviation found was outside the tolerance: earlier readings are suspect. */
export const EQUIPMENT_CALIBRATION_FOUND_OUT: readonly EquipmentCalibrationResult[] = [
  'ADJUSTED',
  'OUT_OF_TOLERANCE',
];

export const EQUIPMENT_CALIBRATION_TEXT_MAX_LENGTH = EQUIPMENT_CHECK_TEXT_MAX_LENGTH;
export const EQUIPMENT_CALIBRATION_LABEL_MAX_LENGTH = 100;
/** Calibrations shown on an equipment page, latest first. */
export const EQUIPMENT_CALIBRATIONS_LIMIT = 200;
/** Decimals kept for a deviation, a tolerance or a range bound (`numeric(18, 6)`). */
export const EQUIPMENT_CALIBRATION_DECIMALS = 6;

const SCALE = 10n ** BigInt(EQUIPMENT_CALIBRATION_DECIMALS);
const DECIMAL = /^-?\d{1,12}(\.\d{1,6})?$/;

/** A decimal number written as text, at most 12 digits before the point and 6 after. */
export const calibrationDecimalSchema = z
  .string()
  .trim()
  .regex(DECIMAL, 'A number with at most 12 digits and 6 decimals');

/** Exact value of a decimal in millionths, for comparisons without rounding. */
export function decimalUnits(value: string): bigint {
  const negative = value.startsWith('-');
  const [whole = '0', fraction = ''] = value.replace('-', '').split('.');
  const units =
    BigInt(whole) * SCALE + BigInt(fraction.padEnd(EQUIPMENT_CALIBRATION_DECIMALS, '0'));
  return negative ? -units : units;
}

const abs = (value: bigint) => (value < 0n ? -value : value);

/**
 * Result of a calibration: within tolerance when the deviation found is within it;
 * adjusted when it was not, but the deviation left after adjustment is; out of tolerance
 * otherwise. The bounds are included.
 */
export function calibrationResult(input: {
  tolerance: string;
  asFoundDeviation: string;
  asLeftDeviation: string | null;
}): EquipmentCalibrationResult {
  const tolerance = abs(decimalUnits(input.tolerance));
  if (abs(decimalUnits(input.asFoundDeviation)) <= tolerance) return 'WITHIN_TOLERANCE';
  if (input.asLeftDeviation !== null && abs(decimalUnits(input.asLeftDeviation)) <= tolerance) {
    return 'ADJUSTED';
  }
  return 'OUT_OF_TOLERANCE';
}

/** Due day of a calibration: its day plus its interval. */
export const calibrationDueOn = (performedOn: string, intervalMonths: number): string =>
  addMonths(performedOn, intervalMonths);

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => (value === '' ? undefined : value));
const optionalDecimal = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value === '' ? undefined : value))
  .pipe(calibrationDecimalSchema.optional());

/**
 * Fields of `POST /equipment/:id/calibrations` (multipart: these fields and an optional
 * "file", the report). Numbers travel as text: they are decimals, never rounded.
 */
export const recordEquipmentCalibrationFieldsSchema = z
  .strictObject({
    id: clientIdSchema.optional(),
    performedOn: calendarDateSchema,
    performedBy: z.string().trim().min(1).max(EQUIPMENT_CHECK_PERFORMER_MAX_LENGTH),
    quantity: z.string().trim().min(1).max(EQUIPMENT_CALIBRATION_LABEL_MAX_LENGTH),
    unit: z.string().trim().min(1).max(EQUIPMENT_CALIBRATION_LABEL_MAX_LENGTH),
    rangeMin: optionalDecimal,
    rangeMax: optionalDecimal,
    tolerance: calibrationDecimalSchema.refine(
      (value) => DECIMAL.test(value) && decimalUnits(value) > 0n,
      { message: 'The tolerance is greater than zero' },
    ),
    asFoundDeviation: calibrationDecimalSchema,
    asLeftDeviation: optionalDecimal,
    intervalMonths: z.coerce.number().int().min(1).max(EQUIPMENT_CHECK_INTERVAL_MAX_MONTHS),
    observations: optionalText(EQUIPMENT_CALIBRATION_TEXT_MAX_LENGTH),
    correctsCalibrationId: z.uuid().optional(),
    correctionReason: optionalText(EQUIPMENT_CALIBRATION_TEXT_MAX_LENGTH),
  })
  .refine(
    (value) =>
      value.rangeMin === undefined ||
      value.rangeMax === undefined ||
      !DECIMAL.test(value.rangeMin) ||
      !DECIMAL.test(value.rangeMax) ||
      decimalUnits(value.rangeMin) < decimalUnits(value.rangeMax),
    { message: 'The range starts below its end', path: ['rangeMax'] },
  )
  .refine(
    (value) =>
      (value.correctsCalibrationId === undefined) === (value.correctionReason === undefined),
    {
      message: 'A correction names the calibration it replaces and its reason',
      path: ['correctionReason'],
    },
  );
export type RecordEquipmentCalibrationFields = z.infer<
  typeof recordEquipmentCalibrationFieldsSchema
>;

export const EQUIPMENT_CALIBRATION_DUE_FILTERS = ['overdue', 'soon'] as const;
export type EquipmentCalibrationDueFilter = (typeof EQUIPMENT_CALIBRATION_DUE_FILTERS)[number];

/**
 * `GET /equipment-calibrations/due`: instruments still in use never calibrated, out of
 * tolerance, overdue, or (with `soon`) due within `EQUIPMENT_CHECK_SOON_DAYS`.
 */
export const equipmentCalibrationDueQuerySchema = paginationQuerySchema.extend({
  state: z.enum(EQUIPMENT_CALIBRATION_DUE_FILTERS).default('soon'),
  siteId: z.uuid().optional(),
});
export type EquipmentCalibrationDueQuery = z.infer<typeof equipmentCalibrationDueQuerySchema>;

// ------------------------------------------------------------------------ rules

export const EQUIPMENT_CALIBRATION_STATES = [
  'CALIBRATED',
  'NEVER_CALIBRATED',
  'OVERDUE',
  'OUT_OF_TOLERANCE',
  'UNDER_REVIEW',
] as const;
export type EquipmentCalibrationState = (typeof EQUIPMENT_CALIBRATION_STATES)[number];

/** What `calibrationStateOn` needs of a calibration in force (not corrected). */
export interface CalibrationInForce {
  rank: number;
  performedOn: string;
  dueOn: string;
  result: EquipmentCalibrationResult;
}

const chronological = (a: CalibrationInForce, b: CalibrationInForce) =>
  a.performedOn === b.performedOn ? a.rank - b.rank : a.performedOn < b.performedOn ? -1 : 1;

/**
 * State of an instrument on a day, from its calibrations in force:
 * - `NEVER_CALIBRATED`: none on or before the day;
 * - `OUT_OF_TOLERANCE`: the last one on or before the day left it out of tolerance;
 * - `OVERDUE`: its due day is before the day;
 * - `UNDER_REVIEW`: the next one after the day found it out of tolerance, so a reading
 *   taken that day is to be reviewed;
 * - `CALIBRATED` otherwise.
 */
export function calibrationStateOn(
  calibrations: readonly CalibrationInForce[],
  day: string,
): EquipmentCalibrationState {
  const sorted = [...calibrations].sort(chronological);
  const before = sorted.filter((item) => item.performedOn <= day);
  const last = before.at(-1);
  if (!last) return 'NEVER_CALIBRATED';
  if (last.result === 'OUT_OF_TOLERANCE') return 'OUT_OF_TOLERANCE';
  if (last.dueOn < day) return 'OVERDUE';
  const next = sorted.find((item) => item.performedOn > day);
  if (next && EQUIPMENT_CALIBRATION_FOUND_OUT.includes(next.result)) return 'UNDER_REVIEW';
  return 'CALIBRATED';
}

/**
 * First day of the readings to review because of a calibration that found the instrument
 * out of tolerance: the day of the previous calibration in force, or `null` (since the
 * start) when there is none. `undefined` when nothing is to review.
 */
export function calibrationReviewFrom(
  calibrations: readonly CalibrationInForce[],
  calibration: CalibrationInForce,
): string | null | undefined {
  if (!EQUIPMENT_CALIBRATION_FOUND_OUT.includes(calibration.result)) return undefined;
  const earlier = [...calibrations]
    .sort(chronological)
    .filter((item) => chronological(item, calibration) < 0);
  return earlier.at(-1)?.performedOn ?? null;
}

/**
 * Calibration due state of an instrument today, from its current calibration (due day
 * and result kept by the database): never calibrated and out of tolerance come first.
 */
export type EquipmentCalibrationDueState =
  EquipmentCheckDueState | 'NEVER_CALIBRATED' | 'OUT_OF_TOLERANCE';

export function calibrationDueState(
  current: { dueOn: string | null; result: EquipmentCalibrationResult | null },
  today: string,
): EquipmentCalibrationDueState {
  if (current.dueOn === null) return 'NEVER_CALIBRATED';
  if (current.result === 'OUT_OF_TOLERANCE') return 'OUT_OF_TOLERANCE';
  return checkDueState(current.dueOn, today);
}

/** Last day of the "due soon" window, for the due list. */
export const calibrationSoonLimit = (today: string) => addDays(today, EQUIPMENT_CHECK_SOON_DAYS);

// ------------------------------------------------------------------------ views

export interface EquipmentCalibrationView {
  id: string;
  /** `EQP-0001-CAL3`: the equipment's number and the calibration's rank. */
  reference: string;
  performedOn: string;
  performedBy: string;
  quantity: string;
  unit: string;
  rangeMin: string | null;
  rangeMax: string | null;
  tolerance: string;
  asFoundDeviation: string;
  asLeftDeviation: string | null;
  result: EquipmentCalibrationResult;
  intervalMonths: number;
  dueOn: string;
  observations: string | null;
  corrects: { id: string; reference: string } | null;
  correctionReason: string | null;
  /** Corrected since by another calibration: no longer in force. */
  correctedBy: { id: string; reference: string } | null;
  /**
   * Found out of tolerance: readings taken after this day (`null`: since the start) and
   * before this calibration are to be reviewed. Absent otherwise.
   */
  reviewFrom?: string | null;
  report: { name: string; mediaType: string; sizeBytes: number } | null;
  recordedAt: string;
  recordedBy: { id: string; email: string };
}

/** `GET /equipment/:id/calibrations`. */
export interface EquipmentCalibrationsView {
  today: string;
  /** Whether the category of the equipment is a measuring instrument. */
  instrument: boolean;
  /** State today; `null` for an equipment that is not an instrument. */
  state: EquipmentCalibrationState | null;
  dueOn: string | null;
  dueState: EquipmentCalibrationDueState | null;
  calibrations: EquipmentCalibrationView[];
  canRecord: boolean;
}

export interface EquipmentCalibrationDueItem {
  equipment: { id: string; number: string; name: string; site: EquipmentSite };
  dueOn: string | null;
  result: EquipmentCalibrationResult | null;
  dueState: EquipmentCalibrationDueState;
}

/** Stable reasons carried in `details.reason` of calibration errors. */
export const EQUIPMENT_CALIBRATION_ERROR_REASONS = ['not_measuring_instrument'] as const;
export type EquipmentCalibrationErrorReason = (typeof EQUIPMENT_CALIBRATION_ERROR_REASONS)[number];
