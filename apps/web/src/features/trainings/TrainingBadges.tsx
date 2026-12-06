import type { TrainingSessionStatus } from '@qhse/shared';
import { useTranslation } from 'react-i18next';
import { Badge, type StatusTone } from '../../components/ui';

const STATUS_TONES = {
  PLANNED: 'info',
  VALIDATED: 'success',
  CANCELLED: 'neutral',
} as const satisfies Record<TrainingSessionStatus, StatusTone>;

export function TrainingStatusBadge({ status }: { status: TrainingSessionStatus }) {
  const { t } = useTranslation();
  return <Badge tone={STATUS_TONES[status]}>{t(`trainings.statuses.${status}`)}</Badge>;
}
