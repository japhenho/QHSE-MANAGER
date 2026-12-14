import {
  type EmissionReadingView,
  formatCalendarDate,
  formatDateTime,
  formatFileSize,
  PERMISSIONS,
} from '@qhse/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  capaFromEmissionReadingPath,
  emissionPointPath,
  emissionReadingPath,
  ROUTES,
} from '../../app/navigation';
import { Button, buttonClasses, Card, Notice, PageHeader } from '../../components/ui';
import { getCurrentLocale } from '../../i18n';
import { usePermissions } from '../../lib/auth';
import { browser } from '../../lib/browser';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { ListStates } from '../access/ListStates';
import { CalibrationStateBadge } from '../equipment/EquipmentBadges';
import { emissionKeys, getEmissionReading, requestEmissionReportLink } from './api';
import {
  EmissionBoundsText,
  EmissionResultBadge,
  EmissionValue,
  InstrumentFlag,
  parameterName,
} from './EmissionBadges';
import { describeEmissionError } from './errors';
import { ReadingDialog } from './ReadingDialog';

/** `/emission-readings/:id`: a reading, the limit it was compared with, its instrument. */
export default function EmissionReadingPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const reading = useQuery({
    queryKey: emissionKeys.reading(id),
    queryFn: ({ signal }) => getEmissionReading(id, signal),
  });
  const data = reading.data;
  const title = data ? t('emissions.reading.title', { number: data.number }) : '…';
  usePageTitle(title);
  return (
    <>
      <PageHeader
        title={title}
        actions={
          <Link
            to={data ? emissionPointPath(data.point.id) : ROUTES.emissionReadings}
            className={buttonClasses({ variant: 'secondary' })}
          >
            {data ? t('emissions.reading.backToPoint') : t('emissions.readings.title')}
          </Link>
        }
      />
      <ListStates
        isPending={reading.isPending}
        error={reading.error}
        isEmpty={false}
        emptyTitle=""
        onRetry={() => void reading.refetch()}
      >
        {data ? <ReadingBody reading={data} /> : null}
      </ListStates>
    </>
  );
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-sm font-semibold text-fg-muted">{label}</dt>
      <dd className="break-words whitespace-pre-wrap text-fg">{children}</dd>
    </div>
  );
}

function ReadingBody({ reading }: { reading: EmissionReadingView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const can = usePermissions();
  const navigate = useNavigate();
  const [correcting, setCorrecting] = useState(false);
  const download = useMutation({
    mutationFn: () => requestEmissionReportLink(reading.id),
    onSuccess: (link) => browser.open(link.url),
  });
  const unit = reading.parameter.unit;
  const mayAct = reading.actionable && can(PERMISSIONS.CAPA_MANAGE, { anywhere: true });
  return (
    <div className="flex flex-col gap-6">
      {reading.correctedBy ? (
        <Notice tone="info">
          {t('emissions.reading.corrected', { number: reading.correctedBy.number })}{' '}
          <Link
            to={emissionReadingPath(reading.correctedBy.id)}
            className="font-semibold text-primary underline underline-offset-4"
          >
            {t('emissions.reading.openCorrection')}
          </Link>
        </Notice>
      ) : null}
      {reading.instrumentFlagged ? (
        <Notice tone="warning">{t('emissions.reading.flaggedExplanation')}</Notice>
      ) : null}
      <Card>
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Item label={t('emissions.readings.fields.point')}>
            <Link
              to={emissionPointPath(reading.point.id)}
              className="text-primary underline underline-offset-4"
            >
              {t('emissions.readings.pointName', {
                code: reading.point.code,
                name: reading.point.name,
              })}
            </Link>
          </Item>
          <Item label={t('emissions.points.fields.site')}>
            {t('incidents.siteOption', {
              company: reading.site.companyName,
              site: reading.site.name,
            })}
          </Item>
          <Item label={t('emissions.readings.fields.parameter')}>
            {parameterName(reading.parameter, locale)}
          </Item>
          <Item label={t('emissions.readings.fields.sampledOn')}>
            {formatCalendarDate(reading.sampledOn, locale)}
          </Item>
          <Item label={t('emissions.readings.fields.value')}>
            <EmissionValue value={reading.value} unit={unit} />
          </Item>
          <Item label={t('emissions.readings.fields.result')}>
            <EmissionResultBadge result={reading.result} />
          </Item>
          <Item label={t('emissions.readings.fields.limit')}>
            {reading.limit ? (
              <span className="flex flex-col gap-1">
                <EmissionBoundsText bounds={reading.limit} unit={unit} />
                <span className="text-sm text-fg-muted">
                  {t('emissions.reading.limitFrom', {
                    day: formatCalendarDate(reading.limit.effectiveFrom, locale),
                    origin: reading.limitOrigin ?? '',
                  })}
                </span>
              </span>
            ) : (
              t('emissions.reading.noLimit')
            )}
          </Item>
          {reading.method ? (
            <Item label={t('emissions.readings.fields.method')}>{reading.method}</Item>
          ) : null}
          {reading.laboratory ? (
            <Item label={t('emissions.readings.fields.laboratory')}>{reading.laboratory}</Item>
          ) : null}
          <Item label={t('emissions.readings.fields.instrument')}>
            {reading.instrument ? (
              <span className="flex flex-col gap-1">
                {t('emissions.readings.instrumentOption', {
                  number: reading.instrument.number,
                  name: reading.instrument.name,
                })}
                {reading.instrumentState ? (
                  <span className="flex flex-wrap items-center gap-2 text-sm">
                    {t('emissions.reading.stateThatDay')}
                    <CalibrationStateBadge state={reading.instrumentState} />
                  </span>
                ) : null}
                {reading.instrumentStateNow &&
                reading.instrumentStateNow !== reading.instrumentState ? (
                  <span className="flex flex-wrap items-center gap-2 text-sm">
                    {t('emissions.reading.stateNow')}
                    <CalibrationStateBadge state={reading.instrumentStateNow} />
                  </span>
                ) : null}
                {reading.instrumentFlagged ? <InstrumentFlag /> : null}
              </span>
            ) : (
              t('emissions.reading.noInstrument')
            )}
          </Item>
          {reading.notes ? (
            <Item label={t('emissions.readings.fields.notes')}>{reading.notes}</Item>
          ) : null}
          {reading.corrects ? (
            <Item label={t('emissions.readings.fields.corrects')}>
              <span className="flex flex-col gap-1">
                <Link
                  to={emissionReadingPath(reading.corrects.id)}
                  className="font-mono font-semibold text-primary underline underline-offset-4"
                >
                  {reading.corrects.number}
                </Link>
                <span>
                  {t('emissions.history.reason', { reason: reading.correctionReason ?? '' })}
                </span>
              </span>
            </Item>
          ) : null}
          <Item label={t('emissions.readings.fields.recordedBy')}>
            {t('emissions.byOn', {
              who: reading.recordedBy.email,
              when: formatDateTime(reading.recordedAt, {
                locale,
                timeZone: reading.site.timeZone,
              }),
            })}
          </Item>
        </dl>
      </Card>
      {reading.report || reading.canCorrect || mayAct ? (
        <Card title={t('emissions.reading.actions')}>
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-3">
              {reading.report ? (
                <Button
                  variant="secondary"
                  loading={download.isPending}
                  onClick={() => download.mutate()}
                >
                  {t('emissions.reading.downloadReport', {
                    name: reading.report.name,
                    size: formatFileSize(reading.report.sizeBytes, locale),
                  })}
                </Button>
              ) : null}
              {reading.canCorrect ? (
                <Button variant="secondary" onClick={() => setCorrecting(true)}>
                  {t('emissions.reading.correct')}
                </Button>
              ) : null}
              {mayAct ? (
                <Link
                  to={capaFromEmissionReadingPath(reading.id)}
                  className={buttonClasses({ variant: 'secondary' })}
                >
                  {t('emissions.reading.createAction')}
                </Link>
              ) : null}
            </div>
            <div role="alert">
              {download.error ? (
                <Notice tone="danger">{describeEmissionError(download.error, t)}</Notice>
              ) : null}
            </div>
          </div>
        </Card>
      ) : null}
      {correcting ? (
        <ReadingDialog
          pointId={reading.point.id}
          corrects={reading}
          onClose={() => setCorrecting(false)}
          onSaved={(saved) => {
            setCorrecting(false);
            void navigate(emissionReadingPath(saved.id));
          }}
        />
      ) : null}
    </div>
  );
}
