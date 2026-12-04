import {
  emptyRiskMatrixDefinition,
  formatDateTime,
  PERMISSIONS,
  RISK_SCALE_MAX,
  RISK_SCALE_MIN,
  type RiskMatrixSite,
  type RiskMatrixSummary,
} from '@qhse/shared';
import type { TFunction } from 'i18next';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import {
  Button,
  DataTable,
  type DataTableColumn,
  Dialog,
  Notice,
  PageHeader,
  Pagination,
  SelectField,
} from '../../components/ui';
import { riskMatrixPath, riskMatrixVersionPath } from '../../app/navigation';
import { deviceTimeZone, getCurrentLocale } from '../../i18n';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { usePermissions } from '../../lib/auth';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { ListStates } from '../access/ListStates';
import {
  createMatrix,
  getPlaces,
  listMatrices,
  RISK_MATRIX_PAGE_SIZE,
  riskMatrixKeys,
} from './api';
import { describeRiskMatrixError } from './errors';

/** Where a matrix applies, in words. */
export function placeName(site: RiskMatrixSite | null, t: TFunction) {
  return site
    ? t('riskMatrices.place.site', { company: site.companyName, site: site.name })
    : t('riskMatrices.place.tenant');
}

/** `/risk-matrices`: the tenant's matrix and the sites', with their versions in force. */
export default function RiskMatricesPage() {
  const { t } = useTranslation();
  usePageTitle(t('riskMatrices.title'));
  const can = usePermissions();
  const locale = getCurrentLocale();
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const list = useQuery({
    queryKey: riskMatrixKeys.list(page),
    queryFn: ({ signal }) => listMatrices(page, signal),
    placeholderData: keepPreviousData,
  });
  const mayManage = can(PERMISSIONS.RISK_MATRIX_MANAGE, { anywhere: true });
  const places = useQuery({
    queryKey: riskMatrixKeys.places,
    queryFn: ({ signal }) => getPlaces(signal),
    enabled: mayManage,
  });
  const canCreate = Boolean(places.data && (places.data.tenant || places.data.sites.length > 0));

  const date = (item: RiskMatrixSummary, iso: string) =>
    formatDateTime(iso, { locale, timeZone: item.site?.timeZone ?? deviceTimeZone() });
  const columns: DataTableColumn<RiskMatrixSummary>[] = [
    {
      key: 'place',
      header: t('riskMatrices.columns.place'),
      cell: (item) => (
        <Link
          to={riskMatrixPath(item.id)}
          className="inline-flex min-h-touch items-center font-semibold text-primary underline underline-offset-4"
        >
          {placeName(item.site, t)}
        </Link>
      ),
    },
    {
      key: 'published',
      header: t('riskMatrices.columns.published'),
      cell: (item) =>
        item.published
          ? t('riskMatrices.versionSince', {
              number: item.published.number,
              date: date(item, item.published.publishedAt),
            })
          : t('riskMatrices.nonePublished'),
    },
    {
      key: 'draft',
      header: t('riskMatrices.columns.draft'),
      cell: (item) =>
        item.draft ? (
          <Link
            to={riskMatrixVersionPath(item.id, item.draft.id)}
            className="inline-flex min-h-touch items-center text-primary underline underline-offset-4"
          >
            {t('riskMatrices.versionNumber', { number: item.draft.number })}
          </Link>
        ) : (
          '—'
        ),
    },
  ];

  return (
    <>
      <PageHeader
        title={t('riskMatrices.title')}
        description={t('riskMatrices.description')}
        actions={
          canCreate ? (
            <Button onClick={() => setCreating(true)}>{t('riskMatrices.create.open')}</Button>
          ) : undefined
        }
      />
      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.items.length === 0}
        emptyTitle={t('riskMatrices.emptyTitle')}
        emptyDescription={t('riskMatrices.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('riskMatrices.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(item) => item.id}
          minWidth="36rem"
        />
        <Pagination
          page={page}
          pageSize={RISK_MATRIX_PAGE_SIZE}
          total={list.data?.total ?? 0}
          onChange={setPage}
        />
      </ListStates>
      {creating && places.data ? (
        <CreateDialog
          tenant={places.data.tenant}
          sites={places.data.sites}
          onClose={() => setCreating(false)}
        />
      ) : null}
    </>
  );
}

const SIZES = Array.from(
  { length: RISK_SCALE_MAX - RISK_SCALE_MIN + 1 },
  (_, index) => index + RISK_SCALE_MIN,
);
const TENANT = 'tenant';

/** Creates the matrix of a place, as an empty draft of the chosen dimensions. */
function CreateDialog({
  tenant,
  sites,
  onClose,
}: {
  tenant: boolean;
  sites: RiskMatrixSite[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const keys = useRef(new IdempotencyKeys()).current;
  const clientId = useRef(newClientId()).current;
  const [place, setPlace] = useState(tenant ? TENANT : (sites[0]?.id ?? ''));
  const [likelihood, setLikelihood] = useState(5);
  const [severity, setSeverity] = useState(5);
  const create = useMutation({
    mutationFn: () => {
      const body = {
        id: clientId,
        ...(place === TENANT ? {} : { siteId: place }),
        definition: emptyRiskMatrixDefinition(likelihood, severity),
      };
      return createMatrix(body, keys.keyFor(['create', body]));
    },
    onSuccess: (matrix) => {
      const draft = matrix.versions[0];
      void navigate(draft ? riskMatrixVersionPath(matrix.id, draft.id) : riskMatrixPath(matrix.id));
    },
  });
  return (
    <Dialog
      open
      title={t('riskMatrices.create.title')}
      description={t('riskMatrices.create.description')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={create.isPending}>
            {t('riskMatrices.cancel')}
          </Button>
          <Button loading={create.isPending} onClick={() => create.mutate()}>
            {t('riskMatrices.create.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <SelectField
          label={t('riskMatrices.create.place')}
          value={place}
          disabled={create.isPending}
          onChange={(event) => setPlace(event.target.value)}
        >
          {tenant ? <option value={TENANT}>{t('riskMatrices.place.tenant')}</option> : null}
          {sites.map((site) => (
            <option key={site.id} value={site.id}>
              {placeName(site, t)}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={t('riskMatrices.create.likelihoodSteps')}
          value={String(likelihood)}
          disabled={create.isPending}
          onChange={(event) => setLikelihood(Number(event.target.value))}
        >
          {SIZES.map((size) => (
            <option key={size} value={size}>
              {size}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={t('riskMatrices.create.severitySteps')}
          value={String(severity)}
          disabled={create.isPending}
          onChange={(event) => setSeverity(Number(event.target.value))}
        >
          {SIZES.map((size) => (
            <option key={size} value={size}>
              {size}
            </option>
          ))}
        </SelectField>
        <div role="alert">
          {create.error ? (
            <Notice tone="danger">{describeRiskMatrixError(create.error, t)}</Notice>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
