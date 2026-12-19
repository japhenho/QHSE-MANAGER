import type { DeviceStatus } from '@qhse/shared';
import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui';

export function DeviceStatusBadge({ status }: { status: DeviceStatus }) {
  const { t } = useTranslation();
  return (
    <Badge tone={status === 'ACTIVE' ? 'success' : 'neutral'}>
      {t(`devices.statuses.${status}`)}
    </Badge>
  );
}
