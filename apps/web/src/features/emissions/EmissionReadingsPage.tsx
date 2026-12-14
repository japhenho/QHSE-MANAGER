import { EMISSION_RESULTS, type EmissionReadingSummary, formatCalendarDate } from '@qhse/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { emissionPointPath, emissionReadingPath, ROUTES } from '../../app/navigation';
import { SiteFilterNotice } from '../../components/SiteFilterNotice';
import {
  buttonClasses,
  Checkbox,
  DataTable,
  type DataTableColumn,
  Notice,
  PageHeader,
  Pagination,
  SelectField,
} from '../../components/ui';
import { getCurrentLocale } from '../../i18n';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { enumParam, flagParam, uuidParam } from '../../lib/list-url';
import { ListStates } from '../access/ListStates';
import {
  EMISSIONS_PAGE_SIZE,
  type EmissionReadingListParams,
  emissionKeys,
  listEmissionReadings,
} from './api';
import {
  EmissionResultBadge,
  EmissionValue,
  InstrumentFlag,
  parameterName,
} from './EmissionBadges';

/**
 * `/emission-readings`: the readings of the caller's points, latest sample first;
 * exceedances and readings taken with an instrument not calibrated are filtered.
 */
export default function EmissionReadingsPage() {
  const { t } = useTranslation();
  usePageTitle(t('emissions.readings.title'));
  const locale = getCurrentLocale();
  const [address] = useSearchParams();
  const [params, setParams] = useState<EmissionReadingListParams>(() => ({
    page: 1,
    result: enumParam(address, 'result', EMISSION_RESULTS),
    flagged: flagParam(address, 'flagged'),
    includeCorrected: flagParam(address, 'includeCorrected'),
    siteId: uuidParam(address, 'siteId'),
    pointId: uuidParam(address, 'pointId'),
  }));
  const filter = (change: Partial<EmissionReadingListParams>) =>
    setParams((before) => ({ ...before, ...change, page: 1 }));
  const list = useQuery({
    queryKey: emissionKeys.readings(params),
    queryFn: ({ signal }) => listEmissionReadings(params, signal),
    placeholderData: keepPreviousData,
  });

  const columns: DataTableColumn<EmissionReadingSummary>[] = [
    {
      key: 'number',
      header: t('emissions.readings.columns.number'),
      className: 'font-mono whitespace-nowrap',
      cell: (reading) => (
        <Link
          to={emissionReadingPath(reading.id)}
          className="inline-flex min-h-touch items-center font-semibold text-primary underline underline-offset-4"
        >
          {reading.number}
        </Link>
      ),
    },
    {
      key: 'sampledOn',
      header: t('emissions.readings.columns.sampledOn'),
      cell: (reading) => formatCalendarDate(reading.sampledOn, locale),
    },
    {
      key: 'point',
      header: t('emissions.readings.columns.point'),
      cell: (reading) => (
        <Link
          to={emissionPointPath(reading.point.id)}
          className="text-primary underline underline-offset-4"
        >
          {t('emissions.readings.pointName', {
            code: reading.point.code,
            name: reading.point.name,
          })}
        </Link>
      ),
    },
    {
      key: 'parameter',
      header: t('emissions.readings.columns.parameter'),
      cell: (reading) => parameterName(reading.parameter, locale),
    },
    {
      key: 'value',
      header: t('emissions.readings.columns.value'),
      cell: (reading) => <EmissionValue value={reading.value} unit={reading.parameter.unit} />,
    },
    {
      key: 'result',
      header: t('emissions.readings.columns.result'),
      cell: (reading) => (
        <span className="flex flex-wrap items-center gap-2">
          <EmissionResultBadge result={reading.result} />
          {reading.instrumentFlagged ? <InstrumentFlag /> : null}
          {reading.correctedBy ? (
            <span className="text-sm text-fg-muted">
              {t('emissions.readings.correctedBy', { number: reading.correctedBy.number })}
            </span>
          ) : null}
        </span>
      ),
    },
    {
      key: 'site',
      header: t('emissions.readings.columns.site'),
      cell: (reading) => reading.site.name,
    },
  ];

  return (
    <>
      <PageHeader
        title={t('emissions.readings.title')}
        description={t('emissions.readings.description')}
        actions={
          <Link to={ROUTES.emissionPoints} className={buttonClasses({ variant: 'secondary' })}>
            {t('emissions.points.title')}
          </Link>
        }
      />
      {params.siteId ? <SiteFilterNotice onClear={() => filter({ siteId: '' })} /> : null}
      {params.pointId ? <Notice tone="info">{t('emissions.readings.pointFilter')}</Notice> : null}
      <div className="mb-4 flex flex-wrap items-end gap-4">
        <div className="w-full max-w-xs">
          <SelectField
            size="md"
            label={t('emissions.readings.filterResult')}
            value={params.result}
            onChange={(event) =>
              filter({ result: event.target.value as EmissionReadingListParams['result'] })
            }
          >
            <option value="">{t('emissions.readings.allResults')}</option>
            {EMISSION_RESULTS.map((result) => (
              <option key={result} value={result}>
                {t(`emissions.results.${result}`)}
              </option>
            ))}
          </SelectField>
        </div>
        <Checkbox
          label={t('emissions.readings.filterFlagged')}
          checked={params.flagged}
          onChange={(event) => filter({ flagged: event.target.checked })}
        />
        <Checkbox
          label={t('emissions.readings.filterCorrected')}
          checked={params.includeCorrected}
          onChange={(event) => filter({ includeCorrected: event.target.checked })}
        />
      </div>
      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.items.length === 0}
        emptyTitle={t('emissions.readings.emptyTitle')}
        emptyDescription={t('emissions.readings.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('emissions.readings.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(reading) => reading.id}
          minWidth="64rem"
        />
        <Pagination
          page={params.page}
          pageSize={EMISSIONS_PAGE_SIZE}
          total={list.data?.total ?? 0}
          onChange={(page) => setParams({ ...params, page })}
        />
      </ListStates>
    </>
  );
}
