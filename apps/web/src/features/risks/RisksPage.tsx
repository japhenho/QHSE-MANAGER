import { formatDateTime, PERMISSIONS, RISK_STATUSES, type RiskSummary } from '@qhse/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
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
import { riskPath, ROUTES } from '../../app/navigation';
import { getCurrentLocale } from '../../i18n';
import { ExportButtons } from '../../components/ExportButtons';
import { usePermissions } from '../../lib/auth';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { ListStates } from '../access/ListStates';
import { listRisks, RISK_PAGE_SIZE, type RiskFilters, riskFilters, riskKeys } from './api';
import { RiskLevelBadge } from './RiskLevelBadge';

/** `/risks`: the register of the caller's scope, with the levels in force. */
export default function RisksPage() {
  const { t } = useTranslation();
  usePageTitle(t('risks.title'));
  const can = usePermissions();
  const locale = getCurrentLocale();
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState<RiskFilters>({
    status: 'ACTIVE',
    search: '',
    unassessed: false,
  });
  const list = useQuery({
    queryKey: riskKeys.list(filters, page),
    queryFn: ({ signal }) => listRisks(filters, page, signal),
    placeholderData: keepPreviousData,
  });
  const filter = (change: Partial<RiskFilters>) => {
    setFilters((before) => ({ ...before, ...change }));
    setPage(1);
  };

  const columns: DataTableColumn<RiskSummary>[] = [
    {
      key: 'number',
      header: t('risks.columns.number'),
      className: 'font-mono whitespace-nowrap',
      cell: (item) => (
        <Link
          to={riskPath(item.id)}
          className="inline-flex min-h-touch items-center font-semibold text-primary underline underline-offset-4"
        >
          {item.number}
        </Link>
      ),
    },
    {
      key: 'hazard',
      header: t('risks.columns.hazard'),
      cell: (item) => (
        <>
          <span className="block font-medium">{item.hazard}</span>
          <span className="block text-sm text-fg-muted">{item.activity}</span>
        </>
      ),
    },
    { key: 'site', header: t('risks.columns.site'), cell: (item) => item.siteName },
    {
      key: 'initial',
      header: t('risks.columns.initial'),
      cell: (item) => <RiskLevelBadge level={item.initialLevel} />,
    },
    {
      key: 'residual',
      header: t('risks.columns.residual'),
      cell: (item) => <RiskLevelBadge level={item.residualLevel} />,
    },
    {
      key: 'assessedAt',
      header: t('risks.columns.assessedAt'),
      cell: (item) =>
        item.assessedAt
          ? formatDateTime(item.assessedAt, { locale, timeZone: item.siteTimeZone })
          : '—',
    },
  ];

  return (
    <>
      <PageHeader
        title={t('risks.title')}
        description={t('risks.description')}
        actions={
          can(PERMISSIONS.RISK_MANAGE, { anywhere: true }) ? (
            <Link to={ROUTES.riskNew} className={buttonClasses()}>
              {t('risks.create.open')}
            </Link>
          ) : undefined
        }
      />
      <SearchBar
        label={t('risks.filters.search')}
        submitLabel={t('risks.filters.submit')}
        onSearch={(search) => filter({ search })}
      >
        <SelectField
          size="md"
          label={t('risks.filters.status')}
          value={filters.status}
          onChange={(event) => filter({ status: event.target.value as RiskFilters['status'] })}
        >
          {RISK_STATUSES.map((status) => (
            <option key={status} value={status}>
              {t(`risks.statuses.${status}`)}
            </option>
          ))}
        </SelectField>
        <Checkbox
          label={t('risks.filters.unassessed')}
          checked={filters.unassessed}
          onChange={(event) => filter({ unassessed: event.target.checked })}
        />
      </SearchBar>
      {can(PERMISSIONS.RISK_EXPORT, { anywhere: true }) ? (
        <ExportButtons path="/risks" filters={riskFilters(filters)} />
      ) : null}
      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.items.length === 0}
        emptyTitle={t('risks.emptyTitle')}
        emptyDescription={t('risks.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('risks.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(item) => item.id}
          minWidth="48rem"
        />
        <Pagination
          page={page}
          pageSize={RISK_PAGE_SIZE}
          total={list.data?.total ?? 0}
          onChange={setPage}
        />
      </ListStates>
    </>
  );
}
