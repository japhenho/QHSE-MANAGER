import type { IncidentStatus } from '@qhse/shared';
import { useTranslation } from 'react-i18next';
import { Badge, type StatusTone } from '../../components/ui';

const TONES = { DRAFT: 'neutral', SUBMITTED: 'info' } as const satisfies Record<
  IncidentStatus,
  StatusTone
>;

export function IncidentStatusBadge({ status }: { status: IncidentStatus }) {
  const { t } = useTranslation();
  return <Badge tone={TONES[status]}>{t(`incidents.statuses.${status}`)}</Badge>;
}
