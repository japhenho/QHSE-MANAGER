import { formatDateTime, PERMISSIONS, PERMIT_STATUSES, type PermitSummary } from '@qhse/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Button,
  DataTable,
  type DataTableColumn,
  Dialog,
  Notice,
  PageHeader,
  Pagination,
  SearchBar,
  SelectField,
} from '../../components/ui';
import { permitPath } from '../../app/navigation';
import { SiteFilterNotice } from '../../components/SiteFilterNotice';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { usePermissions } from '../../lib/auth';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { enumParam, uuidParam } from '../../lib/list-url';
import { ListStates } from '../access/ListStates';
import {
  createPermit,
  getPermitOptions,
  getPermitSites,
  listPermits,
  PERMIT_PAGE_SIZE,
  permitKeys,
  type PermitListParams,
} from './permit-api';
import { describePermitError } from './permit-errors';
import { PermitStatusBadge } from './PermitBadges';

/** `/permits`: the work permits of the caller's sites, latest change first. */
export default function PermitsPage() {
  const { t } = useTranslation();
  usePageTitle(t('permits.list.title'));
  const can = usePermissions();
  const locale = getCurrentLocale();
  const [creating, setCreating] = useState(false);
  const [address] = useSearchParams();
  const [params, setParams] = useState<PermitListParams>(() => ({
    page: 1,
    status: enumParam(address, 'status', PERMIT_STATUSES),
    siteId: uuidParam(address, 'siteId'),
    search: '',
  }));
  const list = useQuery({
    queryKey: permitKeys.list(params),
    queryFn: ({ signal }) => listPermits(params, signal),
    placeholderData: keepPreviousData,
  });
  const date = (item: PermitSummary, iso: string | null) =>
    iso ? formatDateTime(iso, { locale, timeZone: item.site.timeZone }) : '—';

  const columns: DataTableColumn<PermitSummary>[] = [
    {
      key: 'number',
      header: t('permits.list.columns.number'),
      className: 'font-mono whitespace-nowrap',
      cell: (item) => (
        <Link
          to={permitPath(item.id)}
          className="inline-flex min-h-touch items-center font-semibold text-primary underline underline-offset-4"
        >
          {item.number}
        </Link>
      ),
    },
    {
      key: 'type',
      header: t('permits.list.columns.type'),
      className: 'break-words',
      cell: (item) => item.type.title[locale],
    },
    {
      key: 'location',
      header: t('permits.list.columns.location'),
      className: 'break-words',
      cell: (item) => item.location || '—',
    },
    { key: 'site', header: t('permits.list.columns.site'), cell: (item) => item.site.name },
    {
      key: 'period',
      header: t('permits.list.columns.period'),
      cell: (item) =>
        t('permits.list.period', {
          start: date(item, item.startsAt),
          end: date(item, item.endsAt),
        }),
    },
    {
      key: 'status',
      header: t('permits.list.columns.status'),
      cell: (item) => <PermitStatusBadge status={item.status} />,
    },
  ];

  return (
    <>
      <PageHeader
        title={t('permits.list.title')}
        description={t('permits.list.description')}
        actions={
          can(PERMISSIONS.PERMIT_MANAGE, { anywhere: true }) ? (
            <Button onClick={() => setCreating(true)}>{t('permits.create.open')}</Button>
          ) : undefined
        }
      />
      <SearchBar
        label={t('permits.list.search')}
        submitLabel={t('permits.list.searchSubmit')}
        onSearch={(search) => setParams({ ...params, page: 1, search })}
      >
        <SelectField
          size="md"
          label={t('permits.list.filterStatus')}
          value={params.status}
          onChange={(event) =>
            setParams({
              ...params,
              page: 1,
              status: event.target.value as PermitListParams['status'],
            })
          }
        >
          <option value="">{t('permits.list.allStatuses')}</option>
          {PERMIT_STATUSES.map((status) => (
            <option key={status} value={status}>
              {t(`permits.statuses.${status}`)}
            </option>
          ))}
        </SelectField>
      </SearchBar>
      {params.siteId ? (
        <SiteFilterNotice onClear={() => setParams({ ...params, page: 1, siteId: '' })} />
      ) : null}
      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.items.length === 0}
        emptyTitle={t('permits.list.emptyTitle')}
        emptyDescription={t('permits.list.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('permits.list.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(item) => item.id}
          minWidth="56rem"
        />
        <Pagination
          page={params.page}
          pageSize={PERMIT_PAGE_SIZE}
          total={list.data?.total ?? 0}
          onChange={(page) => setParams({ ...params, page })}
        />
      </ListStates>
      {creating ? <CreateDialog onClose={() => setCreating(false)} /> : null}
    </>
  );
}

/** Starts a draft on a site, under one of the types published there. */
function CreateDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const clientId = useRef(newClientId()).current;
  const [siteId, setSiteId] = useState('');
  const [typeId, setTypeId] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const sites = useQuery({
    queryKey: permitKeys.sites,
    queryFn: ({ signal }) => getPermitSites(signal),
  });
  const options = useQuery({
    queryKey: permitKeys.options(siteId),
    queryFn: ({ signal }) => getPermitOptions(siteId, signal),
    enabled: siteId !== '',
  });
  const create = useMutation({
    mutationFn: () => {
      const body = { id: clientId, siteId, permitTypeId: typeId };
      return createPermit(body, keys.keyFor(['create', body]));
    },
    onSuccess: (created) => {
      queryClient.setQueryData(permitKeys.detail(created.id), created);
      void queryClient.invalidateQueries({ queryKey: [...permitKeys.all, 'list'] });
      void navigate(permitPath(created.id));
    },
  });
  const busy = create.isPending;
  const required = (value: string) =>
    showErrors && value === '' ? t('permits.fields.required') : undefined;

  return (
    <Dialog
      open
      title={t('permits.create.title')}
      description={t('permits.create.description')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t('permits.cancel')}
          </Button>
          <Button
            loading={busy}
            onClick={() => {
              if (siteId === '' || typeId === '') {
                setShowErrors(true);
                return;
              }
              create.mutate();
            }}
          >
            {t('permits.create.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {sites.isSuccess && sites.data.length === 0 ? (
          <Notice tone="info">{t('permits.create.noSite')}</Notice>
        ) : null}
        <SelectField
          label={t('permits.fields.site')}
          value={siteId}
          disabled={busy || !sites.isSuccess}
          error={required(siteId)}
          onChange={(event) => {
            setSiteId(event.target.value);
            setTypeId('');
          }}
        >
          <option value="">{t('permits.choose')}</option>
          {sites.data?.map((site) => (
            <option key={site.id} value={site.id}>
              {t('incidents.siteOption', { company: site.companyName, site: site.name })}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={t('permits.fields.type')}
          value={typeId}
          disabled={busy || !options.isSuccess}
          error={required(typeId)}
          onChange={(event) => setTypeId(event.target.value)}
        >
          <option value="">{t('permits.choose')}</option>
          {options.data?.types.map((type) => (
            <option key={type.id} value={type.id}>
              {`${type.code} — ${type.title[locale]}`}
            </option>
          ))}
        </SelectField>
        {options.isSuccess && options.data.types.length === 0 ? (
          <Notice tone="info">{t('permits.create.noType')}</Notice>
        ) : null}
        <div role="alert">
          {create.error ? (
            <Notice tone="danger">{describePermitError(create.error, t)}</Notice>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
