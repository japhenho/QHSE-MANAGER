import {
  classificationLabel,
  formatDateTime,
  INCIDENT_STATUSES,
  type IncidentView,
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
import { incidentPath, ROUTES } from '../../app/navigation';
import { getCurrentLocale } from '../../i18n';
import { ExportButtons } from '../../components/ExportButtons';
import { SiteFilterNotice } from '../../components/SiteFilterNotice';
import { enumParam, flagParam, uuidParam } from '../../lib/list-url';
import { usePermissions } from '../../lib/auth';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { ListStates } from '../access/ListStates';
import {
  incidentFilters,
  incidentKeys,
  type IncidentListParams,
  INCIDENTS_PAGE_SIZE,
  listIncidents,
} from './api';
import { IncidentStatusBadge } from './IncidentStatusBadge';

export default function IncidentsPage() {
  const { t } = useTranslation();
  usePageTitle(t('incidents.title'));
  const can = usePermissions();
  const locale = getCurrentLocale();
  const [address] = useSearchParams();
  const [params, setParams] = useState<IncidentListParams>(() => ({
    page: 1,
    search: '',
    status: enumParam(address, 'status', INCIDENT_STATUSES),
    mine: flagParam(address, 'mine'),
    siteId: uuidParam(address, 'siteId'),
  }));

  const list = useQuery({
    queryKey: incidentKeys.list(params),
    queryFn: ({ signal }) => listIncidents(params, signal),
    placeholderData: keepPreviousData,
  });

  const columns: DataTableColumn<IncidentView>[] = [
    {
      key: 'number',
      header: t('incidents.columns.number'),
      className: 'font-mono whitespace-nowrap',
      cell: (incident) => (
        <Link
          to={incidentPath(incident.id)}
          className="inline-flex min-h-touch items-center font-semibold text-primary underline underline-offset-4"
        >
          {incident.number}
        </Link>
      ),
    },
    {
      key: 'title',
      header: t('incidents.columns.title'),
      cell: (incident) => incident.title ?? t('incidents.untitled'),
    },
    {
      key: 'eventType',
      header: t('incidents.columns.eventType'),
      cell: (incident) =>
        incident.eventType ? classificationLabel(incident.eventType, locale) : '—',
    },
    {
      key: 'site',
      header: t('incidents.columns.site'),
      cell: (incident) => incident.siteName,
    },
    {
      key: 'occurredAt',
      header: t('incidents.columns.occurredAt'),
      className: 'whitespace-nowrap',
      cell: (incident) =>
        incident.occurredAt
          ? formatDateTime(incident.occurredAt, { locale, timeZone: incident.siteTimeZone })
          : '—',
    },
    {
      key: 'status',
      header: t('incidents.columns.status'),
      cell: (incident) => <IncidentStatusBadge status={incident.status} />,
    },
  ];

  return (
    <>
      <PageHeader
        title={t('incidents.title')}
        description={t('incidents.description')}
        actions={
          can(PERMISSIONS.INCIDENT_REPORT, { anywhere: true }) ? (
            <Link to={ROUTES.incidentNew} className={buttonClasses()}>
              {t('incidents.report')}
            </Link>
          ) : null
        }
      />

      <SearchBar
        label={t('incidents.filters.search')}
        submitLabel={t('incidents.filters.submit')}
        onSearch={(search) => setParams({ ...params, page: 1, search })}
      >
        <SelectField
          size="md"
          label={t('incidents.filters.status')}
          value={params.status}
          onChange={(event) =>
            setParams({
              ...params,
              page: 1,
              status: event.target.value as IncidentListParams['status'],
            })
          }
        >
          <option value="">{t('incidents.filters.allStatuses')}</option>
          {INCIDENT_STATUSES.map((status) => (
            <option key={status} value={status}>
              {t(`incidents.statuses.${status}`)}
            </option>
          ))}
        </SelectField>
        <Checkbox
          label={t('incidents.filters.mine')}
          checked={params.mine}
          onChange={(event) => setParams({ ...params, page: 1, mine: event.target.checked })}
        />
      </SearchBar>
      {params.siteId ? (
        <SiteFilterNotice onClear={() => setParams({ ...params, page: 1, siteId: '' })} />
      ) : null}
      {can(PERMISSIONS.INCIDENT_EXPORT, { anywhere: true }) ? (
        <ExportButtons path="/incidents" filters={incidentFilters(params)} />
      ) : null}

      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.items.length === 0}
        emptyTitle={t('incidents.emptyTitle')}
        emptyDescription={t('incidents.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('incidents.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(incident) => incident.id}
          minWidth="48rem"
        />
        <Pagination
          page={params.page}
          pageSize={INCIDENTS_PAGE_SIZE}
          total={list.data?.total ?? 0}
          onChange={(page) => setParams({ ...params, page })}
        />
      </ListStates>
    </>
  );
}
