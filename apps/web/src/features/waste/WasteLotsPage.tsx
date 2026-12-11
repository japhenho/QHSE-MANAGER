import {
  classificationLabel,
  formatCalendarDate,
  PERMISSIONS,
  WASTE_LOT_STATUSES,
  type WasteLotSummary,
  type WasteStockLine,
} from '@qhse/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { wasteLotPath } from '../../app/navigation';
import { SiteFilterNotice } from '../../components/SiteFilterNotice';
import {
  Button,
  Card,
  DataTable,
  type DataTableColumn,
  PageHeader,
  Pagination,
  SearchBar,
  SelectField,
} from '../../components/ui';
import { getCurrentLocale } from '../../i18n';
import { usePermissions } from '../../lib/auth';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { enumParam, uuidParam } from '../../lib/list-url';
import { ListStates } from '../access/ListStates';
import {
  getWasteStock,
  listWasteLots,
  listWasteTypes,
  WASTE_PAGE_SIZE,
  type WasteLotListParams,
  wasteKeys,
} from './api';
import { HazardBadge, WasteLotStatusBadge, WasteQuantity } from './WasteBadges';
import { WasteLotFormDialog } from './WasteLotForm';

/** `/waste`: what the caller's sites hold in stock, and the register of their lots. */
export default function WasteLotsPage() {
  const { t } = useTranslation();
  usePageTitle(t('waste.list.title'));
  const can = usePermissions();
  const navigate = useNavigate();
  const locale = getCurrentLocale();
  const [recording, setRecording] = useState(false);
  const [address] = useSearchParams();
  const [params, setParams] = useState<WasteLotListParams>(() => ({
    page: 1,
    search: '',
    status: enumParam(address, 'status', WASTE_LOT_STATUSES),
    typeId: uuidParam(address, 'typeId'),
    siteId: uuidParam(address, 'siteId'),
  }));
  const filter = (change: Partial<WasteLotListParams>) =>
    setParams((before) => ({ ...before, ...change, page: 1 }));
  const list = useQuery({
    queryKey: wasteKeys.list(params),
    queryFn: ({ signal }) => listWasteLots(params, signal),
    placeholderData: keepPreviousData,
  });
  const stock = useQuery({
    queryKey: wasteKeys.stock(params.siteId),
    queryFn: ({ signal }) => getWasteStock(params.siteId, signal),
  });
  const types = useQuery({
    queryKey: wasteKeys.types('all'),
    queryFn: ({ signal }) => listWasteTypes('all', signal),
  });

  const stockColumns: DataTableColumn<WasteStockLine>[] = [
    { key: 'site', header: t('waste.stock.columns.site'), cell: (line) => line.site.name },
    {
      key: 'type',
      header: t('waste.stock.columns.type'),
      cell: (line) => (
        <span className="flex flex-wrap items-center gap-2">
          <span>{classificationLabel(line.type, locale)}</span>
          <HazardBadge hazardous={line.type.hazardous} />
        </span>
      ),
    },
    {
      key: 'quantity',
      header: t('waste.stock.columns.quantity'),
      cell: (line) => <WasteQuantity quantity={line.quantity} unit={line.type.unit} />,
    },
    { key: 'lots', header: t('waste.stock.columns.lots'), cell: (line) => line.lotCount },
    {
      key: 'oldest',
      header: t('waste.stock.columns.oldest'),
      cell: (line) => formatCalendarDate(line.oldestProducedOn, locale),
    },
  ];

  const columns: DataTableColumn<WasteLotSummary>[] = [
    {
      key: 'number',
      header: t('waste.list.columns.number'),
      className: 'font-mono whitespace-nowrap',
      cell: (lot) => (
        <Link
          to={wasteLotPath(lot.id)}
          className="inline-flex min-h-touch items-center font-semibold text-primary underline underline-offset-4"
        >
          {lot.number}
        </Link>
      ),
    },
    {
      key: 'type',
      header: t('waste.list.columns.type'),
      cell: (lot) => classificationLabel(lot.type, locale),
    },
    {
      key: 'quantity',
      header: t('waste.list.columns.quantity'),
      cell: (lot) => <WasteQuantity quantity={lot.quantity} unit={lot.type.unit} />,
    },
    {
      key: 'producedOn',
      header: t('waste.list.columns.producedOn'),
      cell: (lot) => formatCalendarDate(lot.producedOn, locale),
    },
    { key: 'site', header: t('waste.list.columns.site'), cell: (lot) => lot.site.name },
    {
      key: 'storage',
      header: t('waste.list.columns.storage'),
      cell: (lot) => lot.storageLocation,
    },
    {
      key: 'status',
      header: t('waste.list.columns.status'),
      cell: (lot) => <WasteLotStatusBadge status={lot.status} />,
    },
  ];

  return (
    <>
      <PageHeader
        title={t('waste.list.title')}
        description={t('waste.list.description')}
        actions={
          can(PERMISSIONS.WASTE_MANAGE, { anywhere: true }) ? (
            <Button onClick={() => setRecording(true)}>{t('waste.record.open')}</Button>
          ) : undefined
        }
      />
      {params.siteId ? <SiteFilterNotice onClear={() => filter({ siteId: '' })} /> : null}
      <Card title={t('waste.stock.title')}>
        <p className="mb-4 text-sm text-fg-muted">{t('waste.stock.description')}</p>
        <ListStates
          isPending={stock.isPending}
          error={stock.error}
          isEmpty={stock.data?.items.length === 0}
          emptyTitle={t('waste.stock.emptyTitle')}
          emptyDescription={t('waste.stock.emptyBody')}
          onRetry={() => void stock.refetch()}
        >
          <DataTable
            caption={t('waste.stock.title')}
            columns={stockColumns}
            rows={stock.data?.items ?? []}
            rowKey={(line) => `${line.site.id}:${line.type.id}`}
            minWidth="44rem"
          />
        </ListStates>
      </Card>
      <SearchBar
        label={t('waste.list.search')}
        submitLabel={t('waste.list.searchSubmit')}
        onSearch={(search) => filter({ search })}
      >
        <SelectField
          size="md"
          label={t('waste.list.filterStatus')}
          value={params.status}
          onChange={(event) =>
            filter({ status: event.target.value as WasteLotListParams['status'] })
          }
        >
          <option value="">{t('waste.list.allStatuses')}</option>
          {WASTE_LOT_STATUSES.map((status) => (
            <option key={status} value={status}>
              {t(`waste.statuses.${status}`)}
            </option>
          ))}
        </SelectField>
        <SelectField
          size="md"
          label={t('waste.list.filterType')}
          value={params.typeId}
          onChange={(event) => filter({ typeId: event.target.value })}
        >
          <option value="">{t('waste.list.allTypes')}</option>
          {types.data?.items.map((type) => (
            <option key={type.id} value={type.id}>
              {classificationLabel(type, locale)}
            </option>
          ))}
        </SelectField>
      </SearchBar>
      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.items.length === 0}
        emptyTitle={t('waste.list.emptyTitle')}
        emptyDescription={t('waste.list.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('waste.list.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(lot) => lot.id}
          minWidth="60rem"
        />
        <Pagination
          page={params.page}
          pageSize={WASTE_PAGE_SIZE}
          total={list.data?.total ?? 0}
          onChange={(page) => setParams({ ...params, page })}
        />
      </ListStates>
      {recording ? (
        <WasteLotFormDialog
          onClose={() => setRecording(false)}
          onSaved={(saved) => void navigate(wasteLotPath(saved.id))}
        />
      ) : null}
    </>
  );
}
