import { WORKED_HOURS_MAX } from '@qhse/shared';

/**
 * Whole hours typed by a person: spaces between thousands accepted, nothing else.
 * `undefined` for a blank field, `null` for a value that is not a whole number in range.
 */
export function parseHours(text: string): number | null | undefined {
  const compact = text.replace(/[\s\u00a0\u202f]/g, '');
  if (compact === '') return undefined;
  if (!/^\d+$/.test(compact)) return null;
  const value = Number(compact);
  return Number.isSafeInteger(value) && value <= WORKED_HOURS_MAX ? value : null;
}
