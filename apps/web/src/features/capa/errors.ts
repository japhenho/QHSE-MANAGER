import type { CapaErrorReason } from '@qhse/shared';
import type { TFunction } from 'i18next';
import { isApiRequestError } from '../../lib/api';
import { describeAccessError } from '../access/labels';

const REASON_LABELS = {
  id_taken: 'capa.errors.id_taken',
  stale_version: 'capa.errors.stale_version',
  site_archived: 'capa.errors.site_archived',
  source_closed: 'capa.errors.source_closed',
  owner_unavailable: 'capa.errors.owner_unavailable',
  due_date_past: 'capa.errors.due_date_past',
  transition_not_allowed: 'capa.errors.transition_not_allowed',
  transition_forbidden: 'capa.errors.transition_forbidden',
  reason_required: 'capa.errors.reason_required',
  owner_only: 'capa.errors.owner_only',
} as const satisfies Record<CapaErrorReason, string>;

function reasonOf(error: unknown): CapaErrorReason | undefined {
  if (!isApiRequestError(error) || error.kind !== 'http') return undefined;
  const reason = (error.apiError?.details as { reason?: unknown } | undefined)?.reason;
  return typeof reason === 'string' && reason in REASON_LABELS
    ? (reason as CapaErrorReason)
    : undefined;
}

/** Translated explanation of a failed CAPA request. */
export function describeCapaError(error: unknown, t: TFunction): string {
  const reason = reasonOf(error);
  if (reason) return t(REASON_LABELS[reason]);
  if (isApiRequestError(error) && error.kind === 'http' && error.status === 400) {
    return t('capa.invalid');
  }
  return describeAccessError(error, t);
}
