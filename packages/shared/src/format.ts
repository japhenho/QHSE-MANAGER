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

/**
 * Normalises spaces produced by `Intl` (narrow no-break spaces and no-break spaces)
 * into plain spaces. For comparisons in tests and exports, never for display.
 */
export function plainSpaces(text: string): string {
  return text.replace(/[\u202f\u00a0]/g, ' ');
}
