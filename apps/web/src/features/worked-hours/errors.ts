import type {
  WorkedHoursErrorReason,
  WorkedHoursImportError,
  WorkedHoursImportLineError,
} from '@qhse/shared';
import type { TFunction } from 'i18next';
import { isApiRequestError } from '../../lib/api';
import { describeAccessError } from '../access/labels';

const REASON_LABELS = {
  stale_version: 'workedHours.errors.stale_version',
  future_period: 'workedHours.errors.future_period',
  period_validated: 'workedHours.errors.period_validated',
  reason_required: 'workedHours.errors.reason_required',
  already_validated: 'workedHours.errors.already_validated',
  period_incomplete: 'workedHours.errors.period_incomplete',
  contractor_unavailable: 'workedHours.errors.contractor_unavailable',
  contractor_detail_entered: 'workedHours.errors.contractor_detail_entered',
  import_invalid: 'workedHours.errors.import_invalid',
} as const satisfies Record<WorkedHoursErrorReason, string>;

export const IMPORT_ERROR_LABELS = {
  header: 'workedHours.import.errors.header',
  columns: 'workedHours.import.errors.columns',
  site: 'workedHours.import.errors.site',
  period: 'workedHours.import.errors.period',
  future_period: 'workedHours.import.errors.future_period',
  category: 'workedHours.import.errors.category',
  hours: 'workedHours.import.errors.hours',
  duplicate: 'workedHours.import.errors.duplicate',
  validated_period: 'workedHours.import.errors.validated_period',
  too_many_lines: 'workedHours.import.errors.too_many_lines',
  contractor_detail: 'workedHours.import.errors.contractor_detail',
  empty: 'workedHours.import.errors.empty',
} as const satisfies Record<WorkedHoursImportError, string>;

function detailsOf(error: unknown): Record<string, unknown> | undefined {
  if (!isApiRequestError(error) || error.kind !== 'http') return undefined;
  const details = error.apiError?.details;
  return typeof details === 'object' && details !== null
    ? (details as Record<string, unknown>)
    : undefined;
}

/** The stable reason a failed worked hours request carries, if any. */
export function workedHoursErrorReason(error: unknown): WorkedHoursErrorReason | undefined {
  const reason = detailsOf(error)?.['reason'];
  return typeof reason === 'string' && reason in REASON_LABELS
    ? (reason as WorkedHoursErrorReason)
    : undefined;
}

/** The faulty lines of a refused import, as the server listed them. */
export function importErrorsOf(error: unknown): WorkedHoursImportLineError[] {
  const errors = detailsOf(error)?.['errors'];
  if (!Array.isArray(errors)) return [];
  return errors.filter(
    (item): item is WorkedHoursImportLineError =>
      typeof item === 'object' &&
      item !== null &&
      typeof (item as { line?: unknown }).line === 'number' &&
      typeof (item as { reason?: unknown }).reason === 'string' &&
      (item as { reason: string }).reason in IMPORT_ERROR_LABELS,
  );
}

/** Translated explanation of a failed worked hours request. */
export function describeWorkedHoursError(error: unknown, t: TFunction): string {
  const reason = workedHoursErrorReason(error);
  if (reason) return t(REASON_LABELS[reason]);
  if (isApiRequestError(error) && error.kind === 'http' && error.status === 400) {
    return t('workedHours.invalid');
  }
  return describeAccessError(error, t);
}
