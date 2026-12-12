import {
  formatDateTime,
  PERMISSIONS,
  SPILL_MEDIA,
  SPILL_STATUSES,
  type SpillSummary,
} from '@qhse/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { spillPath } from '../../app/navigation';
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
import { listSpills, SPILLS_PAGE_SIZE, type SpillListParams, spillKeys } from './api';
import { SpillMedia, SpillQuantity, SpillStatusBadge } from './SpillBadges';
import { SpillFormDialog } from './SpillForm';

/** `/spills`: the spills of the caller's sites, and their response. */
export default function SpillsPage() {
  const { t } = useTranslation();
  usePageTitle(t('spills.list.title'));
  const can = usePermissions();
  const navigate = useNavigate();
  const locale = getCurrentLocale();
  const [reporting, setReporting] = useState(false);
  const [address] = useSearchParams();
  const [params, setParams] = useState<SpillListParams>(() => ({
    page: 1,
    search: '',
    status: enumParam(address, 'status', SPILL_STATUSES),
    medium: enumParam(address, 'medium', SPILL_MEDIA),
    siteId: uuidParam(address, 'siteId'),
  }));
  const filter = (change: Partial<SpillListParams>) =>
    setParams((before) => ({ ...before, ...change, page: 1 }));
  const list = useQuery({
    queryKey: spillKeys.list(params),
    queryFn: ({ signal }) => listSpills(params, signal),
    placeholderData: keepPreviousData,
  });

  const columns: DataTableColumn<SpillSummary>[] = [
    {
      key: 'number',
      header: t('spills.list.columns.number'),
      className: 'font-mono whitespace-nowrap',
      cell: (spill) => (
        <Link
          to={spillPath(spill.id)}
          className="inline-flex min-h-touch items-center font-semibold text-primary underline underline-offset-4"
        >
          {spill.number}
        </Link>
      ),
    },
    {
      key: 'occurredAt',
      header: t('spills.list.columns.occurredAt'),
      cell: (spill) => formatDateTime(spill.occurredAt, { locale, timeZone: spill.site.timeZone }),
    },
    { key: 'product', header: t('spills.list.columns.product'), cell: (spill) => spill.product },
    {
      key: 'quantity',
      header: t('spills.list.columns.quantity'),
      cell: (spill) => <SpillQuantity quantity={spill.estimatedQuantity} unit={spill.unit} />,
    },
    {
      key: 'media',
      header: t('spills.list.columns.media'),
      cell: (spill) => <SpillMedia media={spill.media} />,
    },
    { key: 'site', header: t('spills.list.columns.site'), cell: (spill) => spill.site.name },
    {
      key: 'status',
      header: t('spills.list.columns.status'),
      cell: (spill) => <SpillStatusBadge status={spill.status} />,
    },
  ];

  return (
    <>
      <PageHeader
        title={t('spills.list.title')}
        description={t('spills.list.description')}
        actions={
          can(PERMISSIONS.SPILL_REPORT, { anywhere: true }) ? (
            <Button onClick={() => setReporting(true)}>{t('spills.report.open')}</Button>
          ) : undefined
        }
      />
      {params.siteId ? <SiteFilterNotice onClear={() => filter({ siteId: '' })} /> : null}
      <SearchBar
        label={t('spills.list.search')}
        submitLabel={t('spills.list.searchSubmit')}
        onSearch={(search) => filter({ search })}
      >
        <SelectField
          size="md"
          label={t('spills.list.filterStatus')}
          value={params.status}
          onChange={(event) => filter({ status: event.target.value as SpillListParams['status'] })}
        >
          <option value="">{t('spills.list.allStatuses')}</option>
          {SPILL_STATUSES.map((status) => (
            <option key={status} value={status}>
              {t(`spills.statuses.${status}`)}
            </option>
          ))}
        </SelectField>
        <SelectField
          size="md"
          label={t('spills.list.filterMedium')}
          value={params.medium}
          onChange={(event) => filter({ medium: event.target.value as SpillListParams['medium'] })}
        >
          <option value="">{t('spills.list.allMedia')}</option>
          {SPILL_MEDIA.map((medium) => (
            <option key={medium} value={medium}>
              {t(`spills.media.${medium}`)}
            </option>
          ))}
        </SelectField>
      </SearchBar>
      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.items.length === 0}
        emptyTitle={t('spills.list.emptyTitle')}
        emptyDescription={t('spills.list.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('spills.list.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(spill) => spill.id}
          minWidth="60rem"
        />
        <Pagination
          page={params.page}
          pageSize={SPILLS_PAGE_SIZE}
          total={list.data?.total ?? 0}
          onChange={(page) => setParams({ ...params, page })}
        />
      </ListStates>
      {reporting ? (
        <SpillFormDialog
          onClose={() => setReporting(false)}
          onSaved={(saved) => {
            setReporting(false);
            // Whoever only reports does not read spills: they stay on the list.
            if (can(PERMISSIONS.SPILL_READ, { anywhere: true })) void navigate(spillPath(saved.id));
          }}
        />
      ) : null}
    </>
  );
}
