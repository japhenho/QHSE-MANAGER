import type { CapaPriority, CapaStatus } from '@qhse/shared';
import { useTranslation } from 'react-i18next';
import { Badge, type StatusTone } from '../../components/ui';

const STATUS_TONES = {
  OPEN: 'info',
  IN_PROGRESS: 'warning',
  COMPLETED: 'info',
  VERIFIED: 'success',
  CLOSED: 'neutral',
  CANCELLED: 'neutral',
} as const satisfies Record<CapaStatus, StatusTone>;

const PRIORITY_TONES = {
  LOW: 'neutral',
  MEDIUM: 'info',
  HIGH: 'warning',
  CRITICAL: 'danger',
} as const satisfies Record<CapaPriority, StatusTone>;

export function CapaStatusBadge({ status }: { status: CapaStatus }) {
  const { t } = useTranslation();
  return <Badge tone={STATUS_TONES[status]}>{t(`capa.statuses.${status}`)}</Badge>;
}

export function CapaPriorityBadge({ priority }: { priority: CapaPriority }) {
  const { t } = useTranslation();
  return <Badge tone={PRIORITY_TONES[priority]}>{t(`capa.priorities.${priority}`)}</Badge>;
}

/** Shown only when the server says the action is late. */
export function OverdueBadge({ overdue }: { overdue: boolean }) {
  const { t } = useTranslation();
  return overdue ? <Badge tone="danger">{t('capa.overdue')}</Badge> : null;
}
