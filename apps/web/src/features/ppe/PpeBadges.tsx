import type { PpeIssueStatus, PpeRenewalState } from '@qhse/shared';
import { useTranslation } from 'react-i18next';
import { Badge, type StatusTone } from '../../components/ui';

const STATUS_TONES = {
  ISSUED: 'info',
  RETURNED: 'neutral',
  LOST: 'warning',
} as const satisfies Record<PpeIssueStatus, StatusTone>;

const RENEWAL_TONES = {
  NOT_RENEWED: 'neutral',
  UP_TO_DATE: 'success',
  DUE_SOON: 'warning',
  DUE: 'danger',
} as const satisfies Record<PpeRenewalState, StatusTone>;

export function PpeStatusBadge({ status }: { status: PpeIssueStatus }) {
  const { t } = useTranslation();
  return <Badge tone={STATUS_TONES[status]}>{t(`ppe.statuses.${status}`)}</Badge>;
}

/** Where an article still held stands as to its renewal; nothing once returned or lost. */
export function PpeRenewalBadge({ renewal }: { renewal: PpeRenewalState | null }) {
  const { t } = useTranslation();
  if (renewal === null) return null;
  return <Badge tone={RENEWAL_TONES[renewal]}>{t(`ppe.renewals.${renewal}`)}</Badge>;
}
