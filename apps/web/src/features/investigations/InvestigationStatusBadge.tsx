import type { InvestigationStatus } from '@qhse/shared';
import { useTranslation } from 'react-i18next';
import { Badge, type StatusTone } from '../../components/ui';

const TONES = {
  IN_PROGRESS: 'warning',
  SUBMITTED: 'info',
  APPROVED: 'success',
} as const satisfies Record<InvestigationStatus, StatusTone>;

export function InvestigationStatusBadge({ status }: { status: InvestigationStatus }) {
  const { t } = useTranslation();
  return <Badge tone={TONES[status]}>{t(`investigations.statuses.${status}`)}</Badge>;
}
