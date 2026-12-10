import {
  ARCHIVE_FILTERS,
  type ArchiveFilter,
  classificationLabel,
  createEquipmentCategorySchema,
  type EquipmentCategoryView,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  Button,
  Card,
  Checkbox,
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
  createEquipmentCategory,
  equipmentKeys,
  listEquipmentCategories,
  setEquipmentCategoryArchived,
  updateEquipmentCategory,
} from './api';
import { describeEquipmentError } from './errors';

interface FormValues {
  code: string;
  fr: string;
  en: string;
  measuringInstrument: boolean;
}
const EMPTY: FormValues = { code: '', fr: '', en: '', measuringInstrument: false };

const valuesOf = (category: EquipmentCategoryView): FormValues => ({
  code: category.code,
  fr: category.labels.fr ?? '',
  en: category.labels.en ?? '',
  measuringInstrument: category.measuringInstrument,
});

/** `/equipment-categories`: the categories of equipment of the tenant. */
export default function EquipmentCategoriesPage() {
  const { t } = useTranslation();
  usePageTitle(t('equipment.categories.title'));
  const locale = getCurrentLocale();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const [status, setStatus] = useState<ArchiveFilter>('active');
  /** The category being changed; undefined while adding one. */
  const [editing, setEditing] = useState<EquipmentCategoryView | undefined>();
  const [values, setValues] = useState<FormValues>(EMPTY);
  const [baseline, setBaseline] = useState<FormValues>(EMPTY);
  const [clientId, setClientId] = useState(newClientId);
  const [formError, setFormError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();

  const list = useQuery({
    queryKey: equipmentKeys.categories(status),
    queryFn: ({ signal }) => listEquipmentCategories(status, signal),
  });
  const canManage = list.data?.canManage === true;
  const dirty = (Object.keys(EMPTY) as (keyof FormValues)[]).some(
    (field) => values[field] !== baseline[field],
  );
  const { blocker } = useUnsavedChangesWarning(dirty);

  const reset = (category?: EquipmentCategoryView) => {
    const next = category ? valuesOf(category) : EMPTY;
    setEditing(category);
    setValues(next);
    setBaseline(next);
    setFormError(undefined);
    if (!category) setClientId(newClientId());
  };
  const refresh = () => queryClient.invalidateQueries({ queryKey: equipmentKeys.allCategories });
  const labels = () => ({ fr: values.fr.trim(), en: values.en.trim() });

  const save = useMutation({
    mutationFn: () => {
      if (editing) {
        const body = { version: editing.version, labels: labels() };
        return updateEquipmentCategory(editing.id, body, keys.keyFor(['update', editing.id, body]));
      }
      const body = {
        id: clientId,
        code: values.code.trim(),
        labels: labels(),
        measuringInstrument: values.measuringInstrument,
      };
      return createEquipmentCategory(body, keys.keyFor(['create', body]));
    },
    onSuccess: async (category) => {
      setNotice(
        t(editing ? 'equipment.categories.saved' : 'equipment.categories.created', {
          code: category.code,
        }),
      );
      reset();
      await refresh();
    },
    onError: (error) => setFormError(describeEquipmentError(error, t)),
  });

  const archive = useMutation({
    mutationFn: ({ category, archived }: { category: EquipmentCategoryView; archived: boolean }) =>
      setEquipmentCategoryArchived(
        category.id,
        archived,
        keys.keyFor([archived ? 'archive' : 'restore', category.id, category.version]),
      ),
    onSuccess: async (category) => {
      setNotice(
        t(
          category.archivedAt
            ? 'equipment.categories.archivedDone'
            : 'equipment.categories.restored',
          { code: category.code },
        ),
      );
      if (editing?.id === category.id) reset();
      await refresh();
    },
    onError: (error) => setNotice(describeEquipmentError(error, t)),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setNotice(undefined);
    const parsed = createEquipmentCategorySchema.safeParse({
      code: editing ? editing.code : values.code,
      labels: { fr: values.fr, en: values.en },
      measuringInstrument: values.measuringInstrument,
    });
    if (!parsed.success) {
      setFormError(t('equipment.categories.invalid'));
      return;
    }
    setFormError(undefined);
    save.mutate();
  };

  const columns: DataTableColumn<EquipmentCategoryView>[] = [
    {
      key: 'code',
      header: t('equipment.categories.columns.code'),
      className: 'font-mono',
      cell: (category) => category.code,
    },
    {
      key: 'label',
      header: t('equipment.categories.columns.label'),
      cell: (category) => (
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{classificationLabel(category, locale)}</span>
          {category.archivedAt ? (
            <Badge tone="neutral">{t('equipment.categories.archivedBadge')}</Badge>
          ) : null}
        </span>
      ),
    },
    {
      key: 'kind',
      header: t('equipment.categories.columns.kind'),
      cell: (category) =>
        category.measuringInstrument
          ? t('equipment.categories.measuring')
          : t('equipment.categories.notMeasuring'),
    },
    ...(canManage
      ? [
          {
            key: 'actions',
            header: t('equipment.categories.columns.actions'),
            cell: (category: EquipmentCategoryView) => (
              <span className="flex flex-wrap gap-2">
                {category.archivedAt ? (
                  <Button
                    variant="secondary"
                    disabled={archive.isPending}
                    onClick={() => archive.mutate({ category, archived: false })}
                  >
                    {t('equipment.categories.restore', { code: category.code })}
                  </Button>
                ) : (
                  <>
                    <Button variant="secondary" onClick={() => reset(category)}>
                      {t('equipment.categories.edit', { code: category.code })}
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={archive.isPending}
                      onClick={() => archive.mutate({ category, archived: true })}
                    >
                      {t('equipment.categories.archive', { code: category.code })}
                    </Button>
                  </>
                )}
              </span>
            ),
          },
        ]
      : []),
  ];

  const set = <K extends keyof FormValues>(field: K, value: FormValues[K]) =>
    setValues((before) => ({ ...before, [field]: value }));

  return (
    <>
      <PageHeader
        title={t('equipment.categories.title')}
        description={t('equipment.categories.description')}
      />
      <UnsavedChangesDialog blocker={blocker} />
      {notice ? <Notice tone="info">{notice}</Notice> : null}
      {canManage ? (
        <Card
          title={
            editing
              ? t('equipment.categories.editTitle', { code: editing.code })
              : t('equipment.categories.createTitle')
          }
        >
          <form className="grid gap-4 md:grid-cols-2" noValidate onSubmit={submit}>
            {formError ? (
              <div className="md:col-span-2">
                <Notice tone="danger">{formError}</Notice>
              </div>
            ) : null}
            <TextField
              label={t('equipment.categories.fields.code')}
              hint={t('equipment.categories.fields.codeHint')}
              value={values.code}
              disabled={editing !== undefined}
              required
              onChange={(event) => set('code', event.target.value.toUpperCase())}
            />
            <div className="flex items-end">
              <Checkbox
                label={t('equipment.categories.fields.measuring')}
                description={t('equipment.categories.fields.measuringHint')}
                checked={values.measuringInstrument}
                disabled={editing !== undefined}
                onChange={(event) => set('measuringInstrument', event.target.checked)}
              />
            </div>
            <TextField
              label={t('equipment.categories.fields.labelFr')}
              value={values.fr}
              required
              onChange={(event) => set('fr', event.target.value)}
            />
            <TextField
              label={t('equipment.categories.fields.labelEn')}
              value={values.en}
              required
              onChange={(event) => set('en', event.target.value)}
            />
            <div className="flex flex-wrap gap-3 md:col-span-2">
              <Button type="submit" loading={save.isPending} disabled={!dirty}>
                {editing ? t('equipment.categories.save') : t('equipment.categories.create')}
              </Button>
              {editing || dirty ? (
                <Button variant="ghost" onClick={() => reset()}>
                  {t('equipment.cancel')}
                </Button>
              ) : null}
            </div>
          </form>
        </Card>
      ) : null}
      <div className="max-w-xs">
        <SelectField
          size="md"
          label={t('equipment.categories.filter')}
          value={status}
          onChange={(event) => setStatus(event.target.value as ArchiveFilter)}
        >
          {ARCHIVE_FILTERS.map((filter) => (
            <option key={filter} value={filter}>
              {t(`equipment.categories.statuses.${filter}`)}
            </option>
          ))}
        </SelectField>
      </div>
      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.items.length === 0}
        emptyTitle={t('equipment.categories.emptyTitle')}
        emptyDescription={t('equipment.categories.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('equipment.categories.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(category) => category.id}
          minWidth="48rem"
        />
      </ListStates>
    </>
  );
}
