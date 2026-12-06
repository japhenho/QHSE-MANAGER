import { PERMISSIONS } from '@qhse/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ROUTES } from '../../app/navigation';
import { buttonClasses, DataStates, PageHeader } from '../../components/ui';
import { usePermissions } from '../../lib/auth';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { getKpiResults, kpiKeys, type KpiResultsFilters } from './api';
import { describeKpiError } from './errors';
import { defaultPeriod, PeriodFilters, periodProblem } from './PeriodFilters';
import { ResultCard } from './ResultCard';

/** `/kpi`: the value of each indicator over a period, on the sites of the caller's scope. */
export default function KpiPage() {
  const { t } = useTranslation();
  usePageTitle(t('kpi.title'));
  const can = usePermissions();
  const [filters, setFilters] = useState<KpiResultsFilters>(() => ({
    ...defaultPeriod(new Date()),
    siteId: '',
  }));
  const problem = periodProblem(filters.from, filters.to);
  const query = useQuery({
    queryKey: kpiKeys.results(filters),
    queryFn: ({ signal }) => getKpiResults(filters, signal),
    enabled: problem === undefined,
    placeholderData: keepPreviousData,
  });
  const sites = query.data?.sites ?? [];
  const results = query.data?.results ?? [];

  return (
    <>
      <PageHeader
        title={t('kpi.title')}
        description={t('kpi.description')}
        actions={
          <Link to={ROUTES.kpiDefinitions} className={buttonClasses({ variant: 'secondary' })}>
            {t('kpi.definitions.link')}
          </Link>
        }
      />
      <PeriodFilters
        filters={filters}
        sites={sites}
        problem={problem}
        onChange={(patch) => setFilters((before) => ({ ...before, ...patch }))}
      />
      {problem === undefined ? (
        <DataStates
          isPending={query.isPending}
          error={query.error}
          isEmpty={results.length === 0}
          emptyTitle={t('kpi.empty')}
          emptyDescription={can(PERMISSIONS.KPI_MANAGE) ? t('kpi.emptyManage') : t('kpi.emptyRead')}
          onRetry={() => void query.refetch()}
          describeError={describeKpiError}
        >
          <ul className="grid gap-4 lg:grid-cols-2" aria-label={t('kpi.resultsLabel')}>
            {results.map((result) => (
              <li key={result.definitionId}>
                <ResultCard result={result} siteId={filters.siteId} />
              </li>
            ))}
          </ul>
        </DataStates>
      ) : null}
    </>
  );
}
