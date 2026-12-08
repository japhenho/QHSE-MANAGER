import type { TaskAnalysisStatus } from '@qhse/shared';
import { useTranslation } from 'react-i18next';
import { Badge, type StatusTone } from '../../components/ui';

const STATUS_TONES = {
  DRAFT: 'info',
  SUBMITTED: 'warning',
  VALIDATED: 'success',
  RETIRED: 'neutral',
} as const satisfies Record<TaskAnalysisStatus, StatusTone>;

export function TaskAnalysisStatusBadge({ status }: { status: TaskAnalysisStatus }) {
  const { t } = useTranslation();
  return <Badge tone={STATUS_TONES[status]}>{t(`taskAnalyses.statuses.${status}`)}</Badge>;
}
