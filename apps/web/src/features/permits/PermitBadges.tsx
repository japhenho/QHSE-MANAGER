import type { PermitStatus } from '@qhse/shared';
import { useTranslation } from 'react-i18next';
import { Badge, type StatusTone } from '../../components/ui';

const STATUS_TONES = {
  DRAFT: 'info',
  SUBMITTED: 'warning',
  APPROVED: 'info',
  ACTIVE: 'success',
  SUSPENDED: 'danger',
  COMPLETED: 'neutral',
  CLOSED: 'neutral',
  REJECTED: 'neutral',
  EXPIRED: 'danger',
} as const satisfies Record<PermitStatus, StatusTone>;

export function PermitStatusBadge({ status }: { status: PermitStatus }) {
  const { t } = useTranslation();
  return <Badge tone={STATUS_TONES[status]}>{t(`permits.statuses.${status}`)}</Badge>;
}
