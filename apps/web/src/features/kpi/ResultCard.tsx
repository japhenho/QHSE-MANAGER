import { formatNumber, type KpiResult, kpiMeasureHasRecords } from '@qhse/shared';
import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { kpiDefinitionPath, kpiRecordsPath } from '../../app/navigation';
import { Badge, Card } from '../../components/ui';
import { getCurrentLocale } from '../../i18n';
import { monthLabel } from '../../lib/period';
import {
  CATEGORY_LABELS,
  describeFormula,
  describeMeasure,
  formatKpiValue,
  KIND_LABELS,
  localized,
  NOT_COMPUTABLE_LABELS,
} from './labels';

/** The chart module is loaded only when a trend is to be drawn (lot P2-14). */
const TrendChart = lazy(() => import('./TrendChart'));

/** How many missing months are listed under a result; the rest is counted. */
const MISSING_SHOWN = 6;

const LINK = 'font-medium text-primary underline underline-offset-4';

/**
 * One indicator over a period: its value or why it is not computable, its definition
 * (formula, measures, period, version), its monthly trend with the same values in a
 * table, and the way to the records it counts.
 */
export function ResultCard({
  result,
  siteId,
  reasonText,
}: {
  result: KpiResult;
  /** The site the period is read on; empty for every site of the caller's scope. */
  siteId: string;
  /** Replaces the explanation of the reason (the dashboard's own wording). */
  reasonText?: string;
}) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const content = result.version?.content;
  const name = content ? localized(content.name, locale) : result.code;
  const unit = content ? localized(content.unit, locale) : '';
  const count = (value: number | null) =>
    value === null ? t('kpi.notMeasured') : formatNumber(value, locale);
  const records = {
    definitionId: result.definitionId,
    from: result.period.from,
    to: result.period.to,
    siteId,
  };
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
            {reasonText ?? (result.reason ? t(NOT_COMPUTABLE_LABELS[result.reason]) : null)}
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
      {result.missingConsumptions.length > 0 ? (
        <div className="mt-3 text-sm text-fg">
          <p className="font-medium">{t('kpi.missingConsumptionsTitle')}</p>
          <ul className="mt-1 list-disc pl-5" aria-label={t('kpi.missingConsumptionsTitle')}>
            {result.missingConsumptions.slice(0, MISSING_SHOWN).map((item) => (
              <li key={`${item.siteId}-${item.period}-${item.item}`}>
                {t('kpi.missingConsumptionItem', {
                  site: item.siteCode,
                  month: monthLabel(item.period, locale),
                  item: item.item,
                })}
              </li>
            ))}
          </ul>
          {result.missingConsumptions.length > MISSING_SHOWN ? (
            <p className="mt-1 text-fg-muted">
              {t('kpi.missingMore', {
                count: result.missingConsumptions.length - MISSING_SHOWN,
              })}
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
          <Link to={kpiDefinitionPath(result.definitionId)} className={LINK}>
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
      {result.months.length > 0 && content ? <MonthlyTrend result={result} name={name} /> : null}
      {content ? (
        <ul className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-sm">
          {kpiMeasureHasRecords(content.numerator) ? (
            <li>
              <Link to={kpiRecordsPath({ ...records, measure: 'numerator' })} className={LINK}>
                {t('kpi.records.numeratorLink')}
              </Link>
            </li>
          ) : null}
          {content.denominator && kpiMeasureHasRecords(content.denominator) ? (
            <li>
              <Link to={kpiRecordsPath({ ...records, measure: 'denominator' })} className={LINK}>
                {t('kpi.records.denominatorLink')}
              </Link>
            </li>
          ) : null}
        </ul>
      ) : null}
    </Card>
  );
}

/** The trend chart (on demand) and, always, the same months in a table. */
function MonthlyTrend({ result, name }: { result: KpiResult; name: string }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const content = result.version?.content;
  if (!content) return null;
  const drawable = result.months.some((month) => month.value !== null);
  const count = (value: number | null) => (value === null ? '—' : formatNumber(value, locale));
  return (
    <div className="mt-4">
      <h3 className="mb-2 text-sm font-semibold text-fg">{t('kpi.trend.title')}</h3>
      {drawable ? (
        <Suspense
          fallback={<p className="h-[132px] text-sm text-fg-muted">{t('kpi.trend.loading')}</p>}
        >
          <TrendChart
            months={result.months}
            content={content}
            label={t('kpi.trend.label', { name })}
          />
        </Suspense>
      ) : (
        <p className="text-sm text-fg-muted">{t('kpi.trend.none')}</p>
      )}
      {result.months.some((month) => month.value === null) ? (
        <p className="mt-1 flex items-center gap-2 text-xs text-fg-muted">
          <svg width="12" height="12" aria-hidden="true">
            <circle
              cx="6"
              cy="6"
              r="4"
              fill="none"
              stroke="var(--color-line-strong)"
              strokeWidth="2"
            />
          </svg>
          {t('kpi.trend.notComputableKey')}
        </p>
      ) : null}
      <details className="mt-2 text-sm">
        <summary className="cursor-pointer font-medium text-primary">
          {t('kpi.trend.table')}
        </summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-left">
            <caption className="sr-only">{t('kpi.trend.label', { name })}</caption>
            <thead className="text-fg-muted">
              <tr>
                <th scope="col" className="py-1 pr-3 font-medium">
                  {t('kpi.trend.month')}
                </th>
                <th scope="col" className="py-1 pr-3 text-right font-medium">
                  {t('kpi.trend.value')}
                </th>
                <th scope="col" className="py-1 pr-3 text-right font-medium">
                  {t('kpi.numerator')}
                </th>
                {content.denominator ? (
                  <th scope="col" className="py-1 pr-3 text-right font-medium">
                    {t('kpi.denominator')}
                  </th>
                ) : null}
                <th scope="col" className="py-1 text-right font-medium">
                  {t('kpi.trend.version')}
                </th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {result.months.map((month) => (
                <tr key={month.period} className="border-t border-line">
                  <th scope="row" className="py-1 pr-3 font-normal">
                    {monthLabel(month.period, locale)}
                  </th>
                  <td className="py-1 pr-3 text-right">
                    {month.value !== null
                      ? formatKpiValue(month.value, content, locale)
                      : `${t('kpi.notComputable.label')}${month.reason ? ` — ${t(NOT_COMPUTABLE_LABELS[month.reason])}` : ''}`}
                  </td>
                  <td className="py-1 pr-3 text-right">{count(month.numerator)}</td>
                  {content.denominator ? (
                    <td className="py-1 pr-3 text-right">{count(month.denominator)}</td>
                  ) : null}
                  <td className="py-1 text-right">
                    {month.versionNumber === null ? '—' : `v${String(month.versionNumber)}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
