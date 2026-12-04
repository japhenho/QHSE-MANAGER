import { z } from 'zod';

/**
 * Wall-clock times of a site (lot P2-02). A user types the date and time of an event as
 * read on a clock of the site, without any offset; the server converts it to UTC with
 * the site's IANA time zone. The same pure functions run on both sides.
 */

const LOCAL_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/** `YYYY-MM-DDTHH:mm`, a calendar-valid date and time, without offset. */
export const localDateTimeSchema = z
  .string()
  .regex(LOCAL_PATTERN, 'must look like YYYY-MM-DDTHH:mm')
  .refine((value) => parseLocal(value) !== undefined, 'is not a valid date and time');

interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

function parseLocal(value: string): LocalParts | undefined {
  const match = LOCAL_PATTERN.exec(value);
  if (!match) return undefined;
  const [year, month, day, hour, minute] = match.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
  ];
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute));
  const valid =
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day &&
    hour < 24 &&
    minute < 60;
  return valid ? { year, month, day, hour, minute } : undefined;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/** The wall-clock time `YYYY-MM-DDTHH:mm` of an instant in a time zone. */
export function utcToZonedLocal(instant: Date | string, timeZone: string): string {
  const parts = Object.fromEntries(
    formatterFor(timeZone)
      .formatToParts(new Date(instant))
      .map((part) => [part.type, part.value]),
  );
  return `${parts['year'] ?? ''}-${parts['month'] ?? ''}-${parts['day'] ?? ''}T${parts['hour'] ?? ''}:${parts['minute'] ?? ''}`;
}

/** Offset of the time zone at an instant, in milliseconds (UTC+01:00 → 3 600 000). */
function offsetAt(epochMs: number, timeZone: string): number {
  const local = parseLocal(utcToZonedLocal(new Date(epochMs), timeZone));
  if (!local) throw new RangeError('Unexpected wall-clock format');
  const asUtc = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute);
  return asUtc - Math.floor(epochMs / 60_000) * 60_000;
}

/**
 * The instant at which the clocks of `timeZone` show `local`. Undefined for a malformed
 * value, and for a time that never appears on those clocks (skipped by a change to
 * summer time). A time shown twice (back to winter time) gives its first occurrence.
 */
export function zonedLocalToUtc(local: string, timeZone: string): Date | undefined {
  const parts = parseLocal(local);
  if (!parts) return undefined;
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  // Offsets cannot change twice within two days: those of the day before and the day
  // after give every instant the clocks show this time at.
  const day = 86_400_000;
  const matching = [asUtc - day, asUtc, asUtc + day]
    .map((probe) => asUtc - offsetAt(probe, timeZone))
    .filter((epoch) => utcToZonedLocal(new Date(epoch), timeZone) === local)
    .sort((a, b) => a - b);
  const first = matching[0];
  return first === undefined ? undefined : new Date(first);
}
