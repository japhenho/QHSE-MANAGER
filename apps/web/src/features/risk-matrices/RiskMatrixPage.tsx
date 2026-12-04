import {
  formatDateTime,
  type RiskMatrixVersionStatus,
  type RiskMatrixVersionSummary,
  type RiskMatrixView,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Badge,
  Button,
  buttonClasses,
  Card,
  DataTable,
  type DataTableColumn,
  Notice,
  PageHeader,
  type StatusTone,
} from '../../components/ui';
import { riskMatrixVersionPath, ROUTES } from '../../app/navigation';
import { deviceTimeZone, getCurrentLocale } from '../../i18n';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { ListStates } from '../access/ListStates';
import { createDraft, getMatrix, getMatrixHistory, riskMatrixKeys } from './api';
import { describeRiskMatrixError } from './errors';
import { placeName } from './RiskMatricesPage';

const TONES: Record<RiskMatrixVersionStatus, StatusTone> = {
  DRAFT: 'info',
  PUBLISHED: 'success',
  RETIRED: 'neutral',
};

export function VersionStatusBadge({ status }: { status: RiskMatrixVersionStatus }) {
  const { t } = useTranslation();
  return <Badge tone={TONES[status]}>{t(`riskMatrices.statuses.${status}`)}</Badge>;
}

/** Zone the dates of a matrix are shown in: its site's, or the device's for the tenant's. */
export function zoneOf(matrix: { site: { timeZone: string } | null }): string {
  return matrix.site?.timeZone ?? deviceTimeZone();
}

/** `/risk-matrices/:id`: where the matrix applies, its versions, its history. */
export default function RiskMatrixPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const matrix = useQuery({
    queryKey: riskMatrixKeys.detail(id),
    queryFn: ({ signal }) => getMatrix(id, signal),
  });
  const data = matrix.data;
  const title = data ? t('riskMatrices.matrixTitle', { place: placeName(data.site, t) }) : '…';
  usePageTitle(title);
  return (
    <>
      <PageHeader
        title={title}
        actions={
          <Link to={ROUTES.riskMatrices} className={buttonClasses({ variant: 'secondary' })}>
            {t('riskMatrices.back')}
          </Link>
        }
      />
      <ListStates
        isPending={matrix.isPending}
        error={matrix.error}
        isEmpty={false}
        emptyTitle=""
        onRetry={() => void matrix.refetch()}
      >
        {data ? (
          <div className="flex flex-col gap-6">
            <VersionsCard matrix={data} />
            <HistoryCard matrix={data} />
          </div>
        ) : null}
      </ListStates>
    </>
  );
}

function VersionsCard({ matrix }: { matrix: RiskMatrixView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const clientId = useRef(newClientId()).current;
  const draft = useMutation({
    mutationFn: () => createDraft(matrix.id, { id: clientId }, keys.keyFor(['draft', matrix.id])),
    onSuccess: (version) => {
      void queryClient.invalidateQueries({ queryKey: riskMatrixKeys.all });
      void navigate(riskMatrixVersionPath(matrix.id, version.id));
    },
  });
  const date = (iso: string | null) =>
    iso ? formatDateTime(iso, { locale, timeZone: zoneOf(matrix) }) : '—';
  const columns: DataTableColumn<RiskMatrixVersionSummary>[] = [
    {
      key: 'number',
      header: t('riskMatrices.columns.version'),
      cell: (item) => (
        <Link
          to={riskMatrixVersionPath(matrix.id, item.id)}
          className="inline-flex min-h-touch items-center font-semibold text-primary underline underline-offset-4"
        >
          {t('riskMatrices.versionNumber', { number: item.number })}
        </Link>
      ),
    },
    {
      key: 'status',
      header: t('riskMatrices.columns.status'),
      cell: (item) => <VersionStatusBadge status={item.status} />,
    },
    {
      key: 'created',
      header: t('riskMatrices.columns.created'),
      cell: (item) => date(item.createdAt),
    },
    {
      key: 'publishedAt',
      header: t('riskMatrices.columns.publishedAt'),
      cell: (item) => date(item.publishedAt),
    },
    {
      key: 'retiredAt',
      header: t('riskMatrices.columns.retiredAt'),
      cell: (item) => date(item.retiredAt),
    },
  ];
  return (
    <Card
      title={t('riskMatrices.versions.title')}
      aside={
        matrix.canManage && !matrix.draft ? (
          <Button loading={draft.isPending} onClick={() => draft.mutate()}>
            {t('riskMatrices.versions.newDraft')}
          </Button>
        ) : undefined
      }
    >
      <p className="mb-4 text-fg-muted">
        {matrix.published
          ? t('riskMatrices.versions.inForce', { number: matrix.published.number })
          : t('riskMatrices.versions.noneInForce')}
      </p>
      {matrix.site === null ? (
        <p className="mb-4 text-sm text-fg-muted">
          {t('riskMatrices.timesShownIn', { zone: zoneOf(matrix) })}
        </p>
      ) : null}
      <div role="alert">
        {draft.error ? (
          <Notice tone="danger">{describeRiskMatrixError(draft.error, t)}</Notice>
        ) : null}
      </div>
      <DataTable
        caption={t('riskMatrices.versions.title')}
        columns={columns}
        rows={matrix.versions}
        rowKey={(item) => item.id}
        minWidth="40rem"
      />
    </Card>
  );
}

const KNOWN_EVENTS = new Set([
  'created',
  'draft_created',
  'draft_updated',
  'version_published',
  'version_retired',
]);

function HistoryCard({ matrix }: { matrix: RiskMatrixView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const history = useQuery({
    queryKey: riskMatrixKeys.history(matrix.id),
    queryFn: ({ signal }) => getMatrixHistory(matrix.id, signal),
  });
  return (
    <Card title={t('riskMatrices.history.title')}>
      <ListStates
        isPending={history.isPending}
        error={history.error}
        isEmpty={history.data?.length === 0}
        emptyTitle={t('riskMatrices.history.empty')}
        onRetry={() => void history.refetch()}
      >
        <ol className="flex flex-col gap-4 border-l-2 border-line pl-4">
          {history.data?.map((entry) => {
            const event = entry.action.replace(/^risk_matrix\./, '');
            return (
              <li key={entry.id} className="flex flex-col gap-1">
                <p className="font-medium text-fg">
                  {KNOWN_EVENTS.has(event)
                    ? t(`riskMatrices.history.${event as 'created'}`, {
                        number: entry.versionNumber ?? '?',
                      })
                    : entry.action}
                </p>
                {entry.reason ? (
                  <p className="break-words whitespace-pre-wrap text-fg">
                    {t('riskMatrices.history.reason', { reason: entry.reason })}
                  </p>
                ) : null}
                <p className="text-sm text-fg-muted">
                  {formatDateTime(entry.occurredAt, { locale, timeZone: zoneOf(matrix) })}
                  {' · '}
                  {entry.actorEmail ?? t('riskMatrices.history.system')}
                </p>
              </li>
            );
          })}
        </ol>
      </ListStates>
    </Card>
  );
}
