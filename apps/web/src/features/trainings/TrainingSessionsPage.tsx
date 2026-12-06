import {
  classificationLabel,
  formatCalendarDate,
  PERMISSIONS,
  TRAINER_MAX_LENGTH,
  TRAINING_SESSION_STATUSES,
  type TrainingSessionSummary,
} from '@qhse/shared';
import type { TFunction } from 'i18next';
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
  TextField,
} from '../../components/ui';
import { trainingSessionPath } from '../../app/navigation';
import { SiteFilterNotice } from '../../components/SiteFilterNotice';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { usePermissions } from '../../lib/auth';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { enumParam, uuidParam } from '../../lib/list-url';
import { ListStates } from '../access/ListStates';
import {
  getTrainingSessionOptions,
  listTrainingSessions,
  type PlanTrainingSessionBody,
  planTrainingSession,
  TRAINING_PAGE_SIZE,
  trainingKeys,
  type TrainingSessionListParams,
} from './api';
import { describeTrainingError } from './errors';
import { TrainingStatusBadge } from './TrainingBadges';

/** `/training-sessions`: the sessions of the caller's sites, latest first. */
export default function TrainingSessionsPage() {
  const { t } = useTranslation();
  usePageTitle(t('trainings.sessions.title'));
  const can = usePermissions();
  const locale = getCurrentLocale();
  const [planning, setPlanning] = useState(false);
  const [address] = useSearchParams();
  const [params, setParams] = useState<TrainingSessionListParams>(() => ({
    page: 1,
    status: enumParam(address, 'status', TRAINING_SESSION_STATUSES),
    siteId: uuidParam(address, 'siteId'),
  }));
  const list = useQuery({
    queryKey: trainingKeys.list(params),
    queryFn: ({ signal }) => listTrainingSessions(params, signal),
    placeholderData: keepPreviousData,
  });

  const columns: DataTableColumn<TrainingSessionSummary>[] = [
    {
      key: 'number',
      header: t('trainings.sessions.columns.number'),
      className: 'font-mono whitespace-nowrap',
      cell: (item) => (
        <Link
          to={trainingSessionPath(item.id)}
          className="inline-flex min-h-touch items-center font-semibold text-primary underline underline-offset-4"
        >
          {item.number}
        </Link>
      ),
    },
    {
      key: 'course',
      header: t('trainings.sessions.columns.course'),
      cell: (item) => `${item.course.code} — ${classificationLabel(item.course, locale)}`,
    },
    { key: 'site', header: t('trainings.sessions.columns.site'), cell: (item) => item.site.name },
    {
      key: 'dates',
      header: t('trainings.sessions.columns.dates'),
      className: 'whitespace-nowrap',
      cell: (item) => periodLabel(item.startsOn, item.endsOn, locale, t),
    },
    {
      key: 'participants',
      header: t('trainings.sessions.columns.participants'),
      cell: (item) => String(item.participantCount),
    },
    {
      key: 'status',
      header: t('trainings.sessions.columns.status'),
      cell: (item) => <TrainingStatusBadge status={item.status} />,
    },
  ];

  return (
    <>
      <PageHeader
        title={t('trainings.sessions.title')}
        description={t('trainings.sessions.description')}
        actions={
          can(PERMISSIONS.TRAINING_MANAGE, { anywhere: true }) ? (
            <Button onClick={() => setPlanning(true)}>{t('trainings.plan.open')}</Button>
          ) : undefined
        }
      />
      <div className="max-w-xs">
        <SelectField
          size="md"
          label={t('trainings.sessions.filterStatus')}
          value={params.status}
          onChange={(event) =>
            setParams({
              ...params,
              page: 1,
              status: event.target.value as TrainingSessionListParams['status'],
            })
          }
        >
          <option value="">{t('trainings.sessions.allStatuses')}</option>
          {TRAINING_SESSION_STATUSES.map((status) => (
            <option key={status} value={status}>
              {t(`trainings.statuses.${status}`)}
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
        emptyTitle={t('trainings.sessions.emptyTitle')}
        emptyDescription={t('trainings.sessions.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('trainings.sessions.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(item) => item.id}
          minWidth="52rem"
        />
        <Pagination
          page={params.page}
          pageSize={TRAINING_PAGE_SIZE}
          total={list.data?.total ?? 0}
          onChange={(page) => setParams({ ...params, page })}
        />
      </ListStates>
      {planning ? <PlanDialog onClose={() => setPlanning(false)} /> : null}
    </>
  );
}

/** « 3 déc. 2026 » or « 3 déc. 2026 – 5 déc. 2026 ». */
export function periodLabel(
  startsOn: string,
  endsOn: string,
  locale: string,
  t: TFunction,
): string {
  const start = formatCalendarDate(startsOn, locale);
  return startsOn === endsOn
    ? start
    : t('trainings.period', { start, end: formatCalendarDate(endsOn, locale) });
}

interface PlanValues {
  courseId: string;
  siteId: string;
  startsOn: string;
  endsOn: string;
  trainer: string;
}

/** Plans a session: a course of the catalogue, a site, its days, a trainer. */
function PlanDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const locale = getCurrentLocale();
  const keys = useRef(new IdempotencyKeys()).current;
  const clientId = useRef(newClientId()).current;
  const [values, setValues] = useState<PlanValues>({
    courseId: '',
    siteId: '',
    startsOn: '',
    endsOn: '',
    trainer: '',
  });
  const [showErrors, setShowErrors] = useState(false);
  const options = useQuery({
    queryKey: trainingKeys.options,
    queryFn: ({ signal }) => getTrainingSessionOptions(signal),
  });
  const zone = options.data?.sites.find((site) => site.id === values.siteId)?.timeZone;
  const plan = useMutation({
    mutationFn: () => {
      const body: PlanTrainingSessionBody = {
        id: clientId,
        ...values,
        trainer: values.trainer.trim(),
      };
      return planTrainingSession(body, keys.keyFor(['plan', body]));
    },
    onSuccess: (created) => {
      queryClient.setQueryData(trainingKeys.detail(created.id), created);
      void queryClient.invalidateQueries({ queryKey: [...trainingKeys.all, 'list'] });
      void navigate(trainingSessionPath(created.id));
    },
  });
  const busy = plan.isPending;
  const missing = (value: string) =>
    showErrors && value.trim() === '' ? t('trainings.fields.required') : undefined;
  const backwards =
    values.startsOn !== '' && values.endsOn !== '' && values.endsOn < values.startsOn;
  const set = (field: keyof PlanValues, value: string) =>
    setValues((before) => ({ ...before, [field]: value }));

  return (
    <Dialog
      open
      title={t('trainings.plan.title')}
      description={t('trainings.plan.description')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t('trainings.cancel')}
          </Button>
          <Button
            loading={busy}
            onClick={() => {
              if (Object.values(values).some((value) => value.trim() === '') || backwards) {
                setShowErrors(true);
                return;
              }
              plan.mutate();
            }}
          >
            {t('trainings.plan.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {options.isSuccess && options.data.sites.length === 0 ? (
          <Notice tone="info">{t('trainings.plan.noSite')}</Notice>
        ) : null}
        {options.isSuccess && options.data.courses.length === 0 ? (
          <Notice tone="info">{t('trainings.plan.noCourse')}</Notice>
        ) : null}
        <SelectField
          label={t('trainings.fields.course')}
          value={values.courseId}
          disabled={busy || !options.isSuccess}
          error={missing(values.courseId)}
          onChange={(event) => set('courseId', event.target.value)}
        >
          <option value="">{t('trainings.choose')}</option>
          {options.data?.courses.map((course) => (
            <option key={course.id} value={course.id}>
              {`${course.code} — ${classificationLabel(course, locale)}`}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={t('trainings.fields.site')}
          value={values.siteId}
          disabled={busy || !options.isSuccess}
          error={missing(values.siteId)}
          onChange={(event) => set('siteId', event.target.value)}
        >
          <option value="">{t('trainings.choose')}</option>
          {options.data?.sites.map((site) => (
            <option key={site.id} value={site.id}>
              {t('incidents.siteOption', { company: site.companyName, site: site.name })}
            </option>
          ))}
        </SelectField>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            type="date"
            label={t('trainings.fields.startsOn')}
            hint={zone ? t('trainings.fields.dayHint', { zone }) : undefined}
            value={values.startsOn}
            disabled={busy}
            error={missing(values.startsOn)}
            onChange={(event) => set('startsOn', event.target.value)}
          />
          <TextField
            type="date"
            label={t('trainings.fields.endsOn')}
            value={values.endsOn}
            min={values.startsOn || undefined}
            disabled={busy}
            error={
              missing(values.endsOn) ??
              (showErrors && backwards ? t('trainings.errors.invalid_period') : undefined)
            }
            onChange={(event) => set('endsOn', event.target.value)}
          />
        </div>
        <TextField
          label={t('trainings.fields.trainer')}
          hint={t('trainings.fields.trainerHint')}
          value={values.trainer}
          maxLength={TRAINER_MAX_LENGTH}
          disabled={busy}
          error={missing(values.trainer)}
          onChange={(event) => set('trainer', event.target.value)}
        />
        <div role="alert">
          {plan.error ? (
            <Notice tone="danger">{describeTrainingError(plan.error, t)}</Notice>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
