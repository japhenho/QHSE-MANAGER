import {
  PERMISSIONS,
  TASK_ANALYSIS_STATUSES,
  TASK_ANALYSIS_TEAM_MAX_LENGTH,
  TASK_ANALYSIS_TITLE_MAX_LENGTH,
  type TaskAnalysisSummary,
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
import { taskAnalysisPath } from '../../app/navigation';
import { SiteFilterNotice } from '../../components/SiteFilterNotice';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { usePermissions } from '../../lib/auth';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { enumParam, uuidParam } from '../../lib/list-url';
import { ListStates } from '../access/ListStates';
import {
  type CreateTaskAnalysisBody,
  createTaskAnalysis,
  getTaskAnalysisOptions,
  listTaskAnalyses,
  TASK_ANALYSIS_PAGE_SIZE,
  taskAnalysisKeys,
  type TaskAnalysisListParams,
} from './api';
import { describeTaskAnalysisError } from './errors';
import { TaskAnalysisStatusBadge } from './TaskAnalysisBadges';

/** `/task-analyses`: the task analyses (JSA) of the caller's sites, latest change first. */
export default function TaskAnalysesPage() {
  const { t } = useTranslation();
  usePageTitle(t('taskAnalyses.list.title'));
  const can = usePermissions();
  const [creating, setCreating] = useState(false);
  const [address] = useSearchParams();
  const [params, setParams] = useState<TaskAnalysisListParams>(() => ({
    page: 1,
    status: enumParam(address, 'status', TASK_ANALYSIS_STATUSES),
    siteId: uuidParam(address, 'siteId'),
  }));
  const list = useQuery({
    queryKey: taskAnalysisKeys.list(params),
    queryFn: ({ signal }) => listTaskAnalyses(params, signal),
    placeholderData: keepPreviousData,
  });

  const columns: DataTableColumn<TaskAnalysisSummary>[] = [
    {
      key: 'number',
      header: t('taskAnalyses.list.columns.number'),
      className: 'font-mono whitespace-nowrap',
      cell: (item) => (
        <Link
          to={taskAnalysisPath(item.id)}
          className="inline-flex min-h-touch items-center font-semibold text-primary underline underline-offset-4"
        >
          {item.number}
        </Link>
      ),
    },
    {
      key: 'title',
      header: t('taskAnalyses.list.columns.title'),
      className: 'break-words',
      cell: (item) => item.title,
    },
    { key: 'site', header: t('taskAnalyses.list.columns.site'), cell: (item) => item.site.name },
    {
      key: 'content',
      header: t('taskAnalyses.list.columns.content'),
      cell: (item) => t('taskAnalyses.list.counts', { steps: item.steps, hazards: item.hazards }),
    },
    {
      key: 'status',
      header: t('taskAnalyses.list.columns.status'),
      cell: (item) => <TaskAnalysisStatusBadge status={item.status} />,
    },
  ];

  return (
    <>
      <PageHeader
        title={t('taskAnalyses.list.title')}
        description={t('taskAnalyses.list.description')}
        actions={
          can(PERMISSIONS.TASK_ANALYSIS_MANAGE, { anywhere: true }) ? (
            <Button onClick={() => setCreating(true)}>{t('taskAnalyses.create.open')}</Button>
          ) : undefined
        }
      />
      <div className="max-w-xs">
        <SelectField
          size="md"
          label={t('taskAnalyses.list.filterStatus')}
          value={params.status}
          onChange={(event) =>
            setParams({
              ...params,
              page: 1,
              status: event.target.value as TaskAnalysisListParams['status'],
            })
          }
        >
          <option value="">{t('taskAnalyses.list.allStatuses')}</option>
          {TASK_ANALYSIS_STATUSES.map((status) => (
            <option key={status} value={status}>
              {t(`taskAnalyses.statuses.${status}`)}
            </option>
          ))}
        </SelectField>
      </div>
      {params.siteId ? (
        <SiteFilterNotice onClear={() => setParams({ ...params, page: 1, siteId: '' })} />
      ) : null}
      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.items.length === 0}
        emptyTitle={t('taskAnalyses.list.emptyTitle')}
        emptyDescription={t('taskAnalyses.list.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('taskAnalyses.list.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(item) => item.id}
          minWidth="48rem"
        />
        <Pagination
          page={params.page}
          pageSize={TASK_ANALYSIS_PAGE_SIZE}
          total={list.data?.total ?? 0}
          onChange={(page) => setParams({ ...params, page })}
        />
      </ListStates>
      {creating ? <CreateDialog onClose={() => setCreating(false)} /> : null}
    </>
  );
}

interface CreateValues {
  siteId: string;
  title: string;
  team: string;
  copyOf: string;
}

/** Starts a draft on a site: blank, or the content of a validated analysis. */
function CreateDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const clientId = useRef(newClientId()).current;
  const [values, setValues] = useState<CreateValues>({
    siteId: '',
    title: '',
    team: '',
    copyOf: '',
  });
  const [showErrors, setShowErrors] = useState(false);
  const options = useQuery({
    queryKey: taskAnalysisKeys.options,
    queryFn: ({ signal }) => getTaskAnalysisOptions(signal),
  });
  const create = useMutation({
    mutationFn: () => {
      const body: CreateTaskAnalysisBody = {
        id: clientId,
        siteId: values.siteId,
        title: values.title.trim(),
        team: values.team.trim(),
        ...(values.copyOf ? { copyOf: values.copyOf } : {}),
      };
      return createTaskAnalysis(body, keys.keyFor(['create', body]));
    },
    onSuccess: (created) => {
      queryClient.setQueryData(taskAnalysisKeys.detail(created.id), created);
      void queryClient.invalidateQueries({ queryKey: [...taskAnalysisKeys.all, 'list'] });
      void navigate(taskAnalysisPath(created.id));
    },
  });
  const busy = create.isPending;
  const missing = (value: string) =>
    showErrors && value.trim() === '' ? t('taskAnalyses.fields.required') : undefined;
  const set = (field: keyof CreateValues, value: string) =>
    setValues((before) => ({ ...before, [field]: value }));

  return (
    <Dialog
      open
      title={t('taskAnalyses.create.title')}
      description={t('taskAnalyses.create.description')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t('taskAnalyses.cancel')}
          </Button>
          <Button
            loading={busy}
            onClick={() => {
              if (values.siteId === '' || values.title.trim() === '') {
                setShowErrors(true);
                return;
              }
              create.mutate();
            }}
          >
            {t('taskAnalyses.create.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {options.isSuccess && options.data.sites.length === 0 ? (
          <Notice tone="info">{t('taskAnalyses.create.noSite')}</Notice>
        ) : null}
        <SelectField
          label={t('taskAnalyses.fields.site')}
          value={values.siteId}
          disabled={busy || !options.isSuccess}
          error={missing(values.siteId)}
          onChange={(event) => set('siteId', event.target.value)}
        >
          <option value="">{t('taskAnalyses.choose')}</option>
          {options.data?.sites.map((site) => (
            <option key={site.id} value={site.id}>
              {t('incidents.siteOption', { company: site.companyName, site: site.name })}
            </option>
          ))}
        </SelectField>
        <TextField
          label={t('taskAnalyses.fields.title')}
          hint={t('taskAnalyses.fields.titleHint')}
          value={values.title}
          maxLength={TASK_ANALYSIS_TITLE_MAX_LENGTH}
          disabled={busy}
          error={missing(values.title)}
          onChange={(event) => set('title', event.target.value)}
        />
        <TextAreaField
          label={t('taskAnalyses.fields.team')}
          hint={t('taskAnalyses.fields.teamHint')}
          value={values.team}
          rows={2}
          maxLength={TASK_ANALYSIS_TEAM_MAX_LENGTH}
          disabled={busy}
          onChange={(event) => set('team', event.target.value)}
        />
        <SelectField
          label={t('taskAnalyses.fields.copyOf')}
          value={values.copyOf}
          disabled={busy || !options.isSuccess}
          onChange={(event) => set('copyOf', event.target.value)}
        >
          <option value="">{t('taskAnalyses.create.blank')}</option>
          {options.data?.copySources.map((source) => (
            <option key={source.id} value={source.id}>
              {`${source.number} — ${source.title} (${source.siteName})`}
            </option>
          ))}
        </SelectField>
        <div role="alert">
          {create.error ? (
            <Notice tone="danger">{describeTaskAnalysisError(create.error, t)}</Notice>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
