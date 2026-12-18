import { z } from 'zod';
import { type LocalizedLabels, localizedLabelsSchema } from './incident-classification';
import { ARCHIVE_FILTERS, clientIdSchema } from './organization';
import { qualificationTypeCodeSchema } from './qualifications';
import { PERIOD_PATTERN, periodSchema } from './worked-hours';

/**
 * Consumptions (lot P4-09, decision D-18 provisional, option A): water, energy and fuel
 * used by each site, month by month.
 *
 * Items are data of the tenant (immutable code and unit, FR/EN labels): no nomenclature
 * and no emission factor live in the code. Like the worked hours (P2-12), there is one
 * cell per site, month and item: a missing cell is "not entered", which is never zero; a
 * month still to come on the site's clocks takes nothing; a validated month is locked and
 * a correction then needs `consumption:validate` and a reason; an entry is never erased.
 * Quantities are exact decimals (three decimals), sent as text and compared in
 * thousandths, never as floating point numbers.
 */
export const CONSUMPTION_QUANTITY_DECIMALS = 3;
const SCALE = 10n ** BigInt(CONSUMPTION_QUANTITY_DECIMALS);
const QUANTITY = /^\d{1,15}(\.\d{1,3})?$/;

export const CONSUMPTION_UNIT_MAX_LENGTH = 30;
export const CONSUMPTION_REASON_MAX_LENGTH = 1_000;
/** At most this many items in the catalogue of a tenant. */
export const CONSUMPTION_ITEMS_LIMIT = 200;
/** At most this many sites in the year view. */
export const CONSUMPTION_SITES_LIMIT = 500;
/** At most this many lines in one import file (one site × 12 months × 10 items is 120). */
export const CONSUMPTION_IMPORT_MAX_LINES = 2_000;
/** At most this many characters in one import file. */
export const CONSUMPTION_IMPORT_MAX_LENGTH = 200_000;

/** A quantity in thousandths: `"12.5"` is `12500n`. The text must match the schema. */
export function consumptionQuantityUnits(value: string): bigint {
  const [whole = '0', fraction = ''] = value.split('.');
  return BigInt(whole) * SCALE + BigInt(fraction.padEnd(CONSUMPTION_QUANTITY_DECIMALS, '0'));
}

/** The canonical text of a quantity, without useless zeros: `12500n` is `"12.5"`. */
export function formatConsumptionQuantityUnits(units: bigint): string {
  const whole = (units / SCALE).toString();
  const fraction = (units % SCALE)
    .toString()
    .padStart(CONSUMPTION_QUANTITY_DECIMALS, '0')
    .replace(/0+$/, '');
  return fraction === '' ? whole : `${whole}.${fraction}`;
}

/** A quantity of zero or more, at most 15 digits and 3 decimals. Zero is an entry. */
export const consumptionQuantitySchema = z
  .string()
  .trim()
  .regex(QUANTITY, 'A number of zero or more, with at most 15 digits and 3 decimals');

const version = z.number().int().positive();
const reason = z.string().trim().min(1).max(CONSUMPTION_REASON_MAX_LENGTH);

// ------------------------------------------------------------------ items

/** `POST /consumption-items`. Code and unit never change: entries rely on them. */
export const createConsumptionItemSchema = z.strictObject({
  id: clientIdSchema.optional(),
  code: qualificationTypeCodeSchema,
  labels: localizedLabelsSchema,
  unit: z.string().trim().min(1).max(CONSUMPTION_UNIT_MAX_LENGTH),
});
export type CreateConsumptionItemRequest = z.infer<typeof createConsumptionItemSchema>;

/** `PATCH /consumption-items/:id`: labels only. */
export const updateConsumptionItemSchema = z.strictObject({
  version,
  labels: localizedLabelsSchema,
});
export type UpdateConsumptionItemRequest = z.infer<typeof updateConsumptionItemSchema>;

/** `GET /consumption-items`. */
export const consumptionItemListQuerySchema = z.strictObject({
  status: z.enum(ARCHIVE_FILTERS).default('active'),
});
export type ConsumptionItemListQuery = z.infer<typeof consumptionItemListQuerySchema>;

export interface ConsumptionItemView {
  id: string;
  code: string;
  labels: Partial<LocalizedLabels>;
  unit: string;
  version: number;
  createdAt: string;
  archivedAt: string | null;
}

export interface ConsumptionItemList {
  items: ConsumptionItemView[];
  /** Whether the caller may configure the items (`consumption-item:manage`). */
  canManage: boolean;
}

// ------------------------------------------------------------------ entries

/**
 * `PUT /consumptions/entries`: the quantity of a site, a month and an item. The first
 * entry sends `version: null`; a second one corrects it with the version it read. On a
 * validated month, a correction needs `consumption:validate` and a reason.
 */
export const consumptionEntrySchema = z.strictObject({
  siteId: z.uuid(),
  period: periodSchema,
  itemId: z.uuid(),
  quantity: consumptionQuantitySchema,
  version: version.nullable(),
  reason: reason.optional(),
});
export type ConsumptionEntryRequest = z.infer<typeof consumptionEntrySchema>;

/** `GET /consumptions`. */
export const consumptionQuerySchema = z.strictObject({
  year: z.coerce.number().int().min(2000).max(2100),
  siteId: z.uuid().optional(),
});
export type ConsumptionQuery = z.infer<typeof consumptionQuerySchema>;

/** `POST /consumptions/validations`: a month of a site, then locked. */
export const consumptionValidationSchema = z.strictObject({
  siteId: z.uuid(),
  period: periodSchema,
});
export type ConsumptionValidationRequest = z.infer<typeof consumptionValidationSchema>;

/** `POST /consumptions/import`: the text of a CSV file, read by the browser. */
export const consumptionImportSchema = z.strictObject({
  content: z.string().min(1).max(CONSUMPTION_IMPORT_MAX_LENGTH),
});
export type ConsumptionImportRequest = z.infer<typeof consumptionImportSchema>;

export interface ConsumptionEntryView {
  id: string;
  itemId: string;
  /** Canonical text: `"1250.5"`. */
  quantity: string;
  version: number;
  updatedAt: string;
  updatedByEmail: string | null;
}

export interface ConsumptionPeriodView {
  period: string;
  /** One per item entered; a missing item is "not entered". */
  entries: ConsumptionEntryView[];
  validated: { at: string; byEmail: string | null } | null;
  /** The month has not started yet on the site's clocks. */
  future: boolean;
}

export interface ConsumptionSiteView {
  siteId: string;
  siteCode: string;
  siteName: string;
  companyName: string;
  timeZone: string;
  /** The caller may enter quantities on this site (`consumption:manage`). */
  canManage: boolean;
  /** The caller may validate a month and correct a validated one (`consumption:validate`). */
  canValidate: boolean;
  periods: ConsumptionPeriodView[];
}

export interface ConsumptionYearView {
  year: number;
  /** Active items, then archived items holding an entry this year. */
  items: ConsumptionItemView[];
  sites: ConsumptionSiteView[];
}

/** Items a month must hold before it is validated: every active item (zero counts). */
export function consumptionPeriodMissing(
  activeItemIds: readonly string[],
  enteredItemIds: readonly string[],
): string[] {
  return activeItemIds.filter((id) => !enteredItemIds.includes(id));
}

/** `details.reason` of a refusal of the consumption routes. */
export const CONSUMPTION_ERROR_REASONS = [
  'stale_version',
  'id_taken',
  'item_code_taken',
  /** An archived item takes no new entry and its labels no longer change. */
  'item_archived',
  'future_period',
  /** The month is validated: correcting it needs `consumption:validate` and a reason. */
  'period_validated',
  'reason_required',
  'already_validated',
  /** Validating needs every active item entered (zero counts, nothing does not). */
  'period_incomplete',
  /** An import file holds faulty lines: nothing was applied (`details.errors`). */
  'import_invalid',
] as const;
export type ConsumptionErrorReason = (typeof CONSUMPTION_ERROR_REASONS)[number];

// ------------------------------------------------------------------ import

/** Why a line of an import file is refused. */
export const CONSUMPTION_IMPORT_ERRORS = [
  'header',
  'columns',
  'site',
  'period',
  'future_period',
  'item',
  'quantity',
  'duplicate',
  'validated_period',
  'too_many_lines',
  'empty',
] as const;
export type ConsumptionImportError = (typeof CONSUMPTION_IMPORT_ERRORS)[number];

export interface ConsumptionImportLineError {
  /** Line of the file, counted from 1 (the header is line 1). */
  line: number;
  reason: ConsumptionImportError;
}

export interface ConsumptionImportLine {
  line: number;
  siteCode: string;
  period: string;
  itemCode: string;
  /** Canonical text of the quantity. */
  quantity: string;
}

/** What the server answers to an import that was applied. */
export interface ConsumptionImportResult {
  lines: number;
  /** Entries created or whose quantity changed. */
  changed: number;
  /** Entries already holding the quantity of the file: replaying a file changes nothing. */
  unchanged: number;
}

/** Column names accepted in the header, French or English, case and accents ignored. */
const HEADERS: Record<'site' | 'period' | 'item' | 'quantity', readonly string[]> = {
  site: ['site', 'code site', 'site code'],
  period: ['periode', 'period', 'mois', 'month'],
  item: ['poste', 'code poste', 'item', 'item code'],
  quantity: ['quantite', 'quantity', 'consommation', 'consumption'],
};

const fold = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();

/** A cell, without the quotes a spreadsheet may add. */
const cell = (value: string) =>
  value
    .trim()
    .replace(/^"(.*)"$/, '$1')
    .trim();

/**
 * Reads an import file: a header naming the four columns in any order (French or
 * English), then one line per site, month and item code. Separator `;` (a spreadsheet set
 * to French, where a decimal comma is accepted) or `,`; BOM and blank lines ignored;
 * spaces between thousands ignored. It checks the form only; the server then checks each
 * site (in the caller's scope), item, future month and validated month.
 */
export function parseConsumptionCsv(content: string): {
  lines: ConsumptionImportLine[];
  errors: ConsumptionImportLineError[];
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
  if (body.length > CONSUMPTION_IMPORT_MAX_LINES) {
    return { lines: [], errors: [{ line: header.line, reason: 'too_many_lines' }] };
  }

  const lines: ConsumptionImportLine[] = [];
  const errors: ConsumptionImportLineError[] = [];
  const seen = new Set<string>();
  for (const row of body) {
    const cells = row.text.split(separator).map(cell);
    if (cells.length !== names.length) {
      errors.push({ line: row.line, reason: 'columns' });
      continue;
    }
    const siteCode = cells[position.site] ?? '';
    const period = cells[position.period] ?? '';
    const itemCode = cells[position.item] ?? '';
    let quantityText = (cells[position.quantity] ?? '').replace(/[\s\u00a0\u202f]/g, '');
    if (separator === ';') quantityText = quantityText.replace(',', '.');
    if (siteCode === '') errors.push({ line: row.line, reason: 'site' });
    else if (!PERIOD_PATTERN.test(period)) errors.push({ line: row.line, reason: 'period' });
    else if (itemCode === '') errors.push({ line: row.line, reason: 'item' });
    else if (!QUANTITY.test(quantityText)) errors.push({ line: row.line, reason: 'quantity' });
    else {
      const key = `${siteCode.toUpperCase()}|${period}|${itemCode.toUpperCase()}`;
      if (seen.has(key)) errors.push({ line: row.line, reason: 'duplicate' });
      else {
        seen.add(key);
        lines.push({
          line: row.line,
          siteCode,
          period,
          itemCode,
          quantity: formatConsumptionQuantityUnits(consumptionQuantityUnits(quantityText)),
        });
      }
    }
  }
  return { lines, errors };
}
