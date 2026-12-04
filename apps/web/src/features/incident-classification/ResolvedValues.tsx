import { classificationLabel, type ResolvedClassificationValue } from '@qhse/shared';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, DataTable, type DataTableColumn, SelectField } from '../../components/ui';
import { getCurrentLocale } from '../../i18n';
import { ListStates } from '../access/ListStates';
import { classificationKeys, getResolved, listSites } from './api';

/**
 * What a declarant will be offered on a site: the site's own values win over those of the
 * whole tenant, and inactive values are left out. The server computes it.
 */
export function ResolvedValues() {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const headingId = useId();
  const [siteId, setSiteId] = useState('');

  const sites = useQuery({
    queryKey: classificationKeys.sites,
    queryFn: ({ signal }) => listSites(signal),
    retry: false,
  });
  const resolved = useQuery({
    queryKey: classificationKeys.resolved(siteId),
    queryFn: ({ signal }) => getResolved(siteId, signal),
  });

  const columns: DataTableColumn<ResolvedClassificationValue>[] = [
    {
      key: 'kind',
      header: t('incidentClassification.columns.kind'),
      cell: (value) => t(`incidentClassification.kinds.${value.kind}`),
    },
    {
      key: 'code',
      header: t('incidentClassification.columns.code'),
      className: 'font-mono whitespace-nowrap',
      cell: (value) => value.code,
    },
    {
      key: 'label',
      header: t('incidentClassification.columns.label'),
      cell: (value) => classificationLabel(value, locale),
    },
    {
      key: 'rank',
      header: t('incidentClassification.columns.rank'),
      cell: (value) => value.rank,
    },
    {
      key: 'origin',
      header: t('incidentClassification.columns.origin'),
      cell: (value) =>
        value.origin === 'site' ? (
          <Badge tone="info">{t('incidentClassification.origin.site')}</Badge>
        ) : (
          <Badge tone="neutral">{t('incidentClassification.origin.tenant')}</Badge>
        ),
    },
  ];

  return (
    <section aria-labelledby={headingId} className="mt-8 flex flex-col gap-4">
      <div>
        <h2 id={headingId} className="text-2xl font-bold text-fg">
          {t('incidentClassification.resolved.title')}
        </h2>
        <p className="text-fg-muted">{t('incidentClassification.resolved.description')}</p>
      </div>
      <div className="max-w-md">
        <SelectField
          size="md"
          label={t('incidentClassification.resolved.site')}
          value={siteId}
          hint={sites.isError ? t('incidentClassification.sitesUnavailable') : undefined}
          onChange={(event) => setSiteId(event.target.value)}
        >
          <option value="">{t('incidentClassification.wholeTenant')}</option>
          {sites.data?.items.map((site) => (
            <option key={site.id} value={site.id}>
              {site.name}
            </option>
          ))}
        </SelectField>
      </div>
      <ListStates
        isPending={resolved.isPending}
        error={resolved.error}
        isEmpty={resolved.data?.length === 0}
        emptyTitle={t('incidentClassification.resolved.emptyTitle')}
        onRetry={() => void resolved.refetch()}
      >
        <DataTable
          caption={t('incidentClassification.resolved.title')}
          columns={columns}
          rows={resolved.data ?? []}
          rowKey={(value) => value.id}
          minWidth="36rem"
        />
      </ListStates>
    </section>
  );
}
