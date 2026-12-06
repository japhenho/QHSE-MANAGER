import {
  ARCHIVE_FILTERS,
  type ArchiveFilter,
  classificationLabel,
  createTrainingCourseSchema,
  QUALIFICATION_VALIDITY_MAX_MONTHS,
  type TrainingCourseView,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  Button,
  Card,
  DataTable,
  type DataTableColumn,
  Notice,
  PageHeader,
  SelectField,
  TextField,
} from '../../components/ui';
import { UnsavedChangesDialog } from '../../components/UnsavedChangesDialog';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { useUnsavedChangesWarning } from '../../lib/hooks/useUnsavedChangesWarning';
import { ListStates } from '../access/ListStates';
import { listQualificationTypes, qualificationKeys } from '../qualifications/api';
import {
  createTrainingCourse,
  listTrainingCourses,
  setTrainingCourseArchived,
  trainingKeys,
  updateTrainingCourse,
} from './api';
import { describeTrainingError } from './errors';

interface FormValues {
  code: string;
  fr: string;
  en: string;
  typeId: string;
  months: string;
}
const EMPTY: FormValues = { code: '', fr: '', en: '', typeId: '', months: '' };

const valuesOf = (course: TrainingCourseView): FormValues => ({
  code: course.code,
  fr: course.labels.fr ?? '',
  en: course.labels.en ?? '',
  typeId: course.qualificationType?.id ?? '',
  months: course.validityMonths === null ? '' : String(course.validityMonths),
});

/** `/training-courses`: the catalogue of training courses of the tenant. */
export default function TrainingCoursesPage() {
  const { t } = useTranslation();
  usePageTitle(t('trainings.courses.title'));
  const locale = getCurrentLocale();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const [status, setStatus] = useState<ArchiveFilter>('active');
  /** The course being changed; undefined while adding one. */
  const [editing, setEditing] = useState<TrainingCourseView | undefined>();
  const [values, setValues] = useState<FormValues>(EMPTY);
  const [baseline, setBaseline] = useState<FormValues>(EMPTY);
  const [clientId, setClientId] = useState(newClientId);
  const [formError, setFormError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();

  const list = useQuery({
    queryKey: trainingKeys.courses(status),
    queryFn: ({ signal }) => listTrainingCourses(status, signal),
  });
  const canManage = list.data?.canManage === true;
  const types = useQuery({
    queryKey: qualificationKeys.types('active'),
    queryFn: ({ signal }) => listQualificationTypes('active', signal),
    enabled: canManage,
  });
  const dirty = (Object.keys(EMPTY) as (keyof FormValues)[]).some(
    (field) => values[field] !== baseline[field],
  );
  const { blocker } = useUnsavedChangesWarning(dirty);

  const reset = (course?: TrainingCourseView) => {
    const next = course ? valuesOf(course) : EMPTY;
    setEditing(course);
    setValues(next);
    setBaseline(next);
    setFormError(undefined);
    if (!course) setClientId(newClientId());
  };
  const refresh = () => queryClient.invalidateQueries({ queryKey: trainingKeys.allCourses });

  const fields = () => {
    const qualificationTypeId = values.typeId === '' ? null : values.typeId;
    return {
      labels: { fr: values.fr.trim(), en: values.en.trim() },
      qualificationTypeId,
      validityMonths:
        qualificationTypeId === null || values.months.trim() === '' ? null : Number(values.months),
    };
  };

  const save = useMutation({
    mutationFn: () => {
      const body = fields();
      if (editing) {
        return updateTrainingCourse(
          editing.id,
          { version: editing.version, ...body },
          keys.keyFor(['update', editing.id, editing.version, body]),
        );
      }
      return createTrainingCourse(
        { id: clientId, code: values.code.trim(), ...body },
        keys.keyFor(['create', clientId, body]),
      );
    },
    onSuccess: async (course) => {
      setNotice(
        t(editing ? 'trainings.courses.saved' : 'trainings.courses.created', { code: course.code }),
      );
      reset();
      await refresh();
    },
    onError: (error) => setFormError(describeTrainingError(error, t)),
  });

  const archive = useMutation({
    mutationFn: ({ course, archived }: { course: TrainingCourseView; archived: boolean }) =>
      setTrainingCourseArchived(
        course.id,
        archived,
        keys.keyFor([archived ? 'archive' : 'restore', course.id, course.version]),
      ),
    onSuccess: async (course) => {
      setNotice(
        t(course.archivedAt ? 'trainings.courses.archivedDone' : 'trainings.courses.restored', {
          code: course.code,
        }),
      );
      if (editing?.id === course.id) reset();
      await refresh();
    },
    onError: (error) => setNotice(describeTrainingError(error, t)),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setNotice(undefined);
    const parsed = createTrainingCourseSchema.safeParse({
      code: editing ? editing.code : values.code,
      ...fields(),
      labels: { fr: values.fr, en: values.en },
    });
    if (!parsed.success) {
      setFormError(t('trainings.courses.invalid'));
      return;
    }
    setFormError(undefined);
    save.mutate();
  };

  const columns: DataTableColumn<TrainingCourseView>[] = [
    {
      key: 'code',
      header: t('trainings.courses.columns.code'),
      className: 'font-mono',
      cell: (item) => item.code,
    },
    {
      key: 'label',
      header: t('trainings.courses.columns.label'),
      cell: (item) => (
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{classificationLabel(item, locale)}</span>
          {item.archivedAt ? (
            <Badge tone="neutral">{t('trainings.courses.archivedBadge')}</Badge>
          ) : null}
        </span>
      ),
    },
    {
      key: 'delivers',
      header: t('trainings.courses.columns.delivers'),
      cell: (item) =>
        item.qualificationType
          ? t('trainings.courses.deliversValue', {
              type: classificationLabel(item.qualificationType, locale),
              validity:
                item.validityMonths === null
                  ? t('trainings.courses.typeValidity')
                  : t('trainings.courses.months', { count: item.validityMonths }),
            })
          : t('trainings.courses.deliversNothing'),
    },
    ...(canManage
      ? [
          {
            key: 'actions',
            header: t('trainings.courses.columns.actions'),
            cell: (item: TrainingCourseView) => (
              <span className="flex flex-wrap gap-2">
                {item.archivedAt ? (
                  <Button
                    variant="secondary"
                    disabled={archive.isPending}
                    onClick={() => archive.mutate({ course: item, archived: false })}
                  >
                    {t('trainings.courses.restore', { code: item.code })}
                  </Button>
                ) : (
                  <>
                    <Button variant="secondary" onClick={() => reset(item)}>
                      {t('trainings.courses.edit', { code: item.code })}
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={archive.isPending}
                      onClick={() => archive.mutate({ course: item, archived: true })}
                    >
                      {t('trainings.courses.archive', { code: item.code })}
                    </Button>
                  </>
                )}
              </span>
            ),
          },
        ]
      : []),
  ];

  const set = (field: keyof FormValues, value: string) =>
    setValues((before) => ({ ...before, [field]: value }));

  return (
    <>
      <PageHeader
        title={t('trainings.courses.title')}
        description={t('trainings.courses.description')}
      />
      <UnsavedChangesDialog blocker={blocker} />
      {notice ? <Notice tone="info">{notice}</Notice> : null}
      {canManage ? (
        <Card
          title={
            editing
              ? t('trainings.courses.editTitle', { code: editing.code })
              : t('trainings.courses.createTitle')
          }
        >
          <form className="grid gap-4 md:grid-cols-2" noValidate onSubmit={submit}>
            {formError ? (
              <div className="md:col-span-2">
                <Notice tone="danger">{formError}</Notice>
              </div>
            ) : null}
            <TextField
              label={t('trainings.courses.fields.code')}
              hint={t('trainings.courses.fields.codeHint')}
              value={values.code}
              disabled={editing !== undefined}
              required
              onChange={(event) => set('code', event.target.value.toUpperCase())}
            />
            <SelectField
              label={t('trainings.courses.fields.type')}
              hint={t('trainings.courses.fields.typeHint')}
              value={values.typeId}
              onChange={(event) =>
                setValues((before) => ({
                  ...before,
                  typeId: event.target.value,
                  months: event.target.value === '' ? '' : before.months,
                }))
              }
            >
              <option value="">{t('trainings.courses.noType')}</option>
              {editing?.qualificationType &&
              !(types.data?.items ?? []).some(
                (type) => type.id === editing.qualificationType?.id,
              ) ? (
                <option value={editing.qualificationType.id}>
                  {classificationLabel(editing.qualificationType, locale)}
                </option>
              ) : null}
              {(types.data?.items ?? []).map((type) => (
                <option key={type.id} value={type.id}>
                  {classificationLabel(type, locale)}
                </option>
              ))}
            </SelectField>
            <TextField
              label={t('trainings.courses.fields.labelFr')}
              value={values.fr}
              required
              onChange={(event) => set('fr', event.target.value)}
            />
            <TextField
              label={t('trainings.courses.fields.labelEn')}
              value={values.en}
              required
              onChange={(event) => set('en', event.target.value)}
            />
            <TextField
              label={t('trainings.courses.fields.months')}
              hint={t('trainings.courses.fields.monthsHint')}
              type="number"
              min={1}
              max={QUALIFICATION_VALIDITY_MAX_MONTHS}
              value={values.months}
              disabled={values.typeId === ''}
              onChange={(event) => set('months', event.target.value)}
            />
            <div className="flex flex-wrap gap-3 md:col-span-2">
              <Button type="submit" loading={save.isPending} disabled={!dirty}>
                {editing ? t('trainings.courses.save') : t('trainings.courses.create')}
              </Button>
              {editing || dirty ? (
                <Button variant="ghost" onClick={() => reset()}>
                  {t('trainings.cancel')}
                </Button>
              ) : null}
            </div>
          </form>
        </Card>
      ) : null}
      <div className="max-w-xs">
        <SelectField
          size="md"
          label={t('trainings.courses.filter')}
          value={status}
          onChange={(event) => setStatus(event.target.value as ArchiveFilter)}
        >
          {ARCHIVE_FILTERS.map((filter) => (
            <option key={filter} value={filter}>
              {t(`trainings.courses.statuses.${filter}`)}
            </option>
          ))}
        </SelectField>
      </div>
      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.items.length === 0}
        emptyTitle={t('trainings.courses.emptyTitle')}
        emptyDescription={t('trainings.courses.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('trainings.courses.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(item) => item.id}
          minWidth="48rem"
        />
      </ListStates>
    </>
  );
}
