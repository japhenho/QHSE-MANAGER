import type { AuditErrorReason } from '@qhse/shared';
import type { TFunction } from 'i18next';
import { isApiRequestError } from '../../lib/api';
import { describeAccessError } from '../access/labels';

const REASON_LABELS = {
  id_taken: 'audits.errors.id_taken',
  stale_version: 'audits.errors.stale_version',
  site_archived: 'audits.errors.site_archived',
  date_in_past: 'audits.errors.date_in_past',
  template_unavailable: 'audits.errors.template_unavailable',
  auditor_not_eligible: 'audits.errors.auditor_not_eligible',
  auditor_not_independent: 'audits.errors.auditor_not_independent',
  not_editable: 'audits.errors.not_editable',
  not_recordable: 'audits.errors.not_recordable',
  not_on_team: 'audits.errors.not_on_team',
  not_lead_auditor: 'audits.errors.not_lead_auditor',
  unknown_point: 'audits.errors.unknown_point',
  too_many_findings: 'audits.errors.too_many_findings',
  already_withdrawn: 'audits.errors.already_withdrawn',
  audit_incomplete: 'audits.errors.audit_incomplete',
  transition_not_allowed: 'audits.errors.transition_not_allowed',
  transition_forbidden: 'audits.errors.transition_forbidden',
  reason_required: 'audits.errors.reason_required',
} as const satisfies Record<AuditErrorReason, string>;

/** The stable reason a failed audit request carries, if any. */
export function auditErrorReason(error: unknown): AuditErrorReason | undefined {
  if (!isApiRequestError(error) || error.kind !== 'http') return undefined;
  const reason = (error.apiError?.details as { reason?: unknown } | undefined)?.reason;
  return typeof reason === 'string' && reason in REASON_LABELS
    ? (reason as AuditErrorReason)
    : undefined;
}

/** Translated explanation of a failed audit request. */
export function describeAuditError(error: unknown, t: TFunction): string {
  const reason = auditErrorReason(error);
  if (reason) return t(REASON_LABELS[reason]);
  if (isApiRequestError(error) && error.kind === 'http' && error.status === 400) {
    return t('audits.invalid');
  }
  return describeAccessError(error, t);
}
