import { z } from 'zod';
import { localizedLabelsSchema } from './incident-classification';
import { PERIOD_PATTERN, periodSchema, WORKED_HOURS_CATEGORIES } from './worked-hours';

/**
 * Indicators (lot P2-13, decision D-11). No formula is written in the code: each tenant
 * defines its indicators as configuration, versioned. A definition names what it counts
 * (the numerator), what it divides by (the denominator), the factor of a rate and the unit.
 * The code knows only the measures it can take on the data (incidents, actions,
 * inspections, worked hours) and the three ways to combine them.
 *
 * A result whose denominator is missing or zero is "not computable", with its reason:
 * never zero.
 */

/** Leading indicators measure prevention (actions, inspections); lagging ones, events. */
export const KPI_KINDS = ['LEADING', 'LAGGING'] as const;
export type KpiKind = (typeof KPI_KINDS)[number];

/**
 * - `COUNT`: the numerator alone.
 * - `RATE`: numerator × factor ÷ worked hours (frequency rates).
 * - `PERCENTAGE`: numerator × 100 ÷ denominator, two counts.
 */
export const KPI_FORMULAS = ['COUNT', 'RATE', 'PERCENTAGE'] as const;
export type KpiFormula = (typeof KPI_FORMULAS)[number];

/**
 * What the data can be asked for, each on the sites of the scope and the months of the
 * period, every month read on the calendar of its site:
 * - `INCIDENTS`: incidents that occurred in the period, submitted and not rejected, of the
 *   event types and severities named by their codes (none named: all). The qualified
 *   classification wins over the declared one.
 * - `ACTIONS_DUE`: corrective and preventive actions due in the period, not cancelled;
 *   `completedOnTime` keeps those completed on or before their due date.
 * - `INSPECTIONS_PLANNED`: inspections planned in the period, not cancelled; `completed`
 *   keeps those completed.
 * - `WORKED_HOURS`: the hours of the population; a denominator only.
 */
export const KPI_SOURCES = [
  'INCIDENTS',
  'ACTIONS_DUE',
  'INSPECTIONS_PLANNED',
  'WORKED_HOURS',
] as const;
export type KpiSource = (typeof KPI_SOURCES)[number];

/** The population of worked hours: both categories, or one. */
export const KPI_POPULATIONS = ['ALL', ...WORKED_HOURS_CATEGORIES] as const;
export type KpiPopulation = (typeof KPI_POPULATIONS)[number];

/** Highest factor accepted (a rate per billion hours would already be unusual). */
export const KPI_FACTOR_MAX = 1_000_000_000;
/** Longest period of one computation, in months. */
export const KPI_PERIOD_MAX_MONTHS = 24;
export const KPI_CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{1,31}$/;

const classificationCodes = z
  .array(z.string().trim().min(1).max(32))
  .max(20)
  .refine((codes) => new Set(codes).size === codes.length, { message: 'duplicate code' });

export const kpiMeasureSchema = z.discriminatedUnion('source', [
  z.strictObject({
    source: z.literal('INCIDENTS'),
    eventTypes: classificationCodes,
    severities: classificationCodes,
  }),
  z.strictObject({ source: z.literal('ACTIONS_DUE'), completedOnTime: z.boolean() }),
  z.strictObject({ source: z.literal('INSPECTIONS_PLANNED'), completed: z.boolean() }),
  z.strictObject({ source: z.literal('WORKED_HOURS'), population: z.enum(KPI_POPULATIONS) }),
]);
export type KpiMeasure = z.infer<typeof kpiMeasureSchema>;

/** Why a definition is incomplete or incoherent (`kpiDefinitionGaps`). */
export const KPI_DEFINITION_GAPS = [
  'count_with_denominator',
  'count_with_factor',
  'hours_as_numerator',
  'rate_needs_hours',
  'rate_needs_factor',
  'percentage_needs_count',
  'percentage_with_factor',
] as const;
export type KpiDefinitionGap = (typeof KPI_DEFINITION_GAPS)[number];

const kpiContentObject = z.strictObject({
  name: localizedLabelsSchema,
  unit: localizedLabelsSchema,
  kind: z.enum(KPI_KINDS),
  formula: z.enum(KPI_FORMULAS),
  numerator: kpiMeasureSchema,
  denominator: kpiMeasureSchema.nullable(),
  /** Hours the rate is expressed per (200 000, 1 000 000…): chosen by the tenant, no default. */
  factor: z.number().int().min(1).max(KPI_FACTOR_MAX).nullable(),
  decimals: z.number().int().min(0).max(4),
});
export type KpiDefinitionContent = z.infer<typeof kpiContentObject>;

/** What does not hold together in a definition; empty when it can be saved. */
export function kpiDefinitionGaps(content: KpiDefinitionContent): KpiDefinitionGap[] {
  const gaps: KpiDefinitionGap[] = [];
  const isHours = (measure: KpiMeasure | null) => measure?.source === 'WORKED_HOURS';
  if (isHours(content.numerator)) gaps.push('hours_as_numerator');
  if (content.formula === 'COUNT') {
    if (content.denominator) gaps.push('count_with_denominator');
    if (content.factor !== null) gaps.push('count_with_factor');
  }
  if (content.formula === 'RATE') {
    if (!isHours(content.denominator)) gaps.push('rate_needs_hours');
    if (content.factor === null) gaps.push('rate_needs_factor');
  }
  if (content.formula === 'PERCENTAGE') {
    if (!content.denominator || isHours(content.denominator)) gaps.push('percentage_needs_count');
    if (content.factor !== null) gaps.push('percentage_with_factor');
  }
  return gaps;
}

export const kpiDefinitionContentSchema = kpiContentObject.superRefine((content, context) => {
  for (const gap of kpiDefinitionGaps(content)) {
    context.addIssue({ code: 'custom', message: gap, path: ['formula'] });
  }
});

/** `POST /kpi/definitions`: a new indicator and its version 1. */
export const createKpiDefinitionSchema = z.strictObject({
  id: z.uuid().optional(),
  code: z.string().trim().toUpperCase().regex(KPI_CODE_PATTERN),
  effectiveFrom: periodSchema,
  content: kpiDefinitionContentSchema,
});
export type CreateKpiDefinitionRequest = z.infer<typeof createKpiDefinitionSchema>;

/**
 * `POST /kpi/definitions/:id/versions`: changing a definition creates a version. It
 * applies from its month on; the months before keep the versions then in force.
 */
export const createKpiVersionSchema = z.strictObject({
  version: z.number().int().positive(),
  effectiveFrom: periodSchema,
  content: kpiDefinitionContentSchema,
});
export type CreateKpiVersionRequest = z.infer<typeof createKpiVersionSchema>;

/** `POST /kpi/definitions/:id/archive` and `…/restore`. */
export const kpiArchiveSchema = z.strictObject({ version: z.number().int().positive() });
export type KpiArchiveRequest = z.infer<typeof kpiArchiveSchema>;

/** `GET /kpi/results`: one result per indicator, over the months `from` to `to`. */
export const kpiResultsQuerySchema = z
  .strictObject({
    from: periodSchema,
    to: periodSchema,
    siteId: z.uuid().optional(),
    definitionId: z.uuid().optional(),
  })
  .refine((query) => query.from <= query.to, { message: 'from after to', path: ['from'] })
  .refine((query) => monthsBetween(query.from, query.to).length <= KPI_PERIOD_MAX_MONTHS, {
    message: 'period too long',
    path: ['to'],
  });
export type KpiResultsQuery = z.infer<typeof kpiResultsQuerySchema>;

/** The months from `from` to `to`, both included: `2026-11`, `2026-12`, `2027-01`. */
export function monthsBetween(from: string, to: string): string[] {
  if (!PERIOD_PATTERN.test(from) || !PERIOD_PATTERN.test(to)) return [];
  const index = (period: string) => {
    const [year, month] = period.split('-').map(Number) as [number, number];
    return year * 12 + month - 1;
  };
  const months: string[] = [];
  for (let at = index(from); at <= index(to) && months.length <= KPI_PERIOD_MAX_MONTHS; at += 1) {
    months.push(`${String(Math.floor(at / 12))}-${String((at % 12) + 1).padStart(2, '0')}`);
  }
  return months;
}

/**
 * The version that applies to a period: the latest one in force at its last month. A
 * version applies from its `effectiveFrom` month; each version starts no earlier than the
 * one before, so a later number always wins.
 */
export function applicableVersion<T extends { number: number; effectiveFrom: string }>(
  versions: readonly T[],
  lastMonth: string,
): T | undefined {
  return versions
    .filter((version) => version.effectiveFrom <= lastMonth)
    .reduce<T | undefined>(
      (best, version) => (best && best.number > version.number ? best : version),
      undefined,
    );
}

/** Why a result has no value. */
export const KPI_NOT_COMPUTABLE_REASONS = [
  /** No version of the definition is in force at the end of the period. */
  'no_version',
  /** The scope holds no site. */
  'no_site',
  /** The period ends after the current month of a site of the scope. */
  'future_period',
  /** Worked hours are not entered for some site, month and population (`missing`). */
  'hours_missing',
  /** The denominator is zero. */
  'denominator_zero',
] as const;
export type KpiNotComputableReason = (typeof KPI_NOT_COMPUTABLE_REASONS)[number];

export type KpiComputation =
  { value: number; reason: null } | { value: null; reason: 'hours_missing' | 'denominator_zero' };

/**
 * The value of an indicator from its numerator and denominator. A denominator not
 * measured (`null`: hours missing) or zero gives no value, never zero.
 */
export function computeKpi(
  content: Pick<KpiDefinitionContent, 'formula' | 'factor'>,
  numerator: number,
  denominator: number | null,
): KpiComputation {
  if (content.formula === 'COUNT') return { value: numerator, reason: null };
  if (denominator === null) return { value: null, reason: 'hours_missing' };
  if (denominator === 0) return { value: null, reason: 'denominator_zero' };
  const multiplier = content.formula === 'RATE' ? (content.factor ?? Number.NaN) : 100;
  return { value: (numerator * multiplier) / denominator, reason: null };
}

/** `details.reason` of a refusal of the indicator routes. */
export const KPI_ERROR_REASONS = [
  'code_taken',
  'id_taken',
  'stale_version',
  'not_editable',
  /** A new version cannot apply before the previous one. */
  'effective_before_previous',
  /** A classification code named by the definition does not exist (`details.codes`). */
  'unknown_classification',
  /** Records are listed for a count only, never for worked hours. */
  'not_a_count',
  /** The definition has no denominator to list. */
  'no_denominator',
] as const;
export type KpiErrorReason = (typeof KPI_ERROR_REASONS)[number];

export interface KpiVersionView {
  id: string;
  number: number;
  effectiveFrom: string;
  content: KpiDefinitionContent;
  createdAt: string;
  createdByEmail: string | null;
}

export interface KpiDefinitionSummary {
  id: string;
  code: string;
  archived: boolean;
  /** The latest version. */
  latest: KpiVersionView;
  version: number;
}

export interface KpiDefinitionView extends KpiDefinitionSummary {
  /** Every version, latest first. */
  versions: KpiVersionView[];
  /** The caller may change the definition (`kpi:manage` on the whole tenant). */
  canManage: boolean;
}

export interface KpiMissingHours {
  siteId: string;
  siteCode: string;
  period: string;
  categories: (typeof WORKED_HOURS_CATEGORIES)[number][];
}

/** One month of a result, computed with the version in force that month. */
export interface KpiMonthResult {
  period: string;
  /** The number of the version used that month; `null` when none is in force. */
  versionNumber: number | null;
  numerator: number | null;
  denominator: number | null;
  value: number | null;
  reason: KpiNotComputableReason | null;
}

export interface KpiResult {
  definitionId: string;
  code: string;
  /** The version used, with its content; `null` when none is in force. */
  version: {
    id: string;
    number: number;
    effectiveFrom: string;
    content: KpiDefinitionContent;
  } | null;
  period: { from: string; to: string };
  /** The sites measured: the caller's scope, narrowed to the site asked. */
  siteIds: string[];
  numerator: number | null;
  denominator: number | null;
  value: number | null;
  reason: KpiNotComputableReason | null;
  /** With `hours_missing`: what is not entered (at most `KPI_MISSING_LIMIT`). */
  missing: KpiMissingHours[];
  /**
   * Month by month, each with its own version; empty when the whole period is not
   * computable for a reason that is not the month's own (no site, period not over).
   */
  months: KpiMonthResult[];
}

/** At most this many missing entries are listed in one result. */
export const KPI_MISSING_LIMIT = 50;

export interface KpiResultsView {
  from: string;
  to: string;
  /** The sites of the caller's scope, to choose from. */
  sites: { id: string; code: string; name: string }[];
  results: KpiResult[];
}

/** Which measure of a definition to list the records of. */
export const KPI_RECORD_MEASURES = ['numerator', 'denominator'] as const;
export type KpiRecordMeasure = (typeof KPI_RECORD_MEASURES)[number];

/** `GET /kpi/records`: the records counted by a measure of an indicator over a period. */
export const kpiRecordsQuerySchema = z
  .strictObject({
    definitionId: z.uuid(),
    from: periodSchema,
    to: periodSchema,
    siteId: z.uuid().optional(),
    measure: z.enum(KPI_RECORD_MEASURES).default('numerator'),
  })
  .refine((query) => query.from <= query.to, { message: 'from after to', path: ['from'] })
  .refine((query) => monthsBetween(query.from, query.to).length <= KPI_PERIOD_MAX_MONTHS, {
    message: 'period too long',
    path: ['to'],
  });
export type KpiRecordsQuery = z.infer<typeof kpiRecordsQuerySchema>;

/** At most this many records are listed; the total is always given. */
export const KPI_RECORDS_LIMIT = 100;

export const KPI_RECORD_TYPES = ['INCIDENT', 'CAPA', 'INSPECTION'] as const;
export type KpiRecordType = (typeof KPI_RECORD_TYPES)[number];

/** A record counted by an indicator, enough to find it. */
export interface KpiRecord {
  type: KpiRecordType;
  id: string;
  number: string;
  title: string | null;
  status: string;
  siteCode: string;
  /** When it counts: occurrence (date and time), due date or planned date (`AAAA-MM-JJ`). */
  date: string;
  timeZone: string;
}

export interface KpiRecordsView {
  definitionId: string;
  code: string;
  version: KpiResult['version'];
  measure: KpiRecordMeasure;
  period: { from: string; to: string };
  /** How many the indicator counts on the caller's scope; `null` when none is in force. */
  counted: number | null;
  /**
   * The records the caller may also read in their own domain (at most
   * `KPI_RECORDS_LIMIT`), oldest first; `visibleTotal` counts them all.
   */
  items: KpiRecord[];
  visibleTotal: number;
  /** Counted but on sites where the caller cannot read the domain: never shown. */
  hidden: number;
}
