import { type DeviceView, formatDateTime } from '@qhse/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card } from '../../components/ui';
import { deviceTimeZone, getCurrentLocale } from '../../i18n';
import { ListStates } from '../access/ListStates';
import { deviceKeys, listMyDevices } from './api';
import { DeviceStatusBadge } from './DeviceStatusBadge';
import { RevokeDeviceDialog } from './RevokeDeviceDialog';

/**
 * The field devices of the signed-in user (lot P5-01). A lost or replaced device is
 * revoked here: every session it holds ends at once.
 */
export function MyDevicesCard() {
  const { t } = useTranslation();
  const devices = useQuery({
    queryKey: deviceKeys.mine,
    queryFn: ({ signal }) => listMyDevices(signal),
  });
  const [revoking, setRevoking] = useState<DeviceView | null>(null);
  const locale = getCurrentLocale();
  const timeZone = deviceTimeZone();

  return (
    <Card title={t('devices.mine.title')} className="max-w-xl">
      <p className="mb-3 text-sm text-fg-muted">{t('devices.mine.description')}</p>
      <ListStates
        isPending={devices.isPending}
        error={devices.error}
        isEmpty={devices.data?.length === 0}
        emptyTitle={t('devices.mine.emptyTitle')}
        emptyDescription={t('devices.mine.emptyBody')}
        onRetry={() => void devices.refetch()}
      >
        <ul className="flex flex-col divide-y divide-line">
          {devices.data?.map((device) => (
            <li key={device.id} className="flex flex-wrap items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-fg">{device.label}</p>
                <p className="text-sm text-fg-muted">
                  {t('devices.lastSeen', {
                    date: formatDateTime(device.lastSeenAt, { locale, timeZone }),
                  })}
                  {' · '}
                  {t('devices.appVersion', { version: device.appVersion })}
                </p>
              </div>
              <DeviceStatusBadge status={device.status} />
              {device.status === 'ACTIVE' ? (
                <Button variant="secondary" onClick={() => setRevoking(device)}>
                  {t('devices.revoke.open')}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      </ListStates>
      {revoking ? (
        <RevokeDeviceDialog device={revoking} own onClose={() => setRevoking(null)} />
      ) : null}
    </Card>
  );
}
