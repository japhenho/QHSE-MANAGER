import type { EmissionErrorReason } from '@qhse/shared';
import type { TFunction } from 'i18next';
import { isApiRequestError } from '../../lib/api';
import { describeAccessError } from '../access/labels';

const REASON_LABELS = {
  parameter_code_taken: 'emissions.errors.parameter_code_taken',
  point_code_taken: 'emissions.errors.point_code_taken',
  parameter_archived: 'emissions.errors.parameter_archived',
  point_archived: 'emissions.errors.point_archived',
  site_archived: 'emissions.errors.site_archived',
  limit_date_taken: 'emissions.errors.limit_date_taken',
  future_date: 'emissions.errors.future_date',
  instrument_unknown: 'emissions.errors.instrument_unknown',
  not_correctable: 'emissions.errors.not_correctable',
  correction_mismatch: 'emissions.errors.correction_mismatch',
  stale_version: 'emissions.errors.stale_version',
  id_taken: 'emissions.errors.id_taken',
  outside_scope: 'emissions.errors.outside_scope',
} as const satisfies Record<EmissionErrorReason, string>;
type Reason = keyof typeof REASON_LABELS;

/** Translated explanation of a failed emission request. */
export function describeEmissionError(error: unknown, t: TFunction): string {
  if (isApiRequestError(error) && error.kind === 'http') {
    const reason = (error.apiError?.details as { reason?: unknown } | undefined)?.reason;
    if (typeof reason === 'string' && reason in REASON_LABELS) {
      return t(REASON_LABELS[reason as Reason]);
    }
    if (error.status === 400) return t('emissions.invalid');
  }
  return describeAccessError(error, t);
}
