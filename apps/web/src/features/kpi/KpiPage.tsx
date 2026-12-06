import {
  formatNumber,
  KPI_PERIOD_MAX_MONTHS,
  type KpiResult,
  monthsBetween,
  PERMISSIONS,
  PERIOD_PATTERN,
} from '@qhse/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { kpiDefinitionPath, ROUTES } from '../../app/navigation';
import {
  Badge,
  buttonClasses,
  Card,
  DataStates,
  PageHeader,
  SelectField,
  TextField,
} from '../../components/ui';
import { getCurrentLocale } from '../../i18n';
import { usePermissions } from '../../lib/auth';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { monthLabel, periodOf, shiftPeriod } from '../../lib/period';
import { getKpiResults, kpiKeys, type KpiResultsFilters } from './api';
import { describeKpiError } from './errors';
import {
  CATEGORY_LABELS,
  describeFormula,
  describeMeasure,
  formatKpiValue,
  KIND_LABELS,
  localized,
  NOT_COMPUTABLE_LABELS,
} from './labels';

/** How many missing months are listed under a result; the rest is counted. */
const MISSING_SHOWN = 6;

/** The default period: from January to the last month ended. */
export function defaultPeriod(today: Date): { from: string; to: string } {
  const to = shiftPeriod(periodOf(today), 1);
  return { from: `${to.slice(0, 4)}-01`, to };
}

/** Why the period typed cannot be asked, or `undefined`. */
export function periodProblem(
  from: string,
  to: string,
): 'invalid' | 'order' | 'length' | undefined {
  if (!PERIOD_PATTERN.test(from) || !PERIOD_PATTERN.test(to)) return 'invalid';
  if (from > to) return 'order';
  return monthsBetween(from, to).length > KPI_PERIOD_MAX_MONTHS ? 'length' : undefined;
}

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
  const change = (patch: Partial<KpiResultsFilters>) =>
    setFilters((before) => ({ ...before, ...patch }));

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
      <div className="mb-6 grid gap-4 sm:grid-cols-3 lg:max-w-4xl">
        <TextField
          type="month"
          label={t('kpi.from')}
          value={filters.from}
          max={filters.to}
          onChange={(event) => change({ from: event.target.value })}
          error={
            problem === 'invalid' || problem === 'order' ? t(`kpi.period.${problem}`) : undefined
          }
        />
        <TextField
          type="month"
          label={t('kpi.to')}
          value={filters.to}
          min={filters.from}
          onChange={(event) => change({ to: event.target.value })}
          error={
            problem === 'length'
              ? t('kpi.period.length', { count: KPI_PERIOD_MAX_MONTHS })
              : undefined
          }
        />
        <SelectField
          label={t('kpi.site')}
          value={filters.siteId}
          onChange={(event) => change({ siteId: event.target.value })}
        >
          <option value="">{t('kpi.allSites', { count: sites.length })}</option>
          {sites.map((site) => (
            <option key={site.id} value={site.id}>
              {`${site.code} — ${site.name}`}
            </option>
          ))}
        </SelectField>
      </div>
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
                <ResultCard result={result} />
              </li>
            ))}
          </ul>
        </DataStates>
      ) : null}
    </>
  );
}

function ResultCard({ result }: { result: KpiResult }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const content = result.version?.content;
  const name = content ? localized(content.name, locale) : result.code;
  const unit = content ? localized(content.unit, locale) : '';
  const count = (value: number | null) =>
    value === null ? t('kpi.notMeasured') : formatNumber(value, locale);
  return (
    <Card
      title={name}
      className="h-full"
      aside={content ? <Badge tone="neutral">{t(KIND_LABELS[content.kind])}</Badge> : undefined}
    >
      {result.value !== null && content ? (
        <p className="text-3xl font-semibold text-fg">
          {formatKpiValue(result.value, content, locale)}
          <span className="ml-2 text-base font-normal text-fg-muted">{unit}</span>
        </p>
      ) : (
        <div>
          <Badge tone="warning">{t('kpi.notComputable.label')}</Badge>
          <p className="mt-2 text-sm text-fg">
            {result.reason ? t(NOT_COMPUTABLE_LABELS[result.reason]) : null}
          </p>
        </div>
      )}
      {result.missing.length > 0 ? (
        <div className="mt-3 text-sm text-fg">
          <p className="font-medium">{t('kpi.missingTitle')}</p>
          <ul className="mt-1 list-disc pl-5" aria-label={t('kpi.missingTitle')}>
            {result.missing.slice(0, MISSING_SHOWN).map((item) => (
              <li key={`${item.siteId}-${item.period}`}>
                {t('kpi.missingItem', {
                  site: item.siteCode,
                  month: monthLabel(item.period, locale),
                  categories: item.categories
                    .map((category) => t(CATEGORY_LABELS[category]))
                    .join(', '),
                })}
              </li>
            ))}
          </ul>
          {result.missing.length > MISSING_SHOWN ? (
            <p className="mt-1 text-fg-muted">
              {t('kpi.missingMore', { count: result.missing.length - MISSING_SHOWN })}
            </p>
          ) : null}
        </div>
      ) : null}
      <dl className="mt-4 grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
        <dt className="text-fg-muted">{t('kpi.period.label')}</dt>
        <dd>
          {result.period.from === result.period.to
            ? monthLabel(result.period.from, locale)
            : t('kpi.period.range', {
                from: monthLabel(result.period.from, locale),
                to: monthLabel(result.period.to, locale),
              })}
        </dd>
        {content ? (
          <>
            <dt className="text-fg-muted">{t('kpi.formula')}</dt>
            <dd>{describeFormula(content, t, locale)}</dd>
            <dt className="text-fg-muted">{t('kpi.numerator')}</dt>
            <dd>
              <span className="font-semibold">{count(result.numerator)}</span>
              {' — '}
              {describeMeasure(content.numerator, t)}
            </dd>
            {content.denominator ? (
              <>
                <dt className="text-fg-muted">{t('kpi.denominator')}</dt>
                <dd>
                  <span className="font-semibold">{count(result.denominator)}</span>
                  {' — '}
                  {describeMeasure(content.denominator, t)}
                </dd>
              </>
            ) : null}
          </>
        ) : null}
        <dt className="text-fg-muted">{t('kpi.sitesMeasured')}</dt>
        <dd>{t('kpi.sitesCount', { count: result.siteIds.length })}</dd>
        <dt className="text-fg-muted">{t('kpi.versionUsed')}</dt>
        <dd>
          <Link
            to={kpiDefinitionPath(result.definitionId)}
            className="font-medium text-primary underline underline-offset-4"
          >
            {result.version
              ? t('kpi.versionSince', {
                  code: result.code,
                  number: result.version.number,
                  month: monthLabel(result.version.effectiveFrom, locale),
                })
              : result.code}
          </Link>
        </dd>
      </dl>
    </Card>
  );
}
