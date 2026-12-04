import {
  ACTIVE_FILTERS,
  CLASSIFICATION_LEVELS,
  classificationLabel,
  type ClassificationValueView,
  INCIDENT_CLASSIFICATION_KINDS,
  PERMISSIONS,
} from '@qhse/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  Badge,
  buttonClasses,
  DataTable,
  type DataTableColumn,
  PageHeader,
  Pagination,
  SelectField,
} from '../../components/ui';
import { classificationValuePath, ROUTES } from '../../app/navigation';
import { getCurrentLocale } from '../../i18n';
import { usePermissions } from '../../lib/auth';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { ListStates } from '../access/ListStates';
import { classificationKeys, listValues, VALUES_PAGE_SIZE, type ValueListParams } from './api';
import { ResolvedValues } from './ResolvedValues';

export default function IncidentClassificationPage() {
  const { t } = useTranslation();
  usePageTitle(t('incidentClassification.title'));
  const can = usePermissions();
  const locale = getCurrentLocale();
  const [params, setParams] = useState<ValueListParams>({
    page: 1,
    kind: '',
    level: 'all',
    status: 'active',
  });

  const list = useQuery({
    queryKey: classificationKeys.list(params),
    queryFn: ({ signal }) => listValues(params, signal),
    placeholderData: keepPreviousData,
  });

  const columns: DataTableColumn<ClassificationValueView>[] = [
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
      cell: (value) => (
        <Link
          to={classificationValuePath(value.id)}
          className="inline-flex min-h-touch items-center font-semibold break-words text-primary underline underline-offset-4"
        >
          {classificationLabel(value, locale)}
        </Link>
      ),
    },
    {
      key: 'rank',
      header: t('incidentClassification.columns.rank'),
      cell: (value) => value.rank,
    },
    {
      key: 'level',
      header: t('incidentClassification.columns.level'),
      cell: (value) => value.siteName ?? t('incidentClassification.wholeTenant'),
    },
    {
      key: 'status',
      header: t('incidentClassification.columns.status'),
      cell: (value) =>
        value.active ? (
          <Badge tone="success">{t('incidentClassification.statusActive')}</Badge>
        ) : (
          <Badge tone="neutral">{t('incidentClassification.statusInactive')}</Badge>
        ),
    },
  ];

  return (
    <>
      <PageHeader
        title={t('incidentClassification.title')}
        description={t('incidentClassification.description')}
        actions={
          // The server decides for which sites (or the whole tenant) the user may create one.
          can(PERMISSIONS.INCIDENT_CLASSIFICATION_MANAGE, { anywhere: true }) ? (
            <Link to={ROUTES.incidentClassificationNew} className={buttonClasses()}>
              {t('incidentClassification.create')}
            </Link>
          ) : null
        }
      />

      <div className="flex flex-wrap items-end gap-3 rounded-card border border-line bg-surface p-4">
        <SelectField
          size="md"
          label={t('incidentClassification.filters.kind')}
          value={params.kind}
          onChange={(event) =>
            setParams({ ...params, page: 1, kind: event.target.value as ValueListParams['kind'] })
          }
        >
          <option value="">{t('incidentClassification.filters.allKinds')}</option>
          {INCIDENT_CLASSIFICATION_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {t(`incidentClassification.kinds.${kind}`)}
            </option>
          ))}
        </SelectField>
        <SelectField
          size="md"
          label={t('incidentClassification.filters.level')}
          value={params.level}
          onChange={(event) =>
            setParams({
              ...params,
              page: 1,
              level: event.target.value as ValueListParams['level'],
            })
          }
        >
          {CLASSIFICATION_LEVELS.map((level) => (
            <option key={level} value={level}>
              {t(`incidentClassification.filters.levels.${level}`)}
            </option>
          ))}
        </SelectField>
        <SelectField
          size="md"
          label={t('incidentClassification.filters.status')}
          value={params.status}
          onChange={(event) =>
            setParams({
              ...params,
              page: 1,
              status: event.target.value as ValueListParams['status'],
            })
          }
        >
          {ACTIVE_FILTERS.map((status) => (
            <option key={status} value={status}>
              {t(`incidentClassification.filters.statuses.${status}`)}
            </option>
          ))}
        </SelectField>
      </div>

      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.items.length === 0}
        emptyTitle={t('incidentClassification.emptyTitle')}
        emptyDescription={t('incidentClassification.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('incidentClassification.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(value) => value.id}
          minWidth="44rem"
        />
        <Pagination
          page={params.page}
          pageSize={VALUES_PAGE_SIZE}
          total={list.data?.total ?? 0}
          onChange={(page) => setParams({ ...params, page })}
        />
      </ListStates>

      <ResolvedValues />
    </>
  );
}
