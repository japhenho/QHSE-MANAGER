import {
  formatDateTime,
  PERMISSIONS,
  SYNC_OUTCOMES,
  type SyncOutcome,
  type SyncReceiptView,
} from '@qhse/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { ExportButtons } from '../../components/ExportButtons';
import {
  Badge,
  Button,
  DataTable,
  type DataTableColumn,
  PageHeader,
  Pagination,
  SelectField,
  type StatusTone,
  TextField,
} from '../../components/ui';
import { deviceTimeZone, getCurrentLocale } from '../../i18n';
import { usePermissions } from '../../lib/auth';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { enumParam, uuidParam } from '../../lib/list-url';
import { ListStates } from '../access/ListStates';
import {
  listSyncReceipts,
  SYNC_LOG_PAGE_SIZE,
  type SyncLogParams,
  syncLogFilters,
  syncLogKeys,
} from './api';

const TONES: Record<SyncOutcome, StatusTone> = {
  ACCEPTED: 'success',
  REPLAYED: 'info',
  REFUSED: 'danger',
  CONFLICT: 'warning',
};

export function SyncOutcomeBadge({ outcome }: { outcome: SyncOutcome }) {
  const { t } = useTranslation();
  return <Badge tone={TONES[outcome]}>{t(`syncLog.outcomes.${outcome}`)}</Badge>;
}

/**
 * Sync log of the field devices (lot P5-02): one receipt per write a device sent, accepted,
 * replayed, refused or in conflict. Read-only; `sync-log:read` on the whole tenant.
 */
export default function SyncLogPage() {
  const { t } = useTranslation();
  usePageTitle(t('syncLog.title'));
  const can = usePermissions();
  const [address] = useSearchParams();
  const [params, setParams] = useState<SyncLogParams>(() => ({
    page: 1,
    outcome: enumParam(address, 'outcome', SYNC_OUTCOMES),
    receivedFrom: '',
    receivedTo: '',
    deviceId: uuidParam(address, 'deviceId'),
    userId: uuidParam(address, 'userId'),
  }));
  const periodInvalid =
    params.receivedFrom !== '' &&
    params.receivedTo !== '' &&
    params.receivedFrom > params.receivedTo;
  const list = useQuery({
    queryKey: syncLogKeys.list(params),
    queryFn: ({ signal }) => listSyncReceipts(params, signal),
    placeholderData: keepPreviousData,
    enabled: !periodInvalid,
  });
  const locale = getCurrentLocale();
  const timeZone = deviceTimeZone();
  const filter = (change: Partial<SyncLogParams>) => setParams({ ...params, ...change, page: 1 });
  const instant = (value: string) => formatDateTime(value, { locale, timeZone });

  const columns: DataTableColumn<SyncReceiptView>[] = [
    {
      key: 'receivedAt',
      header: t('syncLog.columns.receivedAt'),
      cell: (receipt) => instant(receipt.receivedAt),
    },
    {
      key: 'clientRecordedAt',
      header: t('syncLog.columns.clientRecordedAt'),
      cell: (receipt) =>
        receipt.clientRecordedAt ? (
          instant(receipt.clientRecordedAt)
        ) : (
          <span className="text-fg-muted">{t('syncLog.notDeclared')}</span>
        ),
    },
    {
      key: 'device',
      header: t('syncLog.columns.device'),
      cell: (receipt) => (
        <div className="flex min-w-0 flex-col">
          <span className="font-semibold">{receipt.device.label}</span>
          <span className="break-all text-sm text-fg-muted">{receipt.user.email}</span>
        </div>
      ),
    },
    {
      key: 'request',
      header: t('syncLog.columns.request'),
      cell: (receipt) => (
        <code className="break-all text-sm">
          {receipt.method} {receipt.route}
        </code>
      ),
    },
    {
      key: 'outcome',
      header: t('syncLog.columns.outcome'),
      cell: (receipt) => (
        <div className="flex flex-col gap-1">
          <SyncOutcomeBadge outcome={receipt.outcome} />
          <span className="text-sm text-fg-muted">
            {t('syncLog.status', { status: receipt.httpStatus })}
          </span>
        </div>
      ),
    },
    {
      key: 'error',
      header: t('syncLog.columns.error'),
      cell: (receipt) =>
        receipt.errorCode ? (
          <code className="break-all text-sm">
            {receipt.errorReason
              ? `${receipt.errorCode} · ${receipt.errorReason}`
              : receipt.errorCode}
          </code>
        ) : null,
    },
  ];

  return (
    <>
      <PageHeader title={t('syncLog.title')} description={t('syncLog.description')} />
      <div className="mb-4 grid gap-3 rounded-card border border-line bg-surface p-4 sm:grid-cols-3 sm:items-start">
        <SelectField
          size="md"
          label={t('syncLog.filterOutcome')}
          value={params.outcome}
          onChange={(event) => filter({ outcome: event.target.value as SyncLogParams['outcome'] })}
        >
          <option value="">{t('syncLog.allOutcomes')}</option>
          {SYNC_OUTCOMES.map((outcome) => (
            <option key={outcome} value={outcome}>
              {t(`syncLog.outcomes.${outcome}`)}
            </option>
          ))}
        </SelectField>
        <TextField
          size="md"
          type="date"
          label={t('syncLog.filterFrom')}
          value={params.receivedFrom}
          onChange={(event) => filter({ receivedFrom: event.target.value })}
        />
        <TextField
          size="md"
          type="date"
          label={t('syncLog.filterTo')}
          value={params.receivedTo}
          error={periodInvalid ? t('syncLog.periodInvalid') : undefined}
          onChange={(event) => filter({ receivedTo: event.target.value })}
        />
      </div>
      {params.deviceId || params.userId ? (
        <p className="mb-4 flex flex-wrap items-center gap-3 text-sm text-fg">
          {params.deviceId ? t('syncLog.deviceFilter') : t('syncLog.userFilter')}
          <Button variant="secondary" onClick={() => filter({ deviceId: '', userId: '' })}>
            {t('syncLog.clearFilter')}
          </Button>
        </p>
      ) : null}
      <p className="mb-3 text-sm text-fg-muted">{t('syncLog.timeZone', { zone: timeZone })}</p>
      {can(PERMISSIONS.SYNC_LOG_EXPORT) && !periodInvalid ? (
        <ExportButtons path="/sync-receipts" filters={syncLogFilters(params)} />
      ) : null}
      <ListStates
        isPending={!periodInvalid && list.isPending}
        error={list.error}
        isEmpty={periodInvalid || list.data?.items.length === 0}
        emptyTitle={t('syncLog.emptyTitle')}
        emptyDescription={t('syncLog.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('syncLog.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(receipt) => receipt.id}
          minWidth="64rem"
        />
        <Pagination
          page={params.page}
          pageSize={SYNC_LOG_PAGE_SIZE}
          total={list.data?.total ?? 0}
          onChange={(page) => setParams({ ...params, page })}
        />
      </ListStates>
    </>
  );
}
