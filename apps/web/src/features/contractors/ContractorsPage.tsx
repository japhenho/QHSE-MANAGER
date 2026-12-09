import {
  CONTRACTOR_ACTIVITY_MAX_LENGTH,
  CONTRACTOR_NAME_MAX_LENGTH,
  CONTRACTOR_STANDING_FILTERS,
  CONTRACTOR_STATUSES,
  type ContractorSummary,
  PERMISSIONS,
} from '@qhse/shared';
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
  SelectField,
  TextAreaField,
  TextField,
} from '../../components/ui';
import { contractorPath } from '../../app/navigation';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { usePermissions } from '../../lib/auth';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { enumParam } from '../../lib/list-url';
import { ListStates } from '../access/ListStates';
import {
  CONTRACTORS_PAGE_SIZE,
  type ContractorListParams,
  contractorKeys,
  createContractor,
  listContractors,
} from './api';
import { ContractorStatusBadge, StandingBadges } from './ContractorBadges';
import { describeContractorError } from './errors';

/** `/contractors`: the register, those to watch first when filtered. */
export default function ContractorsPage() {
  const { t } = useTranslation();
  usePageTitle(t('contractors.list.title'));
  const can = usePermissions();
  const [creating, setCreating] = useState(false);
  const [address] = useSearchParams();
  const [params, setParams] = useState<ContractorListParams>(() => ({
    page: 1,
    search: '',
    status: enumParam(address, 'status', CONTRACTOR_STATUSES),
    standing: enumParam(address, 'standing', CONTRACTOR_STANDING_FILTERS) || 'all',
  }));
  const list = useQuery({
    queryKey: contractorKeys.list(params),
    queryFn: ({ signal }) => listContractors(params, signal),
    placeholderData: keepPreviousData,
  });

  const columns: DataTableColumn<ContractorSummary>[] = [
    {
      key: 'number',
      header: t('contractors.list.columns.number'),
      className: 'font-mono whitespace-nowrap',
      cell: (item) => (
        <Link
          to={contractorPath(item.id)}
          className="inline-flex min-h-touch items-center font-semibold text-primary underline underline-offset-4"
        >
          {item.number}
        </Link>
      ),
    },
    { key: 'name', header: t('contractors.list.columns.name'), cell: (item) => item.name },
    {
      key: 'activity',
      header: t('contractors.list.columns.activity'),
      cell: (item) => item.activity || '—',
    },
    {
      key: 'status',
      header: t('contractors.list.columns.status'),
      cell: (item) => <ContractorStatusBadge status={item.status} />,
    },
    {
      key: 'standing',
      header: t('contractors.list.columns.standing'),
      cell: (item) => <StandingBadges cleared={item.cleared} flags={item.flags} />,
    },
  ];

  return (
    <>
      <PageHeader
        title={t('contractors.list.title')}
        description={t('contractors.list.description')}
        actions={
          can(PERMISSIONS.CONTRACTOR_MANAGE) ? (
            <Button onClick={() => setCreating(true)}>{t('contractors.create.open')}</Button>
          ) : undefined
        }
      />
      <div className="grid max-w-3xl gap-4 sm:grid-cols-3">
        <TextField
          size="md"
          type="search"
          label={t('contractors.list.search')}
          value={params.search}
          onChange={(event) => setParams({ ...params, page: 1, search: event.target.value })}
        />
        <SelectField
          size="md"
          label={t('contractors.list.filterStanding')}
          value={params.standing}
          onChange={(event) =>
            setParams({
              ...params,
              page: 1,
              standing: event.target.value as ContractorListParams['standing'],
            })
          }
        >
          {CONTRACTOR_STANDING_FILTERS.map((filter) => (
            <option key={filter} value={filter}>
              {t(`contractors.list.standingFilters.${filter}`)}
            </option>
          ))}
        </SelectField>
        <SelectField
          size="md"
          label={t('contractors.list.filterStatus')}
          value={params.status}
          onChange={(event) =>
            setParams({
              ...params,
              page: 1,
              status: event.target.value as ContractorListParams['status'],
            })
          }
        >
          <option value="">{t('contractors.list.allStatuses')}</option>
          {CONTRACTOR_STATUSES.map((status) => (
            <option key={status} value={status}>
              {t(`contractors.statuses.${status}`)}
            </option>
          ))}
        </SelectField>
      </div>
      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.items.length === 0}
        emptyTitle={t('contractors.list.emptyTitle')}
        emptyDescription={t('contractors.list.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('contractors.list.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(item) => item.id}
          minWidth="48rem"
        />
        <Pagination
          page={params.page}
          pageSize={CONTRACTORS_PAGE_SIZE}
          total={list.data?.total ?? 0}
          onChange={(page) => setParams({ ...params, page })}
        />
      </ListStates>
      {creating ? <CreateDialog onClose={() => setCreating(false)} /> : null}
    </>
  );
}

/** A new contractor of the register: it starts pending. */
function CreateDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const clientId = useRef(newClientId()).current;
  const [name, setName] = useState('');
  const [activity, setActivity] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const create = useMutation({
    mutationFn: () => {
      const body = { id: clientId, name: name.trim(), activity: activity.trim() };
      return createContractor(body, keys.keyFor(['create', body]));
    },
    onSuccess: (created) => {
      queryClient.setQueryData(contractorKeys.detail(created.id), created);
      void queryClient.invalidateQueries({ queryKey: contractorKeys.all });
      void navigate(contractorPath(created.id));
    },
  });
  return (
    <Dialog
      open
      title={t('contractors.create.title')}
      description={t('contractors.create.description')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={create.isPending}>
            {t('contractors.cancel')}
          </Button>
          <Button
            loading={create.isPending}
            onClick={() => {
              if (!name.trim()) {
                setShowErrors(true);
                return;
              }
              create.mutate();
            }}
          >
            {t('contractors.create.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <TextField
          label={t('contractors.fields.name')}
          value={name}
          maxLength={CONTRACTOR_NAME_MAX_LENGTH}
          disabled={create.isPending}
          error={showErrors && !name.trim() ? t('contractors.fields.required') : undefined}
          onChange={(event) => setName(event.target.value)}
        />
        <TextAreaField
          label={t('contractors.fields.activity')}
          value={activity}
          rows={3}
          maxLength={CONTRACTOR_ACTIVITY_MAX_LENGTH}
          disabled={create.isPending}
          onChange={(event) => setActivity(event.target.value)}
        />
        <div role="alert">
          {create.error ? (
            <Notice tone="danger">{describeContractorError(create.error, t)}</Notice>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
