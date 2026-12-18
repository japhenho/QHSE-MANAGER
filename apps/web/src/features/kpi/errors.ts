import type { KpiErrorReason } from '@qhse/shared';
import type { TFunction } from 'i18next';
import { isApiRequestError } from '../../lib/api';
import { describeAccessError } from '../access/labels';

const REASON_LABELS = {
  code_taken: 'kpi.errors.code_taken',
  id_taken: 'kpi.errors.id_taken',
  stale_version: 'kpi.errors.stale_version',
  not_editable: 'kpi.errors.not_editable',
  effective_before_previous: 'kpi.errors.effective_before_previous',
  unknown_classification: 'kpi.errors.unknown_classification',
  not_a_count: 'kpi.errors.not_a_count',
  no_denominator: 'kpi.errors.no_denominator',
  unknown_reference: 'kpi.errors.unknown_reference',
} as const satisfies Record<KpiErrorReason, string>;

function detailsOf(error: unknown): Record<string, unknown> | undefined {
  if (!isApiRequestError(error) || error.kind !== 'http') return undefined;
  const details = error.apiError?.details;
  return typeof details === 'object' && details !== null
    ? (details as Record<string, unknown>)
    : undefined;
}

/** The stable reason a failed indicator request carries, if any. */
export function kpiErrorReason(error: unknown): KpiErrorReason | undefined {
  const reason = detailsOf(error)?.['reason'];
  return typeof reason === 'string' && reason in REASON_LABELS
    ? (reason as KpiErrorReason)
    : undefined;
}

/** Translated explanation of a failed indicator request. */
export function describeKpiError(error: unknown, t: TFunction): string {
  const reason = kpiErrorReason(error);
  if (reason === 'unknown_classification' || reason === 'unknown_reference') {
    const codes = detailsOf(error)?.['codes'];
    const list = Array.isArray(codes) ? codes.filter((code) => typeof code === 'string') : [];
    return t(REASON_LABELS[reason], { codes: list.join(', ') });
  }
  if (reason === 'effective_before_previous') {
    const previous = detailsOf(error)?.['previous'];
    return t(REASON_LABELS[reason], { previous: typeof previous === 'string' ? previous : '' });
  }
  if (reason) return t(REASON_LABELS[reason]);
  if (isApiRequestError(error) && error.kind === 'http' && error.status === 400) {
    return t('kpi.invalid');
  }
  return describeAccessError(error, t);
}
