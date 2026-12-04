import { formatDateTime, INVESTIGATION_STATUSES, type InvestigationSummary } from '@qhse/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  Checkbox,
  DataTable,
  type DataTableColumn,
  PageHeader,
  Pagination,
  SearchBar,
  SelectField,
} from '../../components/ui';
import { investigationPath } from '../../app/navigation';
import { getCurrentLocale } from '../../i18n';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { ListStates } from '../access/ListStates';
import {
  investigationKeys,
  type InvestigationListParams,
  INVESTIGATIONS_PAGE_SIZE,
  listInvestigations,
} from './api';
import { InvestigationStatusBadge } from './InvestigationStatusBadge';

/**
 * Investigations the caller sees: those of their scope, and those whose team they are
 * on (until approved). Any signed-in user reaches this page; the server filters.
 */
export default function InvestigationsPage() {
  const { t } = useTranslation();
  usePageTitle(t('investigations.title'));
  const locale = getCurrentLocale();
  const [params, setParams] = useState<InvestigationListParams>({
    page: 1,
    search: '',
    status: '',
    mine: false,
  });
  const list = useQuery({
    queryKey: investigationKeys.list(params),
    queryFn: ({ signal }) => listInvestigations(params, signal),
    placeholderData: keepPreviousData,
  });

  const columns: DataTableColumn<InvestigationSummary>[] = [
    {
      key: 'number',
      header: t('investigations.columns.number'),
      className: 'font-mono whitespace-nowrap',
      cell: (item) => (
        <Link
          to={investigationPath(item.id)}
          className="inline-flex min-h-touch items-center font-semibold text-primary underline underline-offset-4"
        >
          {item.number}
        </Link>
      ),
    },
    {
      key: 'incident',
      header: t('investigations.columns.incident'),
      cell: (item) =>
        t('investigations.incidentRef', {
          number: item.incidentNumber,
          title: item.incidentTitle ?? t('incidents.untitled'),
        }),
    },
    { key: 'site', header: t('investigations.columns.site'), cell: (item) => item.siteName },
    { key: 'lead', header: t('investigations.columns.lead'), cell: (item) => item.lead.email },
    {
      key: 'updatedAt',
      header: t('investigations.columns.updatedAt'),
      className: 'whitespace-nowrap',
      cell: (item) => formatDateTime(item.updatedAt, { locale, timeZone: item.siteTimeZone }),
    },
    {
      key: 'status',
      header: t('investigations.columns.status'),
      cell: (item) => <InvestigationStatusBadge status={item.status} />,
    },
  ];

  return (
    <>
      <PageHeader title={t('investigations.title')} description={t('investigations.description')} />
      <SearchBar
        label={t('investigations.filters.search')}
        submitLabel={t('investigations.filters.submit')}
        onSearch={(search) => setParams({ ...params, page: 1, search })}
      >
        <SelectField
          size="md"
          label={t('investigations.filters.status')}
          value={params.status}
          onChange={(event) =>
            setParams({
              ...params,
              page: 1,
              status: event.target.value as InvestigationListParams['status'],
            })
          }
        >
          <option value="">{t('investigations.filters.allStatuses')}</option>
          {INVESTIGATION_STATUSES.map((status) => (
            <option key={status} value={status}>
              {t(`investigations.statuses.${status}`)}
            </option>
          ))}
        </SelectField>
        <Checkbox
          label={t('investigations.filters.mine')}
          checked={params.mine}
          onChange={(event) => setParams({ ...params, page: 1, mine: event.target.checked })}
        />
      </SearchBar>
      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.items.length === 0}
        emptyTitle={t('investigations.emptyTitle')}
        emptyDescription={t('investigations.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('investigations.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(item) => item.id}
          minWidth="48rem"
        />
        <Pagination
          page={params.page}
          pageSize={INVESTIGATIONS_PAGE_SIZE}
          total={list.data?.total ?? 0}
          onChange={(page) => setParams({ ...params, page })}
        />
      </ListStates>
    </>
  );
}
