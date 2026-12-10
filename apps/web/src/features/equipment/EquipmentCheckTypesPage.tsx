import {
  ARCHIVE_FILTERS,
  type ArchiveFilter,
  classificationLabel,
  createEquipmentCheckTypeSchema,
  EQUIPMENT_CHECK_INTERVAL_MAX_MONTHS,
  EQUIPMENT_CHECK_KINDS,
  type EquipmentCheckKind,
  type EquipmentCheckTypeView,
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
  createEquipmentCheckType,
  equipmentKeys,
  listEquipmentCheckTypes,
  setEquipmentCheckTypeArchived,
  updateEquipmentCheckType,
} from './api';
import { describeEquipmentError } from './errors';

interface FormValues {
  code: string;
  fr: string;
  en: string;
  kind: EquipmentCheckKind;
  /** As typed: validated on submit. */
  intervalMonths: string;
}
const EMPTY: FormValues = { code: '', fr: '', en: '', kind: 'INSPECTION', intervalMonths: '12' };

const valuesOf = (type: EquipmentCheckTypeView): FormValues => ({
  code: type.code,
  fr: type.labels.fr ?? '',
  en: type.labels.en ?? '',
  kind: type.kind,
  intervalMonths: String(type.intervalMonths),
});

/** `/equipment-check-types`: the types of periodic check of the tenant. */
export default function EquipmentCheckTypesPage() {
  const { t } = useTranslation();
  usePageTitle(t('equipment.checkTypes.title'));
  const locale = getCurrentLocale();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const [status, setStatus] = useState<ArchiveFilter>('active');
  /** The type being changed; undefined while adding one. */
  const [editing, setEditing] = useState<EquipmentCheckTypeView | undefined>();
  const [values, setValues] = useState<FormValues>(EMPTY);
  const [baseline, setBaseline] = useState<FormValues>(EMPTY);
  const [clientId, setClientId] = useState(newClientId);
  const [formError, setFormError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();

  const list = useQuery({
    queryKey: equipmentKeys.checkTypes(status),
    queryFn: ({ signal }) => listEquipmentCheckTypes(status, signal),
  });
  const canManage = list.data?.canManage === true;
  const dirty = (Object.keys(EMPTY) as (keyof FormValues)[]).some(
    (field) => values[field] !== baseline[field],
  );
  const { blocker } = useUnsavedChangesWarning(dirty);

  const reset = (type?: EquipmentCheckTypeView) => {
    const next = type ? valuesOf(type) : EMPTY;
    setEditing(type);
    setValues(next);
    setBaseline(next);
    setFormError(undefined);
    if (!type) setClientId(newClientId());
  };
  const refresh = () => queryClient.invalidateQueries({ queryKey: equipmentKeys.allCheckTypes });
  const labels = () => ({ fr: values.fr.trim(), en: values.en.trim() });

  const save = useMutation({
    mutationFn: () => {
      const intervalMonths = Number(values.intervalMonths);
      if (editing) {
        const body = {
          version: editing.version,
          labels: labels(),
          ...(intervalMonths !== editing.intervalMonths ? { intervalMonths } : {}),
        };
        return updateEquipmentCheckType(
          editing.id,
          body,
          keys.keyFor(['update', editing.id, body]),
        );
      }
      const body = {
        id: clientId,
        code: values.code.trim(),
        labels: labels(),
        kind: values.kind,
        intervalMonths,
      };
      return createEquipmentCheckType(body, keys.keyFor(['create', body]));
    },
    onSuccess: async (type) => {
      setNotice(
        t(editing ? 'equipment.checkTypes.saved' : 'equipment.checkTypes.created', {
          code: type.code,
        }),
      );
      reset();
      await refresh();
    },
    onError: (error) => setFormError(describeEquipmentError(error, t)),
  });

  const archive = useMutation({
    mutationFn: ({ type, archived }: { type: EquipmentCheckTypeView; archived: boolean }) =>
      setEquipmentCheckTypeArchived(
        type.id,
        archived,
        keys.keyFor([archived ? 'archive' : 'restore', type.id, type.version]),
      ),
    onSuccess: async (type) => {
      setNotice(
        t(type.archivedAt ? 'equipment.checkTypes.archivedDone' : 'equipment.checkTypes.restored', {
          code: type.code,
        }),
      );
      if (editing?.id === type.id) reset();
      await refresh();
    },
    onError: (error) => setNotice(describeEquipmentError(error, t)),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setNotice(undefined);
    const parsed = createEquipmentCheckTypeSchema.safeParse({
      code: editing ? editing.code : values.code,
      labels: { fr: values.fr, en: values.en },
      kind: values.kind,
      intervalMonths: Number(values.intervalMonths),
    });
    if (!parsed.success || !/^\d+$/.test(values.intervalMonths.trim())) {
      setFormError(t('equipment.checkTypes.invalid'));
      return;
    }
    setFormError(undefined);
    save.mutate();
  };

  const columns: DataTableColumn<EquipmentCheckTypeView>[] = [
    {
      key: 'code',
      header: t('equipment.checkTypes.columns.code'),
      className: 'font-mono',
      cell: (type) => type.code,
    },
    {
      key: 'label',
      header: t('equipment.checkTypes.columns.label'),
      cell: (type) => (
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{classificationLabel(type, locale)}</span>
          {type.archivedAt ? (
            <Badge tone="neutral">{t('equipment.checkTypes.archivedBadge')}</Badge>
          ) : null}
        </span>
      ),
    },
    {
      key: 'kind',
      header: t('equipment.checkTypes.columns.kind'),
      cell: (type) => t(`equipment.checkKinds.${type.kind}`),
    },
    {
      key: 'interval',
      header: t('equipment.checkTypes.columns.interval'),
      cell: (type) => t('equipment.checks.everyMonths', { count: type.intervalMonths }),
    },
    ...(canManage
      ? [
          {
            key: 'actions',
            header: t('equipment.checkTypes.columns.actions'),
            cell: (type: EquipmentCheckTypeView) => (
              <span className="flex flex-wrap gap-2">
                {type.archivedAt ? (
                  <Button
                    variant="secondary"
                    disabled={archive.isPending}
                    onClick={() => archive.mutate({ type, archived: false })}
                  >
                    {t('equipment.checkTypes.restore', { code: type.code })}
                  </Button>
                ) : (
                  <>
                    <Button variant="secondary" onClick={() => reset(type)}>
                      {t('equipment.checkTypes.edit', { code: type.code })}
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={archive.isPending}
                      onClick={() => archive.mutate({ type, archived: true })}
                    >
                      {t('equipment.checkTypes.archive', { code: type.code })}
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
        title={t('equipment.checkTypes.title')}
        description={t('equipment.checkTypes.description')}
      />
      <UnsavedChangesDialog blocker={blocker} />
      {notice ? <Notice tone="info">{notice}</Notice> : null}
      {canManage ? (
        <Card
          title={
            editing
              ? t('equipment.checkTypes.editTitle', { code: editing.code })
              : t('equipment.checkTypes.createTitle')
          }
        >
          <form className="grid gap-4 md:grid-cols-2" noValidate onSubmit={submit}>
            {formError ? (
              <div className="md:col-span-2">
                <Notice tone="danger">{formError}</Notice>
              </div>
            ) : null}
            <TextField
              label={t('equipment.checkTypes.fields.code')}
              hint={t('equipment.checkTypes.fields.codeHint')}
              value={values.code}
              disabled={editing !== undefined}
              required
              onChange={(event) => set('code', event.target.value.toUpperCase())}
            />
            <SelectField
              label={t('equipment.checkTypes.fields.kind')}
              hint={t('equipment.checkTypes.fields.kindHint')}
              value={values.kind}
              disabled={editing !== undefined}
              onChange={(event) => set('kind', event.target.value as EquipmentCheckKind)}
            >
              {EQUIPMENT_CHECK_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {t(`equipment.checkKinds.${kind}`)}
                </option>
              ))}
            </SelectField>
            <TextField
              label={t('equipment.checkTypes.fields.labelFr')}
              value={values.fr}
              required
              onChange={(event) => set('fr', event.target.value)}
            />
            <TextField
              label={t('equipment.checkTypes.fields.labelEn')}
              value={values.en}
              required
              onChange={(event) => set('en', event.target.value)}
            />
            <TextField
              label={t('equipment.checkTypes.fields.interval')}
              hint={t('equipment.checkTypes.fields.intervalHint', {
                max: EQUIPMENT_CHECK_INTERVAL_MAX_MONTHS,
              })}
              inputMode="numeric"
              value={values.intervalMonths}
              required
              onChange={(event) => set('intervalMonths', event.target.value)}
            />
            <div className="flex flex-wrap gap-3 md:col-span-2">
              <Button type="submit" loading={save.isPending} disabled={!dirty}>
                {editing ? t('equipment.checkTypes.save') : t('equipment.checkTypes.create')}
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
          label={t('equipment.checkTypes.filter')}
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
        emptyTitle={t('equipment.checkTypes.emptyTitle')}
        emptyDescription={t('equipment.checkTypes.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('equipment.checkTypes.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(type) => type.id}
          minWidth="56rem"
        />
      </ListStates>
    </>
  );
}
