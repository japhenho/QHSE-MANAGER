import type { ContractorDocumentState, ContractorFlag, ContractorStatus } from '@qhse/shared';
import { useTranslation } from 'react-i18next';
import { Badge, type StatusTone } from '../../components/ui';

const STATUS_TONES = {
  PENDING: 'info',
  QUALIFIED: 'success',
  SUSPENDED: 'warning',
  REJECTED: 'neutral',
} as const satisfies Record<ContractorStatus, StatusTone>;

const DOCUMENT_TONES = {
  valid: 'success',
  expiring: 'warning',
  expired: 'danger',
  missing: 'danger',
} as const satisfies Record<ContractorDocumentState, StatusTone>;

export function ContractorStatusBadge({ status }: { status: ContractorStatus }) {
  const { t } = useTranslation();
  return <Badge tone={STATUS_TONES[status]}>{t(`contractors.statuses.${status}`)}</Badge>;
}

export function DocumentStateBadge({ state }: { state: ContractorDocumentState }) {
  const { t } = useTranslation();
  return <Badge tone={DOCUMENT_TONES[state]}>{t(`contractors.documentStates.${state}`)}</Badge>;
}

/** Cleared, or each reason to watch the contractor: never a color alone. */
export function StandingBadges({ cleared, flags }: { cleared: boolean; flags: ContractorFlag[] }) {
  const { t } = useTranslation();
  if (cleared) return <Badge tone="success">{t('contractors.standing.cleared')}</Badge>;
  return (
    <span className="flex flex-wrap gap-1">
      {flags.map((flag) => (
        <Badge key={flag} tone="danger">
          {t(`contractors.flags.${flag}`)}
        </Badge>
      ))}
    </span>
  );
}
