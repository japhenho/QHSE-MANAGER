import type { DashboardList, DashboardView, KpiRecordType } from '@qhse/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ROUTES } from '../../app/navigation';
import { Badge, Card, DataStates, EmptyState, PageHeader } from '../../components/ui';
import { getCurrentLocale } from '../../i18n';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import type { KpiResultsFilters } from '../kpi/api';
import { describeKpiError } from '../kpi/errors';
import { localized } from '../kpi/labels';
import { defaultPeriod, PeriodFilters, periodProblem } from '../kpi/PeriodFilters';
import { ResultCard } from '../kpi/ResultCard';
import { dashboardKeys, getDashboard } from './api';
import { formatRecordDate, RECORD_PATHS, RecordStatusBadge } from './records';

type ListKey = Exclude<keyof DashboardView, 'from' | 'to' | 'sites' | 'indicators'>;

/** The attention lists, in the order shown, with the list page that holds them all. */
const LISTS: { key: ListKey; type: KpiRecordType; path: string; filter: Record<string, string> }[] =
  [
    {
      key: 'incidentsToProcess',
      type: 'INCIDENT',
      path: ROUTES.incidents,
      filter: { status: 'SUBMITTED' },
    },
    { key: 'overdueActions', type: 'CAPA', path: ROUTES.capa, filter: { overdue: 'true' } },
    {
      key: 'myActions',
      type: 'CAPA',
      path: ROUTES.capa,
      filter: { mine: 'true', active: 'true' },
    },
    {
      key: 'overdueInspections',
      type: 'INSPECTION',
      path: ROUTES.inspections,
      filter: { overdue: 'true' },
    },
    {
      key: 'myInspections',
      type: 'INSPECTION',
      path: ROUTES.inspections,
      filter: { mine: 'true', active: 'true' },
    },
  ];

/**
 * `/`: the dashboard (lot P2-14). Every figure comes from `GET /dashboard`, which sends
 * only the widgets of the permissions the user holds, on their scope: nothing here is
 * hidden after loading. The period applies to the indicators; the lists are the state now.
 */
export default function DashboardPage() {
  const { t } = useTranslation();
  usePageTitle(t('dashboard.title'));
  const [filters, setFilters] = useState<KpiResultsFilters>(() => ({
    ...defaultPeriod(new Date()),
    siteId: '',
  }));
  const problem = periodProblem(filters.from, filters.to);
  const query = useQuery({
    queryKey: dashboardKeys.view(filters),
    queryFn: ({ signal }) => getDashboard(filters, signal),
    enabled: problem === undefined,
    placeholderData: keepPreviousData,
  });
  const view = query.data;
  const lists = LISTS.flatMap((list) => {
    const data = view?.[list.key];
    return data ? [{ ...list, data }] : [];
  });
  const hasWidget = view !== undefined && (view.indicators !== undefined || lists.length > 0);

  return (
    <>
      <PageHeader title={t('dashboard.title')} description={t('dashboard.description')} />
      {hasWidget || view === undefined ? (
        <>
          <PeriodFilters
            filters={filters}
            sites={view?.sites ?? []}
            problem={problem}
            onChange={(patch) => setFilters((before) => ({ ...before, ...patch }))}
          />
          <p className="-mt-3 mb-6 text-sm text-fg-muted">{t('dashboard.periodHint')}</p>
        </>
      ) : null}
      {problem === undefined ? (
        <DataStates
          isPending={query.isPending}
          error={query.error}
          isEmpty={!hasWidget}
          emptyTitle={t('dashboard.empty')}
          emptyDescription={t('dashboard.emptyDescription')}
          onRetry={() => void query.refetch()}
          describeError={describeKpiError}
        >
          {lists.length > 0 ? (
            <ul className="mb-6 grid gap-4 md:grid-cols-2" aria-label={t('dashboard.listsLabel')}>
              {lists.map((list) => (
                <li key={list.key} className="min-w-0">
                  <AttentionList
                    listKey={list.key}
                    type={list.type}
                    list={list.data}
                    allPath={`${list.path}?${new URLSearchParams({
                      ...list.filter,
                      ...(filters.siteId ? { siteId: filters.siteId } : {}),
                    }).toString()}`}
                  />
                </li>
              ))}
            </ul>
          ) : null}
          {view?.indicators ? (
            view.indicators.length > 0 ? (
              <ul className="grid gap-4 lg:grid-cols-2" aria-label={t('kpi.resultsLabel')}>
                {view.indicators.map((result) => (
                  <li key={result.definitionId} className="min-w-0">
                    <ResultCard
                      result={result}
                      siteId={filters.siteId}
                      reasonText={
                        result.reason === 'no_site' && filters.siteId
                          ? t('dashboard.indicatorNotOnSite')
                          : undefined
                      }
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <Card title={t('kpi.title')}>
                <EmptyState title={t('kpi.empty')} description={t('kpi.emptyRead')} />
              </Card>
            )
          ) : null}
        </DataStates>
      ) : null}
    </>
  );
}

function AttentionList({
  listKey,
  type,
  list,
  allPath,
}: {
  listKey: ListKey;
  type: KpiRecordType;
  list: DashboardList;
  allPath: string;
}) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const title = t(`dashboard.lists.${listKey}.title`);
  return (
    <Card
      title={title}
      className="h-full"
      aside={
        <Badge tone={list.total > 0 ? 'warning' : 'neutral'}>
          {t('dashboard.count', { count: list.total })}
        </Badge>
      }
    >
      {list.items.length === 0 ? (
        <p className="text-sm text-fg-muted">{t(`dashboard.lists.${listKey}.empty`)}</p>
      ) : (
        <ul className="divide-y divide-line" aria-label={title}>
          {list.items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
              <div className="min-w-0">
                <Link
                  to={RECORD_PATHS[type](item.id)}
                  className="font-mono text-sm font-medium text-primary underline underline-offset-4"
                >
                  {item.number}
                </Link>
                {item.title ? (
                  <p className="truncate text-sm text-fg">
                    {typeof item.title === 'string' ? item.title : localized(item.title, locale)}
                  </p>
                ) : null}
                <p className="text-xs text-fg-muted">
                  {item.siteName}
                  {item.date ? ` · ${formatRecordDate(item.date, item.timeZone, locale)}` : ''}
                </p>
              </div>
              <RecordStatusBadge type={type} status={item.status} />
            </li>
          ))}
        </ul>
      )}
      {list.total > 0 ? (
        <p className="mt-3 text-sm">
          <Link to={allPath} className="font-medium text-primary underline underline-offset-4">
            {t('dashboard.seeAll', { count: list.total })}
          </Link>
        </p>
      ) : null}
    </Card>
  );
}
