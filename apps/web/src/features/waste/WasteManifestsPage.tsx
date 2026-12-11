import {
  classificationLabel,
  formatCalendarDate,
  PERMISSIONS,
  WASTE_MANIFEST_STATUSES,
  type WasteManifestSummary,
} from '@qhse/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { wasteManifestPath } from '../../app/navigation';
import { SiteFilterNotice } from '../../components/SiteFilterNotice';
import {
  Button,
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
  listWasteManifests,
  listWasteTypes,
  WASTE_PAGE_SIZE,
  type WasteManifestListParams,
  wasteKeys,
  wasteManifestKeys,
} from './api';
import { WasteManifestStatusBadge, WasteQuantity } from './WasteBadges';
import { WasteManifestFormDialog } from './WasteManifestForm';

/** `/waste-manifests`: the removals of the caller's sites and their tracking manifests. */
export default function WasteManifestsPage() {
  const { t } = useTranslation();
  usePageTitle(t('wasteManifests.list.title'));
  const can = usePermissions();
  const navigate = useNavigate();
  const locale = getCurrentLocale();
  const [creating, setCreating] = useState(false);
  const [address] = useSearchParams();
  const [params, setParams] = useState<WasteManifestListParams>(() => ({
    page: 1,
    search: '',
    status: enumParam(address, 'status', WASTE_MANIFEST_STATUSES),
    typeId: uuidParam(address, 'typeId'),
    siteId: uuidParam(address, 'siteId'),
  }));
  const filter = (change: Partial<WasteManifestListParams>) =>
    setParams((before) => ({ ...before, ...change, page: 1 }));
  const list = useQuery({
    queryKey: wasteManifestKeys.list(params),
    queryFn: ({ signal }) => listWasteManifests(params, signal),
    placeholderData: keepPreviousData,
  });
  const types = useQuery({
    queryKey: wasteKeys.types('all'),
    queryFn: ({ signal }) => listWasteTypes('all', signal),
  });

  const columns: DataTableColumn<WasteManifestSummary>[] = [
    {
      key: 'number',
      header: t('wasteManifests.list.columns.number'),
      className: 'font-mono whitespace-nowrap',
      cell: (manifest) => (
        <Link
          to={wasteManifestPath(manifest.id)}
          className="inline-flex min-h-touch items-center font-semibold text-primary underline underline-offset-4"
        >
          {manifest.number}
        </Link>
      ),
    },
    {
      key: 'type',
      header: t('wasteManifests.list.columns.type'),
      cell: (manifest) => classificationLabel(manifest.type, locale),
    },
    {
      key: 'quantity',
      header: t('wasteManifests.list.columns.quantity'),
      cell: (manifest) => (
        <span className="flex flex-col">
          <WasteQuantity quantity={manifest.quantity} unit={manifest.type.unit} />
          <span className="text-sm text-fg-muted">
            {t('wasteManifests.lotCount', { count: manifest.lotCount })}
          </span>
        </span>
      ),
    },
    {
      key: 'collector',
      header: t('wasteManifests.list.columns.collector'),
      cell: (manifest) => manifest.collector.name,
    },
    { key: 'site', header: t('wasteManifests.list.columns.site'), cell: (m) => m.site.name },
    {
      key: 'removedOn',
      header: t('wasteManifests.list.columns.removedOn'),
      cell: (manifest) =>
        manifest.removedOn ? formatCalendarDate(manifest.removedOn, locale) : '—',
    },
    {
      key: 'status',
      header: t('wasteManifests.list.columns.status'),
      cell: (manifest) => <WasteManifestStatusBadge status={manifest.status} />,
    },
  ];

  return (
    <>
      <PageHeader
        title={t('wasteManifests.list.title')}
        description={t('wasteManifests.list.description')}
        actions={
          can(PERMISSIONS.WASTE_MANAGE, { anywhere: true }) ? (
            <Button onClick={() => setCreating(true)}>{t('wasteManifests.create.open')}</Button>
          ) : undefined
        }
      />
      {params.siteId ? <SiteFilterNotice onClear={() => filter({ siteId: '' })} /> : null}
      <SearchBar
        label={t('wasteManifests.list.search')}
        submitLabel={t('waste.list.searchSubmit')}
        onSearch={(search) => filter({ search })}
      >
        <SelectField
          size="md"
          label={t('wasteManifests.list.filterStatus')}
          value={params.status}
          onChange={(event) =>
            filter({ status: event.target.value as WasteManifestListParams['status'] })
          }
        >
          <option value="">{t('waste.list.allStatuses')}</option>
          {WASTE_MANIFEST_STATUSES.map((status) => (
            <option key={status} value={status}>
              {t(`wasteManifests.statuses.${status}`)}
            </option>
          ))}
        </SelectField>
        <SelectField
          size="md"
          label={t('wasteManifests.list.filterType')}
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
        emptyTitle={t('wasteManifests.list.emptyTitle')}
        emptyDescription={t('wasteManifests.list.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('wasteManifests.list.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(manifest) => manifest.id}
          minWidth="60rem"
        />
        <Pagination
          page={params.page}
          pageSize={WASTE_PAGE_SIZE}
          total={list.data?.total ?? 0}
          onChange={(page) => setParams({ ...params, page })}
        />
      </ListStates>
      {creating ? (
        <WasteManifestFormDialog
          onClose={() => setCreating(false)}
          onSaved={(saved) => void navigate(wasteManifestPath(saved.id))}
        />
      ) : null}
    </>
  );
}
