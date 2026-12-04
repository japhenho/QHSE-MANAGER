/**
 * Locale-aware formatting shared by every client.
 *
 * Dates are stored in UTC. They are shown in the time zone of the place they relate to
 * — usually a site — and the zone is always written next to the time, so that a
 * supervisor in Kinshasa (UTC+1) reading an event of Lubumbashi (UTC+2) is not misled.
 */

export interface DateTimeFormatOptions {
  /** BCP 47 language of the user, e.g. "fr". */
  locale: string;
  /** IANA time zone in which to show the instant, e.g. "Africa/Brazzaville". */
  timeZone: string;
  /** Include seconds (journals, audit). Default false. */
  seconds?: boolean;
  /** Write the zone offset after the time. Default true. */
  showZone?: boolean;
}

/** Date and time of an instant in a given time zone, e.g. "14/11/2026 00:30 UTC+1". */
export function formatDateTime(value: Date | string, options: DateTimeFormatOptions): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(options.locale, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    ...(options.seconds ? { second: '2-digit' } : {}),
    ...(options.showZone === false ? {} : { timeZoneName: 'shortOffset' }),
    timeZone: options.timeZone,
  }).format(date);
}

/** Calendar date of an instant in a given time zone: the day may differ from UTC. */
export function formatDate(
  value: Date | string,
  options: Pick<DateTimeFormatOptions, 'locale' | 'timeZone'>,
): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(options.locale, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: options.timeZone,
  }).format(date);
}

/** A day of the calendar (`YYYY-MM-DD`, no zone: a due date...) in the user's language. */
export function formatCalendarDate(value: string, locale: string): string {
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'UTC',
  }).format(date);
}

/**
 * Amount in a currency, with the number of decimals defined by ISO 4217 for that
 * currency: none for the CFA franc (XAF), two for the euro.
 */
export function formatAmount(amount: number, currency: string, locale: string): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(amount);
}

/** Plain number with the separators of the language. */
export function formatNumber(
  value: number,
  locale: string,
  options: { maximumFractionDigits?: number } = {},
): string {
  return new Intl.NumberFormat(locale, options).format(value);
}

const SIZE_UNITS = [
  { unit: 'byte', size: 1 },
  { unit: 'kilobyte', size: 1024 },
  { unit: 'megabyte', size: 1024 * 1024 },
  { unit: 'gigabyte', size: 1024 * 1024 * 1024 },
] as const;

/**
 * Size of a file in the user's language ("1,5 Mo", "1.5 MB"), in binary multiples
 * (1 Mo = 1 024 Kio, the convention of file managers), one decimal at most.
 */
export function formatFileSize(bytes: number, locale: string): string {
  const chosen =
    [...SIZE_UNITS].reverse().find((candidate) => bytes >= candidate.size) ?? SIZE_UNITS[0];
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: chosen.unit,
    unitDisplay: chosen.unit === 'byte' ? 'long' : 'short',
    maximumFractionDigits: chosen.unit === 'byte' ? 0 : 1,
  }).format(bytes / chosen.size);
}

/**
 * Normalises spaces produced by `Intl` (narrow no-break spaces and no-break spaces)
 * into plain spaces. For comparisons in tests and exports, never for display.
 */
export function plainSpaces(text: string): string {
  return text.replace(/[\u202f\u00a0]/g, ' ');
}
