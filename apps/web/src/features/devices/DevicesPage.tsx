import { DEVICE_STATUSES, type DeviceView, formatDateTime, PERMISSIONS } from '@qhse/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ROUTES } from '../../app/navigation';
import {
  Button,
  DataTable,
  type DataTableColumn,
  PageHeader,
  Pagination,
  SearchBar,
  SelectField,
} from '../../components/ui';
import { deviceTimeZone, getCurrentLocale } from '../../i18n';
import { usePermissions } from '../../lib/auth';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { ListStates } from '../access/ListStates';
import { type DeviceListParams, deviceKeys, DEVICES_PAGE_SIZE, listDevices } from './api';
import { DeviceStatusBadge } from './DeviceStatusBadge';
import { RevokeDeviceDialog } from './RevokeDeviceDialog';

const START: DeviceListParams = { page: 1, search: '', status: '' };

/** Field devices of the tenant (lot P5-01), for holders of `device:manage`. */
export default function DevicesPage() {
  const { t } = useTranslation();
  usePageTitle(t('devices.list.title'));
  const [params, setParams] = useState<DeviceListParams>(START);
  const [revoking, setRevoking] = useState<DeviceView | null>(null);
  const can = usePermissions();
  const readsLog = can(PERMISSIONS.SYNC_LOG_READ);
  const list = useQuery({
    queryKey: deviceKeys.list(params),
    queryFn: ({ signal }) => listDevices(params, signal),
    placeholderData: keepPreviousData,
  });
  const locale = getCurrentLocale();
  const timeZone = deviceTimeZone();
  const filter = (change: Partial<DeviceListParams>) =>
    setParams({ ...params, ...change, page: 1 });

  const columns: DataTableColumn<DeviceView>[] = [
    {
      key: 'label',
      header: t('devices.list.columns.label'),
      cell: (device) => <span className="font-semibold">{device.label}</span>,
    },
    {
      key: 'user',
      header: t('devices.list.columns.user'),
      cell: (device) => <span className="break-all">{device.user.email}</span>,
    },
    {
      key: 'version',
      header: t('devices.list.columns.appVersion'),
      cell: (device) => device.appVersion,
    },
    {
      key: 'lastSeen',
      header: t('devices.list.columns.lastSeen'),
      cell: (device) => formatDateTime(device.lastSeenAt, { locale, timeZone }),
    },
    {
      key: 'status',
      header: t('devices.list.columns.status'),
      cell: (device) => (
        <div className="flex flex-col gap-1">
          <DeviceStatusBadge status={device.status} />
          {device.revokedReason ? (
            <span className="text-sm text-fg-muted">
              {t('devices.revokedBecause', { reason: device.revokedReason })}
            </span>
          ) : null}
        </div>
      ),
    },
    {
      key: 'actions',
      header: t('devices.list.columns.actions'),
      cell: (device) => (
        <div className="flex flex-wrap items-center gap-3">
          {device.status === 'ACTIVE' ? (
            <Button variant="secondary" onClick={() => setRevoking(device)}>
              {t('devices.revoke.open')}
            </Button>
          ) : null}
          {readsLog ? (
            <Link
              className="inline-flex min-h-touch items-center font-semibold text-primary underline underline-offset-4"
              to={`${ROUTES.syncLog}?deviceId=${device.id}`}
              aria-label={t('devices.syncLogOf', { label: device.label })}
            >
              {t('devices.syncLog')}
            </Link>
          ) : null}
        </div>
      ),
    },
  ];

  return (
    <>
      <PageHeader title={t('devices.list.title')} description={t('devices.list.description')} />
      <SearchBar
        label={t('devices.list.search')}
        submitLabel={t('devices.list.searchSubmit')}
        onSearch={(search) => filter({ search })}
      >
        <SelectField
          size="md"
          label={t('devices.list.filterStatus')}
          value={params.status}
          onChange={(event) => filter({ status: event.target.value as DeviceListParams['status'] })}
        >
          <option value="">{t('devices.list.allStatuses')}</option>
          {DEVICE_STATUSES.map((status) => (
            <option key={status} value={status}>
              {t(`devices.statuses.${status}`)}
            </option>
          ))}
        </SelectField>
      </SearchBar>
      <p className="mb-3 text-sm text-fg-muted">{t('devices.timeZone', { zone: timeZone })}</p>
      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.items.length === 0}
        emptyTitle={t('devices.list.emptyTitle')}
        emptyDescription={t('devices.list.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('devices.list.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(device) => device.id}
          minWidth="56rem"
        />
        <Pagination
          page={params.page}
          pageSize={DEVICES_PAGE_SIZE}
          total={list.data?.total ?? 0}
          onChange={(page) => setParams({ ...params, page })}
        />
      </ListStates>
      {revoking ? (
        <RevokeDeviceDialog device={revoking} own={false} onClose={() => setRevoking(null)} />
      ) : null}
    </>
  );
}
