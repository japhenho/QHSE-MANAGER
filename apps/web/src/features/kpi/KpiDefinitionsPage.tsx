import { type KpiDefinitionSummary, PERMISSIONS } from '@qhse/shared';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { kpiDefinitionPath, ROUTES } from '../../app/navigation';
import {
  Badge,
  buttonClasses,
  DataStates,
  DataTable,
  type DataTableColumn,
  PageHeader,
} from '../../components/ui';
import { getCurrentLocale } from '../../i18n';
import { usePermissions } from '../../lib/auth';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { monthLabel } from '../../lib/period';
import { kpiKeys, listKpiDefinitions } from './api';
import { describeKpiError } from './errors';
import { describeFormula, FORMULA_LABELS, KIND_LABELS, localized } from './labels';

/** `/kpi/definitions`: the indicators of the tenant, as configuration to validate. */
export default function KpiDefinitionsPage() {
  const { t } = useTranslation();
  usePageTitle(t('kpi.definitions.title'));
  const can = usePermissions();
  const locale = getCurrentLocale();
  const query = useQuery({
    queryKey: kpiKeys.definitions,
    queryFn: ({ signal }) => listKpiDefinitions(signal),
  });
  const mayManage = can(PERMISSIONS.KPI_MANAGE);
  const rows = query.data ?? [];

  const columns: DataTableColumn<KpiDefinitionSummary>[] = [
    {
      key: 'code',
      header: t('kpi.definitions.columns.code'),
      className: 'font-mono whitespace-nowrap',
      cell: (item) => (
        <Link
          to={kpiDefinitionPath(item.id)}
          className="inline-flex min-h-touch items-center font-semibold text-primary underline underline-offset-4"
        >
          {item.code}
        </Link>
      ),
    },
    {
      key: 'name',
      header: t('kpi.definitions.columns.name'),
      cell: (item) => (
        <>
          {localized(item.latest.content.name, locale)}
          {item.archived ? (
            <Badge tone="neutral" className="ml-2">
              {t('kpi.definitions.archived')}
            </Badge>
          ) : null}
        </>
      ),
    },
    {
      key: 'kind',
      header: t('kpi.definitions.columns.kind'),
      cell: (item) => t(KIND_LABELS[item.latest.content.kind]),
    },
    {
      key: 'formula',
      header: t('kpi.definitions.columns.formula'),
      cell: (item) => (
        <>
          <span className="font-medium">{t(FORMULA_LABELS[item.latest.content.formula])}</span>
          <span className="block text-sm text-fg-muted">
            {describeFormula(item.latest.content, t, locale)}
          </span>
        </>
      ),
    },
    {
      key: 'version',
      header: t('kpi.definitions.columns.version'),
      cell: (item) =>
        t('kpi.definitions.versionSince', {
          number: item.latest.number,
          month: monthLabel(item.latest.effectiveFrom, locale),
        }),
    },
  ];

  return (
    <>
      <PageHeader
        title={t('kpi.definitions.title')}
        description={t('kpi.definitions.description')}
        actions={
          <>
            <Link to={ROUTES.kpi} className={buttonClasses({ variant: 'secondary' })}>
              {t('kpi.definitions.back')}
            </Link>
            {mayManage ? (
              <Link to={ROUTES.kpiDefinitionNew} className={buttonClasses()}>
                {t('kpi.definitions.new')}
              </Link>
            ) : null}
          </>
        }
      />
      <DataStates
        isPending={query.isPending}
        error={query.error}
        isEmpty={rows.length === 0}
        emptyTitle={t('kpi.definitions.empty')}
        onRetry={() => void query.refetch()}
        describeError={describeKpiError}
      >
        <DataTable
          caption={t('kpi.definitions.title')}
          columns={columns}
          rows={rows}
          rowKey={(item) => item.id}
          minWidth="48rem"
        />
      </DataStates>
    </>
  );
}
