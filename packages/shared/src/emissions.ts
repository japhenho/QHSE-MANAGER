import { z } from 'zod';
import { calendarDateSchema } from './capa';
import {
  calibrationDecimalSchema,
  decimalUnits,
  type EquipmentCalibrationState,
} from './equipment-calibrations';
import { type LocalizedLabels, localizedLabelsSchema } from './incident-classification';
import { ARCHIVE_FILTERS, clientIdSchema } from './organization';
import { paginationQuerySchema } from './pagination';
import { qualificationTypeCodeSchema } from './qualifications';

/**
 * Emissions and discharges (lot P4-08, decision D-18 provisional, option A).
 *
 * Parameters are data of the tenant (immutable code and unit, FR/EN labels); measuring
 * points belong to a site. A limit is set for a point and a parameter from a day of the
 * site calendar, with its origin entered by the client: no legal limit value lives in the
 * code, the seed or the tests. Limits and readings are recorded once and never changed.
 *
 * A reading compares its value with the limit in force on its day (`emissionLimitInForce`);
 * the database picks that limit, copies its bounds and computes the result, which then
 * stays frozen: a limit added later never changes a past result. A mistake is corrected
 * by a new reading that names the one it replaces, with a reason. An instrument used for
 * a reading is a measuring instrument of the site; its calibration state on the day of
 * the reading is kept and flagged when it is not calibrated.
 */
export const EMISSION_POINT_KINDS = ['AIR', 'LIQUID', 'GROUNDWATER'] as const;
export type EmissionPointKind = (typeof EMISSION_POINT_KINDS)[number];

/** Result of a reading against the limit in force on its day. */
export const EMISSION_RESULTS = ['WITHIN', 'EXCEEDED', 'NO_LIMIT'] as const;
export type EmissionResult = (typeof EMISSION_RESULTS)[number];

/** Number of a reading: `MES-0001`, drawn by the server. */
export const EMISSION_READING_NUMBER_DEFAULTS = { prefix: 'MES', padding: 4 } as const;
export const EMISSION_TEXT_MAX_LENGTH = 200;
export const EMISSION_NOTES_MAX_LENGTH = 2000;
export const EMISSION_UNIT_MAX_LENGTH = 30;
/** Parameters listed at most; a tenant keeps a short list. */
export const EMISSION_PARAMETERS_LIMIT = 500;
/** Points of a list page at most. */
export const EMISSION_POINTS_LIMIT = 500;
/** Readings shown on a point page, latest first. */
export const EMISSION_POINT_READINGS_LIMIT = 50;

/** A value, a bound: exact decimal text, never rounded (`numeric(18, 6)`). */
export const emissionValueSchema = calibrationDecimalSchema;

/** Bounds of a limit; at least one. */
export interface EmissionBounds {
  minValue: string | null;
  maxValue: string | null;
}

/** What `emissionLimitInForce` needs of a limit. */
export interface EmissionLimitDated extends EmissionBounds {
  effectiveFrom: string;
}

/**
 * Result of a value against the bounds of a limit, bounds included in the allowed range;
 * `NO_LIMIT` without a limit.
 */
export function emissionLimitResult(value: string, limit: EmissionBounds | null): EmissionResult {
  if (!limit) return 'NO_LIMIT';
  const units = decimalUnits(value);
  if (limit.maxValue !== null && units > decimalUnits(limit.maxValue)) return 'EXCEEDED';
  if (limit.minValue !== null && units < decimalUnits(limit.minValue)) return 'EXCEEDED';
  return 'WITHIN';
}

/** The limit in force on a day: the latest one effective on or before it. */
export function emissionLimitInForce<T extends EmissionLimitDated>(
  limits: readonly T[],
  day: string,
): T | null {
  let found: T | null = null;
  for (const limit of limits) {
    if (limit.effectiveFrom > day) continue;
    if (!found || limit.effectiveFrom > found.effectiveFrom) found = limit;
  }
  return found;
}

/** An instrument whose state on the day of a reading calls for a review. */
export const emissionInstrumentFlagged = (state: EquipmentCalibrationState | null): boolean =>
  state !== null && state !== 'CALIBRATED';

const version = z.number().int().min(1);
const text = z.string().trim().min(1).max(EMISSION_TEXT_MAX_LENGTH);
const notes = z.string().trim().min(1).max(EMISSION_NOTES_MAX_LENGTH).nullable().optional();
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => (value === '' ? undefined : value));

/** `POST /emission-parameters`. Code and unit never change: readings rely on them. */
export const createEmissionParameterSchema = z.strictObject({
  id: clientIdSchema.optional(),
  code: qualificationTypeCodeSchema,
  labels: localizedLabelsSchema,
  unit: z.string().trim().min(1).max(EMISSION_UNIT_MAX_LENGTH),
});
export type CreateEmissionParameterRequest = z.infer<typeof createEmissionParameterSchema>;

/** `PATCH /emission-parameters/:id`: labels only. */
export const updateEmissionParameterSchema = z.strictObject({
  version,
  labels: localizedLabelsSchema,
});
export type UpdateEmissionParameterRequest = z.infer<typeof updateEmissionParameterSchema>;

/** `GET /emission-parameters`. */
export const emissionParameterListQuerySchema = z.strictObject({
  status: z.enum(ARCHIVE_FILTERS).default('active'),
});
export type EmissionParameterListQuery = z.infer<typeof emissionParameterListQuerySchema>;

/** `POST /emission-points`. Site and code never change. */
export const createEmissionPointSchema = z.strictObject({
  id: clientIdSchema.optional(),
  siteId: z.uuid(),
  code: qualificationTypeCodeSchema,
  name: text,
  kind: z.enum(EMISSION_POINT_KINDS),
  description: notes,
});
export type CreateEmissionPointRequest = z.infer<typeof createEmissionPointSchema>;

/** `PATCH /emission-points/:id`. */
export const updateEmissionPointSchema = z
  .strictObject({
    version,
    name: text.optional(),
    kind: z.enum(EMISSION_POINT_KINDS).optional(),
    description: notes,
  })
  .refine((value) => Object.keys(value).length > 1, { message: 'Nothing to change' });
export type UpdateEmissionPointRequest = z.infer<typeof updateEmissionPointSchema>;

/** `POST /emission-points/:id/archive|restore`. */
export const emissionPointArchiveSchema = z.strictObject({ version });
export type EmissionPointArchiveRequest = z.infer<typeof emissionPointArchiveSchema>;

/** `GET /emission-points`. */
export const emissionPointListQuerySchema = z.strictObject({
  siteId: z.uuid().optional(),
  kind: z.enum(EMISSION_POINT_KINDS).optional(),
  status: z.enum(ARCHIVE_FILTERS).default('active'),
  search: z.string().trim().max(100).optional(),
});
export type EmissionPointListQuery = z.infer<typeof emissionPointListQuerySchema>;

/**
 * `POST /emission-points/:id/limits`: a limit from a day, for a parameter, with its
 * origin (the permit or the decision the client relies on). At least one bound; the
 * minimum is never above the maximum.
 */
export const createEmissionLimitSchema = z
  .strictObject({
    id: clientIdSchema.optional(),
    parameterId: z.uuid(),
    effectiveFrom: calendarDateSchema,
    minValue: emissionValueSchema.nullable().optional(),
    maxValue: emissionValueSchema.nullable().optional(),
    origin: text,
  })
  .refine((value) => (value.minValue ?? null) !== null || (value.maxValue ?? null) !== null, {
    message: 'A limit has a minimum or a maximum',
    path: ['maxValue'],
  })
  .refine(
    (value) =>
      !value.minValue ||
      !value.maxValue ||
      // Protected: `refine` runs even when a bound failed its own check.
      !emissionValueSchema.safeParse(value.minValue).success ||
      !emissionValueSchema.safeParse(value.maxValue).success ||
      decimalUnits(value.minValue) <= decimalUnits(value.maxValue),
    { message: 'The minimum is not above the maximum', path: ['minValue'] },
  );
export type CreateEmissionLimitRequest = z.infer<typeof createEmissionLimitSchema>;

/**
 * Fields of `POST /emission-readings` (multipart: these fields and an optional "file",
 * the laboratory report). The value travels as text: a decimal, never rounded.
 */
export const recordEmissionReadingFieldsSchema = z
  .strictObject({
    id: clientIdSchema.optional(),
    pointId: z.uuid(),
    parameterId: z.uuid(),
    sampledOn: calendarDateSchema,
    value: z.string().trim().pipe(emissionValueSchema),
    method: optionalText(EMISSION_TEXT_MAX_LENGTH),
    laboratory: optionalText(EMISSION_TEXT_MAX_LENGTH),
    equipmentId: z
      .string()
      .trim()
      .optional()
      .transform((value) => (value === '' ? undefined : value))
      .pipe(z.uuid().optional()),
    notes: optionalText(EMISSION_NOTES_MAX_LENGTH),
    correctsReadingId: z
      .string()
      .trim()
      .optional()
      .transform((value) => (value === '' ? undefined : value))
      .pipe(z.uuid().optional()),
    correctionReason: optionalText(EMISSION_NOTES_MAX_LENGTH),
  })
  .refine((value) => !value.correctsReadingId || Boolean(value.correctionReason), {
    message: 'A correction has a reason',
    path: ['correctionReason'],
  })
  .refine((value) => Boolean(value.correctsReadingId) || !value.correctionReason, {
    message: 'Only a correction has a reason',
    path: ['correctionReason'],
  });
export type RecordEmissionReadingFields = z.infer<typeof recordEmissionReadingFieldsSchema>;

/** `GET /emission-readings`. */
export const emissionReadingListQuerySchema = paginationQuerySchema.extend({
  siteId: z.uuid().optional(),
  pointId: z.uuid().optional(),
  parameterId: z.uuid().optional(),
  result: z.enum(EMISSION_RESULTS).optional(),
  /** Readings taken with an instrument that was not calibrated on their day. */
  flagged: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
  /** Corrected readings are left out unless asked for. */
  includeCorrected: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
  from: calendarDateSchema.optional(),
  to: calendarDateSchema.optional(),
});
export type EmissionReadingListQuery = z.infer<typeof emissionReadingListQuerySchema>;

/** `GET /emission-readings/options?pointId=`. */
export const emissionReadingOptionsQuerySchema = z.strictObject({ pointId: z.uuid() });
export type EmissionReadingOptionsQuery = z.infer<typeof emissionReadingOptionsQuerySchema>;

// ------------------------------------------------------------------ views

export interface EmissionParameterView {
  id: string;
  code: string;
  labels: Partial<LocalizedLabels>;
  unit: string;
  version: number;
  createdAt: string;
  archivedAt: string | null;
}

export interface EmissionParameterList {
  items: EmissionParameterView[];
  /** Whether the caller may configure the parameters (`emission-parameter:manage`). */
  canManage: boolean;
}

export type EmissionParameterSummary = Pick<
  EmissionParameterView,
  'id' | 'code' | 'labels' | 'unit'
>;

export interface EmissionSite {
  id: string;
  name: string;
  /** IANA zone of the site: its calendar dates limits and readings. */
  timeZone: string;
  companyName: string;
}

export interface EmissionUser {
  id: string;
  email: string;
}

export interface EmissionPointSummary {
  id: string;
  code: string;
  name: string;
  kind: EmissionPointKind;
  site: EmissionSite;
  archivedAt: string | null;
}

export interface EmissionLimitView extends EmissionBounds {
  id: string;
  parameter: EmissionParameterSummary;
  effectiveFrom: string;
  origin: string;
  createdAt: string;
  createdBy: EmissionUser;
  /** Whether it is the limit in force today for its parameter. */
  inForce: boolean;
}

export interface EmissionPointView extends EmissionPointSummary {
  description: string | null;
  version: number;
  createdAt: string;
  /** Today on the clocks of the site. */
  today: string;
  /** All limits, latest first; the one in force for each parameter is marked. */
  limits: EmissionLimitView[];
  /** Latest readings of the point (corrected ones included, marked). */
  readings: EmissionReadingSummary[];
  /** `emission:manage` on its site: edit, archive, set limits. */
  canManage: boolean;
  /** `emission:record` on its site, point active. */
  canRecord: boolean;
}

/** `GET /emission-points/options`: sites where the caller manages points. */
export interface EmissionPointFormOptions {
  sites: EmissionSite[];
}

export interface EmissionInstrument {
  id: string;
  number: string;
  name: string;
}

export interface EmissionReadingRef {
  id: string;
  number: string;
}

export interface EmissionReadingSummary {
  id: string;
  number: string;
  point: Pick<EmissionPointSummary, 'id' | 'code' | 'name' | 'kind'>;
  site: EmissionSite;
  parameter: EmissionParameterSummary;
  sampledOn: string;
  value: string;
  /** Bounds of the limit in force on the day, frozen at recording; null without a limit. */
  limit: (EmissionBounds & { id: string; effectiveFrom: string }) | null;
  result: EmissionResult;
  /** Calibration state of the instrument on the day, frozen at recording. */
  instrumentState: EquipmentCalibrationState | null;
  instrumentFlagged: boolean;
  /** The reading that corrects this one, if any. */
  correctedBy: EmissionReadingRef | null;
}

export interface EmissionReadingView extends EmissionReadingSummary {
  method: string | null;
  laboratory: string | null;
  instrument: EmissionInstrument | null;
  /**
   * State of the instrument on the day as known today: a later calibration that found it
   * out of tolerance puts the reading under review.
   */
  instrumentStateNow: EquipmentCalibrationState | null;
  notes: string | null;
  limitOrigin: string | null;
  corrects: EmissionReadingRef | null;
  correctionReason: string | null;
  report: { name: string; mediaType: string; sizeBytes: number } | null;
  recordedAt: string;
  recordedBy: EmissionUser;
  /** `emission:record` on its site, not corrected yet, point and parameter active. */
  canCorrect: boolean;
  /** An exceedance not corrected: source of corrective actions. */
  actionable: boolean;
}

/** `GET /emission-readings/options`: what a reading of a point may name. */
export interface EmissionReadingFormOptions {
  point: EmissionPointSummary;
  today: string;
  parameters: EmissionParameterView[];
  /** Limits of the point, to show the bounds while entering a value. */
  limits: EmissionLimitView[];
  /** Measuring instruments of the site still in use. */
  instruments: EmissionInstrument[];
}

/** One line of a point's history, read from the audit log. */
export interface EmissionPointHistoryEntry {
  id: string;
  occurredAt: string;
  action: string;
  actorEmail: string | null;
  /** Reading or limit concerned, as metadata says. */
  reference: string | null;
  reason: string | null;
  changes: string[];
}

/** Stable reasons carried in `details.reason` of emission errors. */
export const EMISSION_ERROR_REASONS = [
  'parameter_code_taken',
  'point_code_taken',
  'parameter_archived',
  'point_archived',
  'site_archived',
  'limit_date_taken',
  'future_date',
  'instrument_unknown',
  'not_correctable',
  'correction_mismatch',
  'stale_version',
  'id_taken',
  'outside_scope',
] as const;
export type EmissionErrorReason = (typeof EMISSION_ERROR_REASONS)[number];
