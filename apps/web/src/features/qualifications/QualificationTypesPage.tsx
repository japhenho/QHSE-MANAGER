import {
  ARCHIVE_FILTERS,
  type ArchiveFilter,
  classificationLabel,
  createQualificationTypeSchema,
  QUALIFICATION_VALIDITY_MAX_MONTHS,
  type QualificationTypeView,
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
import {
  createQualificationType,
  listQualificationTypes,
  qualificationKeys,
  setQualificationTypeArchived,
  updateQualificationType,
} from './api';
import { describeQualificationError } from './errors';

interface FormValues {
  code: string;
  fr: string;
  en: string;
  months: string;
}
const EMPTY: FormValues = { code: '', fr: '', en: '', months: '' };

const valuesOf = (type: QualificationTypeView): FormValues => ({
  code: type.code,
  fr: type.labels.fr ?? '',
  en: type.labels.en ?? '',
  months: type.defaultValidityMonths === null ? '' : String(type.defaultValidityMonths),
});

/** `/qualification-types`: the referential of qualification types of the tenant. */
export default function QualificationTypesPage() {
  const { t } = useTranslation();
  usePageTitle(t('qualifications.types.title'));
  const locale = getCurrentLocale();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const [status, setStatus] = useState<ArchiveFilter>('active');
  /** The type being changed; undefined while adding one. */
  const [editing, setEditing] = useState<QualificationTypeView | undefined>();
  const [values, setValues] = useState<FormValues>(EMPTY);
  const [baseline, setBaseline] = useState<FormValues>(EMPTY);
  const [clientId, setClientId] = useState(newClientId);
  const [formError, setFormError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();

  const list = useQuery({
    queryKey: qualificationKeys.types(status),
    queryFn: ({ signal }) => listQualificationTypes(status, signal),
  });
  const canManage = list.data?.canManage === true;
  const dirty = (Object.keys(EMPTY) as (keyof FormValues)[]).some(
    (field) => values[field] !== baseline[field],
  );
  const { blocker } = useUnsavedChangesWarning(dirty);

  const reset = (type?: QualificationTypeView) => {
    const next = type ? valuesOf(type) : EMPTY;
    setEditing(type);
    setValues(next);
    setBaseline(next);
    setFormError(undefined);
    if (!type) setClientId(newClientId());
  };
  const refresh = () => queryClient.invalidateQueries({ queryKey: qualificationKeys.allTypes });

  const save = useMutation({
    mutationFn: () => {
      const labels = { fr: values.fr.trim(), en: values.en.trim() };
      const defaultValidityMonths = values.months.trim() === '' ? null : Number(values.months);
      if (editing) {
        return updateQualificationType(
          editing.id,
          { version: editing.version, labels, defaultValidityMonths },
          keys.keyFor(['update', editing.id, editing.version, labels, defaultValidityMonths]),
        );
      }
      return createQualificationType(
        { id: clientId, code: values.code.trim(), labels, defaultValidityMonths },
        keys.keyFor(['create', clientId, labels, defaultValidityMonths]),
      );
    },
    onSuccess: async (type) => {
      setNotice(
        t(editing ? 'qualifications.types.saved' : 'qualifications.types.created', {
          code: type.code,
        }),
      );
      reset();
      await refresh();
    },
    onError: (error) => setFormError(describeQualificationError(error, t)),
  });

  const archive = useMutation({
    mutationFn: ({ type, archived }: { type: QualificationTypeView; archived: boolean }) =>
      setQualificationTypeArchived(
        type.id,
        archived,
        keys.keyFor([archived ? 'archive' : 'restore', type.id, type.version]),
      ),
    onSuccess: async (type) => {
      setNotice(
        t(type.archivedAt ? 'qualifications.types.archivedDone' : 'qualifications.types.restored', {
          code: type.code,
        }),
      );
      if (editing?.id === type.id) reset();
      await refresh();
    },
    onError: (error) => setNotice(describeQualificationError(error, t)),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setNotice(undefined);
    const parsed = createQualificationTypeSchema.safeParse({
      code: editing ? editing.code : values.code,
      labels: { fr: values.fr, en: values.en },
      defaultValidityMonths: values.months.trim() === '' ? null : Number(values.months),
    });
    if (!parsed.success) {
      setFormError(t('qualifications.types.invalid'));
      return;
    }
    setFormError(undefined);
    save.mutate();
  };

  const columns: DataTableColumn<QualificationTypeView>[] = [
    {
      key: 'code',
      header: t('qualifications.types.columns.code'),
      className: 'font-mono',
      cell: (item) => item.code,
    },
    {
      key: 'label',
      header: t('qualifications.types.columns.label'),
      cell: (item) => (
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{classificationLabel(item, locale)}</span>
          {item.archivedAt ? (
            <Badge tone="neutral">{t('qualifications.types.archivedBadge')}</Badge>
          ) : null}
        </span>
      ),
    },
    {
      key: 'validity',
      header: t('qualifications.types.columns.validity'),
      cell: (item) =>
        item.defaultValidityMonths === null
          ? t('qualifications.types.noValidity')
          : t('qualifications.types.months', { count: item.defaultValidityMonths }),
    },
    ...(canManage
      ? [
          {
            key: 'actions',
            header: t('qualifications.types.columns.actions'),
            cell: (item: QualificationTypeView) => (
              <span className="flex flex-wrap gap-2">
                {item.archivedAt ? (
                  <Button
                    variant="secondary"
                    disabled={archive.isPending}
                    onClick={() => archive.mutate({ type: item, archived: false })}
                  >
                    {t('qualifications.types.restore', { code: item.code })}
                  </Button>
                ) : (
                  <>
                    <Button variant="secondary" onClick={() => reset(item)}>
                      {t('qualifications.types.edit', { code: item.code })}
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={archive.isPending}
                      onClick={() => archive.mutate({ type: item, archived: true })}
                    >
                      {t('qualifications.types.archive', { code: item.code })}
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
        title={t('qualifications.types.title')}
        description={t('qualifications.types.description')}
      />
      <UnsavedChangesDialog blocker={blocker} />
      {notice ? <Notice tone="info">{notice}</Notice> : null}
      {canManage ? (
        <Card
          title={
            editing
              ? t('qualifications.types.editTitle', { code: editing.code })
              : t('qualifications.types.createTitle')
          }
        >
          <form className="grid gap-4 md:grid-cols-2" noValidate onSubmit={submit}>
            {formError ? (
              <div className="md:col-span-2">
                <Notice tone="danger">{formError}</Notice>
              </div>
            ) : null}
            <TextField
              label={t('qualifications.types.fields.code')}
              hint={t('qualifications.types.fields.codeHint')}
              value={values.code}
              disabled={editing !== undefined}
              required
              onChange={(event) => set('code', event.target.value.toUpperCase())}
            />
            <TextField
              label={t('qualifications.types.fields.months')}
              hint={t('qualifications.types.fields.monthsHint')}
              type="number"
              min={1}
              max={QUALIFICATION_VALIDITY_MAX_MONTHS}
              value={values.months}
              onChange={(event) => set('months', event.target.value)}
            />
            <TextField
              label={t('qualifications.types.fields.labelFr')}
              value={values.fr}
              required
              onChange={(event) => set('fr', event.target.value)}
            />
            <TextField
              label={t('qualifications.types.fields.labelEn')}
              value={values.en}
              required
              onChange={(event) => set('en', event.target.value)}
            />
            <div className="flex flex-wrap gap-3 md:col-span-2">
              <Button type="submit" loading={save.isPending} disabled={!dirty}>
                {editing ? t('qualifications.types.save') : t('qualifications.types.create')}
              </Button>
              {editing || dirty ? (
                <Button variant="ghost" onClick={() => reset()}>
                  {t('qualifications.cancel')}
                </Button>
              ) : null}
            </div>
          </form>
        </Card>
      ) : null}
      <div className="max-w-xs">
        <SelectField
          size="md"
          label={t('qualifications.types.filter')}
          value={status}
          onChange={(event) => setStatus(event.target.value as ArchiveFilter)}
        >
          {ARCHIVE_FILTERS.map((filter) => (
            <option key={filter} value={filter}>
              {t(`qualifications.types.statuses.${filter}`)}
            </option>
          ))}
        </SelectField>
      </div>
      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.items.length === 0}
        emptyTitle={t('qualifications.types.emptyTitle')}
        emptyDescription={t('qualifications.types.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('qualifications.types.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(item) => item.id}
          minWidth="40rem"
        />
      </ListStates>
    </>
  );
}
