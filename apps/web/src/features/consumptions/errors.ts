import type {
  ConsumptionErrorReason,
  ConsumptionImportError,
  ConsumptionImportLineError,
} from '@qhse/shared';
import type { TFunction } from 'i18next';
import { isApiRequestError } from '../../lib/api';
import { describeAccessError } from '../access/labels';

const REASON_LABELS = {
  stale_version: 'consumptions.errors.stale_version',
  id_taken: 'consumptions.errors.id_taken',
  item_code_taken: 'consumptions.errors.item_code_taken',
  item_archived: 'consumptions.errors.item_archived',
  future_period: 'consumptions.errors.future_period',
  period_validated: 'consumptions.errors.period_validated',
  reason_required: 'consumptions.errors.reason_required',
  already_validated: 'consumptions.errors.already_validated',
  period_incomplete: 'consumptions.errors.period_incomplete',
  import_invalid: 'consumptions.errors.import_invalid',
} as const satisfies Record<ConsumptionErrorReason, string>;

export const IMPORT_ERROR_LABELS = {
  header: 'consumptions.import.errors.header',
  columns: 'consumptions.import.errors.columns',
  site: 'consumptions.import.errors.site',
  period: 'consumptions.import.errors.period',
  future_period: 'consumptions.import.errors.future_period',
  item: 'consumptions.import.errors.item',
  quantity: 'consumptions.import.errors.quantity',
  duplicate: 'consumptions.import.errors.duplicate',
  validated_period: 'consumptions.import.errors.validated_period',
  too_many_lines: 'consumptions.import.errors.too_many_lines',
  empty: 'consumptions.import.errors.empty',
} as const satisfies Record<ConsumptionImportError, string>;

function detailsOf(error: unknown): Record<string, unknown> | undefined {
  if (!isApiRequestError(error) || error.kind !== 'http') return undefined;
  const details = error.apiError?.details;
  return typeof details === 'object' && details !== null
    ? (details as Record<string, unknown>)
    : undefined;
}

/** The stable reason a failed consumption request carries, if any. */
export function consumptionErrorReason(error: unknown): ConsumptionErrorReason | undefined {
  const reason = detailsOf(error)?.['reason'];
  return typeof reason === 'string' && reason in REASON_LABELS
    ? (reason as ConsumptionErrorReason)
    : undefined;
}

/** The faulty lines of a refused import, as the server listed them. */
export function importErrorsOf(error: unknown): ConsumptionImportLineError[] {
  const errors = detailsOf(error)?.['errors'];
  if (!Array.isArray(errors)) return [];
  return errors.filter(
    (item): item is ConsumptionImportLineError =>
      typeof item === 'object' &&
      item !== null &&
      typeof (item as { line?: unknown }).line === 'number' &&
      typeof (item as { reason?: unknown }).reason === 'string' &&
      (item as { reason: string }).reason in IMPORT_ERROR_LABELS,
  );
}

/** Translated explanation of a failed consumption request. */
export function describeConsumptionError(error: unknown, t: TFunction): string {
  const reason = consumptionErrorReason(error);
  if (reason) return t(REASON_LABELS[reason]);
  if (isApiRequestError(error) && error.kind === 'http' && error.status === 400) {
    return t('consumptions.invalid');
  }
  return describeAccessError(error, t);
}
