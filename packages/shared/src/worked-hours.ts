import { z } from 'zod';
import { todayIn } from './capa';

/**
 * Worked hours (lot P2-12, decision D-11): the denominator of every rate. Hours are
 * entered per site, month and population category, whole hours. The company comes from
 * the site. Until the contractors module (Phase 3), contractors are one aggregate
 * category. A month without an entry is "not entered", which is not "zero hours": the
 * KPI engine (P2-13) says "not computable" for the first, computes with the second.
 */
export const WORKED_HOURS_CATEGORIES = ['OWN_STAFF', 'CONTRACTORS'] as const;
export type WorkedHoursCategory = (typeof WORKED_HOURS_CATEGORIES)[number];

/**
 * Above this, a monthly entry for one site and one category is refused as aberrant:
 * about 28 000 people working full time for a month. A real site above it is unlikely
 * in the target market; the limit is a guard against a typing error (a missing
 * separator, hours entered as minutes), not a business rule.
 */
export const WORKED_HOURS_MAX = 5_000_000;

/** At most this many lines in one import file (one site × 12 months × 2 categories is 24). */
export const WORKED_HOURS_IMPORT_MAX_LINES = 2_000;
/** At most this many characters in one import file. */
export const WORKED_HOURS_IMPORT_MAX_LENGTH = 200_000;
export const WORKED_HOURS_REASON_MAX_LENGTH = 1_000;

/** A month: `2026-11`. */
export const PERIOD_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
export const periodSchema = z.string().regex(PERIOD_PATTERN);

/** The month of a site at this instant, on its clocks: `2026-12`. */
export function currentPeriod(timeZone: string, now: Date): string {
  return todayIn(timeZone, now).slice(0, 7);
}

/** A period still to come on the site's clocks: hours cannot be entered for it yet. */
export function isFuturePeriod(period: string, timeZone: string, now: Date): boolean {
  return period > currentPeriod(timeZone, now);
}

/** The twelve periods of a year, January first. */
export function periodsOfYear(year: number): string[] {
  return Array.from(
    { length: 12 },
    (_, index) => `${String(year)}-${String(index + 1).padStart(2, '0')}`,
  );
}

const hours = z.number().int().min(0).max(WORKED_HOURS_MAX);
const reason = z.string().trim().min(1).max(WORKED_HOURS_REASON_MAX_LENGTH);

/**
 * Entering the hours of a site, a month and a category. The first entry sends
 * `version: null`; a second entry corrects the first and sends the version it read.
 * On a validated month, a correction needs `worked-hours:validate` and a reason.
 */
export const workedHoursEntrySchema = z.object({
  siteId: z.uuid(),
  period: periodSchema,
  category: z.enum(WORKED_HOURS_CATEGORIES),
  hours,
  version: z.number().int().positive().nullable(),
  reason: reason.optional(),
});
export type WorkedHoursEntryRequest = z.infer<typeof workedHoursEntrySchema>;

export const workedHoursQuerySchema = z.object({
  year: z.coerce.number().int().min(2000).max(2100),
  siteId: z.uuid().optional(),
});
export type WorkedHoursQuery = z.infer<typeof workedHoursQuerySchema>;

/** Validating a month of a site: its entries are then locked. */
export const workedHoursValidationSchema = z.object({
  siteId: z.uuid(),
  period: periodSchema,
});
export type WorkedHoursValidationRequest = z.infer<typeof workedHoursValidationSchema>;

/** An import: the text of a CSV file, read by the browser. */
export const workedHoursImportSchema = z.object({
  content: z.string().min(1).max(WORKED_HOURS_IMPORT_MAX_LENGTH),
});
export type WorkedHoursImportRequest = z.infer<typeof workedHoursImportSchema>;

export interface WorkedHoursEntryView {
  id: string;
  category: WorkedHoursCategory;
  hours: number;
  version: number;
  updatedAt: string;
  updatedByEmail: string | null;
}

export interface WorkedHoursPeriodView {
  period: string;
  /** One per category entered; a missing category is "not entered". */
  entries: WorkedHoursEntryView[];
  validated: { at: string; byEmail: string | null } | null;
  /** The month has not started yet on the site's clocks. */
  future: boolean;
}

export interface WorkedHoursSiteView {
  siteId: string;
  siteCode: string;
  siteName: string;
  companyId: string;
  companyName: string;
  timeZone: string;
  /** The caller may enter hours on this site (`worked-hours:manage`). */
  canManage: boolean;
  /** The caller may validate a month and correct a validated one (`worked-hours:validate`). */
  canValidate: boolean;
  periods: WorkedHoursPeriodView[];
}

export interface WorkedHoursYearView {
  year: number;
  sites: WorkedHoursSiteView[];
}

/** `details.reason` of a refusal (409, 400 or 422) of the worked hours routes. */
export const WORKED_HOURS_ERROR_REASONS = [
  'stale_version',
  'future_period',
  /** The month is validated: correcting it needs `worked-hours:validate` and a reason. */
  'period_validated',
  'reason_required',
  'already_validated',
  /** Validating needs every category entered (zero counts, nothing does not). */
  'period_incomplete',
  /** An import file holds faulty lines: nothing was applied (`details.errors`). */
  'import_invalid',
  /** The month has a detail by contractor (P3-12): its contractors hours are their sum. */
  'contractor_detail_entered',
  'contractor_unavailable',
] as const;
export type WorkedHoursErrorReason = (typeof WORKED_HOURS_ERROR_REASONS)[number];

// ------------------------------------------------------------------ import

/** Why a line of an import file is refused. */
export const WORKED_HOURS_IMPORT_ERRORS = [
  'header',
  'columns',
  'site',
  'period',
  'future_period',
  'category',
  'hours',
  'duplicate',
  'validated_period',
  'too_many_lines',
  'empty',
  /** Contractors hours of a month detailed by contractor (P3-12). */
  'contractor_detail',
] as const;
export type WorkedHoursImportError = (typeof WORKED_HOURS_IMPORT_ERRORS)[number];

export interface WorkedHoursImportLineError {
  /** Line of the file, counted from 1 (the header is line 1). */
  line: number;
  reason: WorkedHoursImportError;
}

export interface WorkedHoursImportLine {
  line: number;
  siteCode: string;
  period: string;
  category: WorkedHoursCategory;
  hours: number;
}

/** What the server answers to an import that was applied. */
export interface WorkedHoursImportResult {
  lines: number;
  /** Entries created or whose value changed. */
  changed: number;
  /** Entries already holding the value of the file: replaying a file changes nothing. */
  unchanged: number;
}

/** Column names accepted in the header, French or English, case and accents ignored. */
const HEADERS: Record<'site' | 'period' | 'category' | 'hours', readonly string[]> = {
  site: ['site', 'code site', 'site code'],
  period: ['periode', 'period', 'mois', 'month'],
  category: ['categorie', 'category', 'population'],
  hours: ['heures', 'hours', 'heures travaillees', 'worked hours'],
};

/** Category words accepted, French or English, besides the codes. */
const CATEGORY_WORDS: Record<string, WorkedHoursCategory> = {
  own_staff: 'OWN_STAFF',
  'personnel propre': 'OWN_STAFF',
  personnel: 'OWN_STAFF',
  'own staff': 'OWN_STAFF',
  employees: 'OWN_STAFF',
  contractors: 'CONTRACTORS',
  'sous-traitants': 'CONTRACTORS',
  'sous-traitant': 'CONTRACTORS',
  'sous traitants': 'CONTRACTORS',
  contractor: 'CONTRACTORS',
};

const fold = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();

/** A cell, without the quotes a spreadsheet may add (no separator inside these values). */
const cell = (value: string) =>
  value
    .trim()
    .replace(/^"(.*)"$/, '$1')
    .trim();

/**
 * Reads an import file: a header naming the four columns in any order (French or
 * English), then one line per site, month and category. Separator `;` (a spreadsheet
 * set to French) or `,`, BOM and blank lines ignored, hours written with or without
 * spaces between thousands. It checks the form only; the server then checks each site
 * (in the caller's scope), the future months and the validated ones.
 */
export function parseWorkedHoursCsv(content: string): {
  lines: WorkedHoursImportLine[];
  errors: WorkedHoursImportLineError[];
} {
  const rows = content
    .replace(/^\uFEFF/, '')
    .split(/\r\n|\n|\r/)
    .map((text, index) => ({ text, line: index + 1 }))
    .filter((row) => row.text.trim() !== '');
  const [header, ...body] = rows;
  if (!header) return { lines: [], errors: [{ line: 1, reason: 'empty' }] };
  const separator = header.text.includes(';') ? ';' : ',';
  const names = header.text.split(separator).map((name) => fold(cell(name)));
  const position = Object.fromEntries(
    Object.entries(HEADERS).map(([key, accepted]) => [
      key,
      names.findIndex((name) => accepted.includes(name)),
    ]),
  ) as Record<keyof typeof HEADERS, number>;
  if (Object.values(position).some((index) => index < 0)) {
    return { lines: [], errors: [{ line: header.line, reason: 'header' }] };
  }
  if (body.length === 0) return { lines: [], errors: [{ line: header.line, reason: 'empty' }] };
  if (body.length > WORKED_HOURS_IMPORT_MAX_LINES) {
    return { lines: [], errors: [{ line: header.line, reason: 'too_many_lines' }] };
  }

  const lines: WorkedHoursImportLine[] = [];
  const errors: WorkedHoursImportLineError[] = [];
  const seen = new Set<string>();
  for (const row of body) {
    const cells = row.text.split(separator).map(cell);
    if (cells.length !== names.length) {
      errors.push({ line: row.line, reason: 'columns' });
      continue;
    }
    const siteCode = cells[position.site] ?? '';
    const period = cells[position.period] ?? '';
    const categoryText = fold(cells[position.category] ?? '');
    const category = (WORKED_HOURS_CATEGORIES as readonly string[]).includes(
      categoryText.toUpperCase(),
    )
      ? (categoryText.toUpperCase() as WorkedHoursCategory)
      : CATEGORY_WORDS[categoryText];
    const hoursText = (cells[position.hours] ?? '').replace(/[\s\u00a0\u202f]/g, '');
    const value = /^\d+$/.test(hoursText) ? Number(hoursText) : Number.NaN;
    if (siteCode === '') errors.push({ line: row.line, reason: 'site' });
    else if (!PERIOD_PATTERN.test(period)) errors.push({ line: row.line, reason: 'period' });
    else if (category === undefined) errors.push({ line: row.line, reason: 'category' });
    else if (!Number.isSafeInteger(value) || value > WORKED_HOURS_MAX) {
      errors.push({ line: row.line, reason: 'hours' });
    } else {
      const key = `${siteCode.toUpperCase()}|${period}|${category}`;
      if (seen.has(key)) errors.push({ line: row.line, reason: 'duplicate' });
      else {
        seen.add(key);
        lines.push({ line: row.line, siteCode, period, category, hours: value });
      }
    }
  }
  return { lines, errors };
}
