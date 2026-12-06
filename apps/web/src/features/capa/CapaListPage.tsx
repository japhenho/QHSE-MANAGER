import {
  CAPA_PRIORITIES,
  CAPA_STATUSES,
  type CapaSummary,
  formatCalendarDate,
  PERMISSIONS,
} from '@qhse/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import {
  buttonClasses,
  Checkbox,
  DataTable,
  type DataTableColumn,
  PageHeader,
  Pagination,
  SearchBar,
  SelectField,
} from '../../components/ui';
import { capaPath, ROUTES } from '../../app/navigation';
import { getCurrentLocale } from '../../i18n';
import { ExportButtons } from '../../components/ExportButtons';
import { SiteFilterNotice } from '../../components/SiteFilterNotice';
import { enumParam, flagParam, uuidParam } from '../../lib/list-url';
import { usePermissions } from '../../lib/auth';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { ListStates } from '../access/ListStates';
import { CAPA_PAGE_SIZE, capaFilters, capaKeys, type CapaListParams, listActions } from './api';
import { CapaPriorityBadge, CapaStatusBadge, OverdueBadge } from './CapaBadges';

/** Actions of the caller's scope, the soonest due first; lateness comes from the server. */
export default function CapaListPage() {
  const { t } = useTranslation();
  usePageTitle(t('capa.title'));
  const can = usePermissions();
  const locale = getCurrentLocale();
  const [address] = useSearchParams();
  const [params, setParams] = useState<CapaListParams>(() => ({
    page: 1,
    search: '',
    status: enumParam(address, 'status', CAPA_STATUSES),
    priority: enumParam(address, 'priority', CAPA_PRIORITIES),
    overdue: flagParam(address, 'overdue'),
    mine: flagParam(address, 'mine'),
    active: flagParam(address, 'active'),
    siteId: uuidParam(address, 'siteId'),
  }));
  const list = useQuery({
    queryKey: capaKeys.list(params),
    queryFn: ({ signal }) => listActions(params, signal),
    placeholderData: keepPreviousData,
  });

  const columns: DataTableColumn<CapaSummary>[] = [
    {
      key: 'number',
      header: t('capa.columns.number'),
      className: 'font-mono whitespace-nowrap',
      cell: (item) => (
        <Link
          to={capaPath(item.id)}
          className="inline-flex min-h-touch items-center font-semibold text-primary underline underline-offset-4"
        >
          {item.number}
        </Link>
      ),
    },
    { key: 'title', header: t('capa.columns.title'), cell: (item) => item.title },
    { key: 'site', header: t('capa.columns.site'), cell: (item) => item.siteName },
    { key: 'owner', header: t('capa.columns.owner'), cell: (item) => item.owner.email },
    {
      key: 'dueDate',
      header: t('capa.columns.dueDate'),
      className: 'whitespace-nowrap',
      cell: (item) => (
        <span className="inline-flex flex-wrap items-center gap-2">
          {formatCalendarDate(item.dueDate, locale)}
          <OverdueBadge overdue={item.overdue} />
        </span>
      ),
    },
    {
      key: 'priority',
      header: t('capa.columns.priority'),
      cell: (item) => <CapaPriorityBadge priority={item.priority} />,
    },
    {
      key: 'status',
      header: t('capa.columns.status'),
      cell: (item) => <CapaStatusBadge status={item.status} />,
    },
  ];

  return (
    <>
      <PageHeader
        title={t('capa.title')}
        description={t('capa.description')}
        actions={
          can(PERMISSIONS.CAPA_MANAGE, { anywhere: true }) ? (
            <Link to={ROUTES.capaNew} className={buttonClasses({})}>
              {t('capa.newAction')}
            </Link>
          ) : undefined
        }
      />
      <SearchBar
        label={t('capa.filters.search')}
        submitLabel={t('capa.filters.submit')}
        onSearch={(search) => setParams({ ...params, page: 1, search })}
      >
        <SelectField
          size="md"
          label={t('capa.filters.status')}
          value={params.status}
          onChange={(event) =>
            setParams({
              ...params,
              page: 1,
              status: event.target.value as CapaListParams['status'],
            })
          }
        >
          <option value="">{t('capa.filters.allStatuses')}</option>
          {CAPA_STATUSES.map((status) => (
            <option key={status} value={status}>
              {t(`capa.statuses.${status}`)}
            </option>
          ))}
        </SelectField>
        <SelectField
          size="md"
          label={t('capa.filters.priority')}
          value={params.priority}
          onChange={(event) =>
            setParams({
              ...params,
              page: 1,
              priority: event.target.value as CapaListParams['priority'],
            })
          }
        >
          <option value="">{t('capa.filters.allPriorities')}</option>
          {CAPA_PRIORITIES.map((priority) => (
            <option key={priority} value={priority}>
              {t(`capa.priorities.${priority}`)}
            </option>
          ))}
        </SelectField>
        <Checkbox
          label={t('capa.filters.overdue')}
          checked={params.overdue}
          onChange={(event) => setParams({ ...params, page: 1, overdue: event.target.checked })}
        />
        <Checkbox
          label={t('capa.filters.mine')}
          checked={params.mine}
          onChange={(event) => setParams({ ...params, page: 1, mine: event.target.checked })}
        />
        <Checkbox
          label={t('capa.filters.active')}
          checked={params.active}
          onChange={(event) => setParams({ ...params, page: 1, active: event.target.checked })}
        />
      </SearchBar>
      {params.siteId ? (
        <SiteFilterNotice onClear={() => setParams({ ...params, page: 1, siteId: '' })} />
      ) : null}
      {can(PERMISSIONS.CAPA_EXPORT, { anywhere: true }) ? (
        <ExportButtons path="/capa" filters={capaFilters(params)} />
      ) : null}
      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.items.length === 0}
        emptyTitle={t('capa.emptyTitle')}
        emptyDescription={t('capa.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('capa.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(item) => item.id}
          minWidth="56rem"
        />
        <Pagination
          page={params.page}
          pageSize={CAPA_PAGE_SIZE}
          total={list.data?.total ?? 0}
          onChange={(page) => setParams({ ...params, page })}
        />
      </ListStates>
    </>
  );
}
