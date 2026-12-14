import {
  ARCHIVE_FILTERS,
  EMISSION_POINT_KINDS,
  type EmissionPointSummary,
  PERMISSIONS,
} from '@qhse/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { emissionPointPath, ROUTES } from '../../app/navigation';
import { SiteFilterNotice } from '../../components/SiteFilterNotice';
import {
  Badge,
  Button,
  buttonClasses,
  DataTable,
  type DataTableColumn,
  PageHeader,
  Pagination,
  SearchBar,
  SelectField,
} from '../../components/ui';
import { usePermissions } from '../../lib/auth';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { enumParam, uuidParam } from '../../lib/list-url';
import { ListStates } from '../access/ListStates';
import {
  EMISSIONS_PAGE_SIZE,
  type EmissionPointListParams,
  emissionKeys,
  listEmissionPoints,
} from './api';
import { EmissionPointFormDialog } from './EmissionPointForm';

/** `/emission-points`: the measuring points of emissions and discharges of the caller's sites. */
export default function EmissionPointsPage() {
  const { t } = useTranslation();
  usePageTitle(t('emissions.points.title'));
  const can = usePermissions();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const [address] = useSearchParams();
  const [params, setParams] = useState<EmissionPointListParams>(() => ({
    page: 1,
    search: '',
    kind: enumParam(address, 'kind', EMISSION_POINT_KINDS),
    status: enumParam(address, 'status', ARCHIVE_FILTERS) || 'active',
    siteId: uuidParam(address, 'siteId'),
  }));
  const filter = (change: Partial<EmissionPointListParams>) =>
    setParams((before) => ({ ...before, ...change, page: 1 }));
  const list = useQuery({
    queryKey: emissionKeys.points(params),
    queryFn: ({ signal }) => listEmissionPoints(params, signal),
    placeholderData: keepPreviousData,
  });

  const columns: DataTableColumn<EmissionPointSummary>[] = [
    {
      key: 'code',
      header: t('emissions.points.columns.code'),
      className: 'font-mono whitespace-nowrap',
      cell: (point) => (
        <Link
          to={emissionPointPath(point.id)}
          className="inline-flex min-h-touch items-center font-semibold text-primary underline underline-offset-4"
        >
          {point.code}
        </Link>
      ),
    },
    {
      key: 'name',
      header: t('emissions.points.columns.name'),
      cell: (point) => (
        <span className="flex flex-wrap items-center gap-2">
          {point.name}
          {point.archivedAt ? (
            <Badge tone="neutral">{t('emissions.points.archivedBadge')}</Badge>
          ) : null}
        </span>
      ),
    },
    {
      key: 'kind',
      header: t('emissions.points.columns.kind'),
      cell: (point) => t(`emissions.kinds.${point.kind}`),
    },
    { key: 'site', header: t('emissions.points.columns.site'), cell: (point) => point.site.name },
  ];

  return (
    <>
      <PageHeader
        title={t('emissions.points.title')}
        description={t('emissions.points.description')}
        actions={
          <>
            <Link to={ROUTES.emissionReadings} className={buttonClasses({ variant: 'secondary' })}>
              {t('emissions.readings.title')}
            </Link>
            {can(PERMISSIONS.EMISSION_MANAGE, { anywhere: true }) ? (
              <Button onClick={() => setCreating(true)}>{t('emissions.points.create')}</Button>
            ) : null}
          </>
        }
      />
      {params.siteId ? <SiteFilterNotice onClear={() => filter({ siteId: '' })} /> : null}
      <SearchBar
        label={t('emissions.points.search')}
        submitLabel={t('emissions.points.searchSubmit')}
        onSearch={(search) => filter({ search })}
      >
        <SelectField
          size="md"
          label={t('emissions.points.filterKind')}
          value={params.kind}
          onChange={(event) =>
            filter({ kind: event.target.value as EmissionPointListParams['kind'] })
          }
        >
          <option value="">{t('emissions.points.allKinds')}</option>
          {EMISSION_POINT_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {t(`emissions.kinds.${kind}`)}
            </option>
          ))}
        </SelectField>
        <SelectField
          size="md"
          label={t('emissions.points.filterStatus')}
          value={params.status}
          onChange={(event) =>
            filter({ status: event.target.value as EmissionPointListParams['status'] })
          }
        >
          {ARCHIVE_FILTERS.map((status) => (
            <option key={status} value={status}>
              {t(`emissions.archiveFilters.${status}`)}
            </option>
          ))}
        </SelectField>
      </SearchBar>
      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.items.length === 0}
        emptyTitle={t('emissions.points.emptyTitle')}
        emptyDescription={t('emissions.points.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('emissions.points.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(point) => point.id}
          minWidth="44rem"
        />
        <Pagination
          page={params.page}
          pageSize={EMISSIONS_PAGE_SIZE}
          total={list.data?.total ?? 0}
          onChange={(page) => setParams({ ...params, page })}
        />
      </ListStates>
      {creating ? (
        <EmissionPointFormDialog
          onClose={() => setCreating(false)}
          onSaved={(saved) => {
            setCreating(false);
            void navigate(emissionPointPath(saved.id));
          }}
        />
      ) : null}
    </>
  );
}
