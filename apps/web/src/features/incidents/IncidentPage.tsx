import { classificationLabel, formatDateTime, type IncidentView } from '@qhse/shared';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { buttonClasses, PageHeader } from '../../components/ui';
import { PdfButton } from '../../components/PdfButton';
import { ROUTES } from '../../app/navigation';
import { getCurrentLocale } from '../../i18n';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { ListStates } from '../access/ListStates';
import { getIncident, incidentKeys } from './api';
import { IncidentActions } from './IncidentActions';
import { IncidentAttachments } from './IncidentAttachments';
import { IncidentForm } from './IncidentForm';
import { IncidentInvestigation } from './IncidentInvestigation';
import { IncidentReview } from './IncidentReview';
import { IncidentStatusBadge } from './IncidentStatusBadge';

/**
 * `/incidents/new` starts a declaration; `/incidents/:id` shows an incident. A draft is
 * only ever shown to its reporter (the server sees to it), as the declaration form.
 */
export default function IncidentPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const incident = useQuery({
    queryKey: incidentKeys.detail(id ?? ''),
    queryFn: ({ signal }) => getIncident(id ?? '', signal),
    enabled: id !== undefined,
    // The form is filled once from this data: never refresh it under the user's hands.
    staleTime: Infinity,
  });
  const data = incident.data;
  const title =
    id === undefined
      ? t('incidents.newTitle')
      : data
        ? t('incidents.pageTitle', {
            number: data.number,
            title: data.title ?? t('incidents.untitled'),
          })
        : '…';
  usePageTitle(title);

  const header = (
    <PageHeader
      title={title}
      actions={
        <>
          {data && data.status !== 'DRAFT' ? (
            <PdfButton path={`/incidents/${data.id}`} historyKey={incidentKeys.history(data.id)} />
          ) : null}
          <Link to={ROUTES.incidents} className={buttonClasses({ variant: 'secondary' })}>
            {t('incidents.back')}
          </Link>
        </>
      }
    />
  );

  if (id === undefined) {
    return (
      <>
        {header}
        <IncidentForm key="new" />
      </>
    );
  }
  return (
    <>
      {header}
      <ListStates
        isPending={incident.isPending}
        error={incident.error}
        isEmpty={false}
        emptyTitle=""
        onRetry={() => void incident.refetch()}
      >
        {data ? (
          data.status === 'DRAFT' ? (
            <IncidentForm key={data.id} incident={data} />
          ) : (
            <>
              <IncidentDetail incident={data} />
              <IncidentAttachments incident={data} />
              <IncidentInvestigation incident={data} />
              <IncidentActions incident={data} />
              <IncidentReview incident={data} />
            </>
          )
        ) : null}
      </ListStates>
    </>
  );
}

function Item({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? 'sm:col-span-2' : undefined}>
      <dt className="text-sm font-semibold text-fg-muted">{label}</dt>
      <dd className="break-words whitespace-pre-wrap text-fg">{children}</dd>
    </div>
  );
}

function IncidentDetail({ incident }: { incident: IncidentView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const date = (iso: string | null) =>
    iso ? formatDateTime(iso, { locale, timeZone: incident.siteTimeZone }) : '—';
  return (
    <section className="flex flex-col gap-5 rounded-card border border-line bg-surface p-4 sm:p-6">
      <div className="flex flex-wrap items-center gap-3">
        <IncidentStatusBadge status={incident.status} />
        <p className="text-sm text-fg-muted">{t('incidents.submittedNotice')}</p>
      </div>
      <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
        <Item label={t('incidents.columns.number')}>
          <span className="font-mono">{incident.number}</span>
        </Item>
        <Item label={t('incidents.columns.site')}>
          {t('incidents.siteOption', { company: incident.companyName, site: incident.siteName })}
        </Item>
        <Item label={t('incidents.fields.occurredAt')}>{date(incident.occurredAt)}</Item>
        <Item label={t('incidents.fields.eventType')}>
          {incident.eventType ? classificationLabel(incident.eventType, locale) : '—'}
        </Item>
        <Item label={t('incidents.fields.severity')}>
          {incident.severity ? classificationLabel(incident.severity, locale) : '—'}
        </Item>
        <Item label={t('incidents.fields.locationDetail')}>{incident.locationDetail ?? '—'}</Item>
        <Item label={t('incidents.fields.title')} wide>
          {incident.title ?? '—'}
        </Item>
        <Item label={t('incidents.fields.description')} wide>
          {incident.description ?? '—'}
        </Item>
        <Item label={t('incidents.reportedBy')}>{incident.reportedBy.email}</Item>
        <Item label={t('incidents.submittedAt')}>{date(incident.submittedAt)}</Item>
      </dl>
    </section>
  );
}
