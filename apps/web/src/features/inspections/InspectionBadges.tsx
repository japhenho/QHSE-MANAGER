import type { InspectionStatus } from '@qhse/shared';
import { useTranslation } from 'react-i18next';
import { Badge, type StatusTone } from '../../components/ui';

const STATUS_TONES = {
  PLANNED: 'info',
  IN_PROGRESS: 'warning',
  COMPLETED: 'success',
  CLOSED: 'neutral',
  CANCELLED: 'neutral',
} as const satisfies Record<InspectionStatus, StatusTone>;

export function InspectionStatusBadge({ status }: { status: InspectionStatus }) {
  const { t } = useTranslation();
  return <Badge tone={STATUS_TONES[status]}>{t(`inspections.statuses.${status}`)}</Badge>;
}

/** Shown only when the server says the inspection is late. */
export function InspectionOverdueBadge({ overdue }: { overdue: boolean }) {
  const { t } = useTranslation();
  return overdue ? <Badge tone="danger">{t('inspections.overdue')}</Badge> : null;
}
