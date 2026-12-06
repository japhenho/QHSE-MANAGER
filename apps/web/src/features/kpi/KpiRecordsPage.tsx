import { type KpiRecord, type KpiRecordMeasure, uuidParamSchema } from '@qhse/shared';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { kpiDefinitionPath, kpiRecordsPath, ROUTES } from '../../app/navigation';
import {
  buttonClasses,
  DataStates,
  DataTable,
  type DataTableColumn,
  Notice,
  PageHeader,
} from '../../components/ui';
import { getCurrentLocale } from '../../i18n';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { monthLabel } from '../../lib/period';
import { formatRecordDate, RECORD_PATHS, RecordStatusBadge } from '../dashboard/records';
import { getKpiRecords, kpiKeys, type KpiRecordsFilters } from './api';
import { describeKpiError } from './errors';
import { describeMeasure, localized } from './labels';
import { periodProblem } from './PeriodFilters';

/** The filters of the page, read from its address; `undefined` when they are unusable. */
function filtersOf(params: URLSearchParams): KpiRecordsFilters | undefined {
  const definitionId = params.get('definitionId') ?? '';
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const siteId = params.get('siteId') ?? '';
  const measure: KpiRecordMeasure =
    params.get('measure') === 'denominator' ? 'denominator' : 'numerator';
  if (!uuidParamSchema.safeParse(definitionId).success) return undefined;
  if (siteId && !uuidParamSchema.safeParse(siteId).success) return undefined;
  if (periodProblem(from, to) !== undefined) return undefined;
  return { definitionId, from, to, siteId, measure };
}

/**
 * `/kpi/records`: the records a measure of an indicator counts over a period (lot P2-14).
 * Only those on sites where the user also reads the domain are listed; the others are
 * counted, never shown.
 */
export default function KpiRecordsPage() {
  const { t } = useTranslation();
  usePageTitle(t('kpi.records.title'));
  const [params] = useSearchParams();
  const filters = filtersOf(params);

  if (!filters) {
    return (
      <>
        <PageHeader title={t('kpi.records.title')} />
        <Notice tone="warning">{t('kpi.records.invalidLink')}</Notice>
        <Link
          to={ROUTES.kpi}
          className={buttonClasses({ variant: 'secondary', className: 'mt-4' })}
        >
          {t('kpi.records.back')}
        </Link>
      </>
    );
  }
  return <RecordsView filters={filters} />;
}

function RecordsView({ filters }: { filters: KpiRecordsFilters }) {
  const { t } = useTranslation();
  const query = useQuery({
    queryKey: kpiKeys.records(filters),
    queryFn: ({ signal }) => getKpiRecords(filters, signal),
  });
  const locale = getCurrentLocale();
  const data = query.data;
  const content = data?.version?.content;
  const measure = content
    ? filters.measure === 'numerator'
      ? content.numerator
      : content.denominator
    : null;
  const period =
    filters.from === filters.to
      ? monthLabel(filters.from, locale)
      : t('kpi.period.range', {
          from: monthLabel(filters.from, locale),
          to: monthLabel(filters.to, locale),
        });
  const columns: DataTableColumn<KpiRecord>[] = [
    {
      key: 'number',
      header: t('kpi.records.columns.number'),
      className: 'font-mono whitespace-nowrap',
      cell: (item) => (
        <Link
          to={RECORD_PATHS[item.type](item.id)}
          className="font-medium text-primary underline underline-offset-4"
        >
          {item.number}
        </Link>
      ),
    },
    {
      key: 'type',
      header: t('kpi.records.columns.type'),
      cell: (item) => t(`kpi.records.types.${item.type}`),
    },
    {
      key: 'title',
      header: t('kpi.records.columns.title'),
      cell: (item) => item.title ?? '—',
    },
    {
      key: 'site',
      header: t('kpi.records.columns.site'),
      className: 'whitespace-nowrap',
      cell: (item) => item.siteCode,
    },
    {
      key: 'date',
      header: t('kpi.records.columns.date'),
      className: 'whitespace-nowrap',
      cell: (item) => formatRecordDate(item.date, item.timeZone, locale),
    },
    {
      key: 'status',
      header: t('kpi.records.columns.status'),
      cell: (item) => <RecordStatusBadge type={item.type} status={item.status} />,
    },
  ];
  const otherMeasure: KpiRecordMeasure =
    filters.measure === 'numerator' ? 'denominator' : 'numerator';
  const canSwitch =
    content?.denominator !== null &&
    content?.denominator !== undefined &&
    content.denominator.source !== 'WORKED_HOURS';

  return (
    <>
      <PageHeader
        title={
          content
            ? t('kpi.records.titleOf', { name: localized(content.name, locale) })
            : t('kpi.records.title')
        }
        description={
          measure
            ? t('kpi.records.description', {
                measure: describeMeasure(measure, t),
                period,
              })
            : period
        }
        actions={
          <Link
            to={kpiDefinitionPath(filters.definitionId)}
            className={buttonClasses({ variant: 'secondary' })}
          >
            {t('kpi.records.definition')}
          </Link>
        }
      />
      <DataStates
        isPending={query.isPending}
        error={query.error}
        isEmpty={false}
        emptyTitle=""
        onRetry={() => void query.refetch()}
        describeError={describeKpiError}
      >
        {data ? (
          <div className="grid gap-4">
            {data.counted === null ? (
              <Notice tone="info">{t('kpi.records.noVersion')}</Notice>
            ) : (
              <p className="text-base text-fg">
                {t('kpi.records.counted', { count: data.counted })}
              </p>
            )}
            {data.hidden > 0 ? (
              <Notice tone="info">{t('kpi.records.hidden', { count: data.hidden })}</Notice>
            ) : null}
            {data.visibleTotal > data.items.length ? (
              <Notice tone="info">
                {t('kpi.records.truncated', {
                  shown: data.items.length,
                  count: data.visibleTotal,
                })}
              </Notice>
            ) : null}
            {canSwitch ? (
              <p className="text-sm">
                <Link
                  to={kpiRecordsPath({ ...filters, measure: otherMeasure })}
                  className="font-medium text-primary underline underline-offset-4"
                >
                  {t(
                    otherMeasure === 'numerator'
                      ? 'kpi.records.numeratorLink'
                      : 'kpi.records.denominatorLink',
                  )}
                </Link>
              </p>
            ) : null}
            {data.items.length > 0 ? (
              <DataTable
                caption={t('kpi.records.caption')}
                columns={columns}
                rows={data.items}
                rowKey={(item) => item.id}
                minWidth="44rem"
              />
            ) : data.counted !== null ? (
              <p className="text-sm text-fg-muted">{t('kpi.records.none')}</p>
            ) : null}
          </div>
        ) : null}
      </DataStates>
    </>
  );
}
