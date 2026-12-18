import {
  ARCHIVE_FILTERS,
  type ArchiveFilter,
  classificationLabel,
  createConsumptionItemSchema,
  CONSUMPTION_UNIT_MAX_LENGTH,
  type ConsumptionItemView,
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
  createConsumptionItem,
  consumptionKeys,
  listConsumptionItems,
  setConsumptionItemArchived,
  updateConsumptionItem,
} from './api';
import { describeConsumptionError } from './errors';

interface FormValues {
  code: string;
  fr: string;
  en: string;
  unit: string;
}

const EMPTY: FormValues = { code: '', fr: '', en: '', unit: '' };

const valuesOf = (item: ConsumptionItemView): FormValues => ({
  code: item.code,
  fr: item.labels.fr ?? '',
  en: item.labels.en ?? '',
  unit: item.unit,
});

/**
 * `/consumption-items`: what the tenant follows each month on its sites (water, energy,
 * fuels), with the unit (lot P4-09). No item, unit nor factor is supplied (D-18): each
 * company enters its own.
 */
export default function ConsumptionItemsPage() {
  const { t } = useTranslation();
  usePageTitle(t('consumptions.items.title'));
  const locale = getCurrentLocale();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const [status, setStatus] = useState<ArchiveFilter>('active');
  /** The item being changed; undefined while adding one. */
  const [editing, setEditing] = useState<ConsumptionItemView | undefined>();
  const [values, setValues] = useState<FormValues>(EMPTY);
  const [baseline, setBaseline] = useState<FormValues>(EMPTY);
  const [clientId, setClientId] = useState(newClientId);
  const [formError, setFormError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();

  const list = useQuery({
    queryKey: consumptionKeys.items(status),
    queryFn: ({ signal }) => listConsumptionItems(status, signal),
  });
  const canManage = list.data?.canManage === true;
  const dirty = JSON.stringify(values) !== JSON.stringify(baseline);
  const { blocker } = useUnsavedChangesWarning(dirty);

  const reset = (item?: ConsumptionItemView) => {
    const next = item ? valuesOf(item) : EMPTY;
    setEditing(item);
    setValues(next);
    setBaseline(next);
    setFormError(undefined);
    if (!item) setClientId(newClientId());
  };
  const refresh = () => queryClient.invalidateQueries({ queryKey: consumptionKeys.allItems });
  const labels = () => ({ fr: values.fr.trim(), en: values.en.trim() });

  const save = useMutation({
    mutationFn: () => {
      if (editing) {
        const body = { version: editing.version, labels: labels() };
        return updateConsumptionItem(editing.id, body, keys.keyFor(['update', editing.id, body]));
      }
      const body = {
        id: clientId,
        code: values.code.trim(),
        labels: labels(),
        unit: values.unit.trim(),
      };
      return createConsumptionItem(body, keys.keyFor(['create', body]));
    },
    onSuccess: async (item) => {
      setNotice(
        t(editing ? 'consumptions.items.saved' : 'consumptions.items.created', {
          code: item.code,
        }),
      );
      reset();
      await refresh();
    },
    onError: (error) => setFormError(describeConsumptionError(error, t)),
  });

  const archive = useMutation({
    mutationFn: ({ item, archived }: { item: ConsumptionItemView; archived: boolean }) =>
      setConsumptionItemArchived(
        item.id,
        archived,
        keys.keyFor([archived ? 'archive' : 'restore', item.id, item.version]),
      ),
    onSuccess: async (item) => {
      setNotice(
        t(item.archivedAt ? 'consumptions.items.archivedDone' : 'consumptions.items.restored', {
          code: item.code,
        }),
      );
      if (editing?.id === item.id) reset();
      await refresh();
    },
    onError: (error) => setNotice(describeConsumptionError(error, t)),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setNotice(undefined);
    const parsed = createConsumptionItemSchema.safeParse({
      code: editing ? editing.code : values.code,
      labels: { fr: values.fr, en: values.en },
      unit: values.unit,
    });
    if (!parsed.success) {
      setFormError(t('consumptions.items.invalid'));
      return;
    }
    setFormError(undefined);
    save.mutate();
  };

  const columns: DataTableColumn<ConsumptionItemView>[] = [
    {
      key: 'code',
      header: t('consumptions.items.columns.code'),
      className: 'font-mono',
      cell: (item) => item.code,
    },
    {
      key: 'label',
      header: t('consumptions.items.columns.label'),
      cell: (item) => (
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{classificationLabel(item, locale)}</span>
          {item.archivedAt ? (
            <Badge tone="neutral">{t('consumptions.items.archivedBadge')}</Badge>
          ) : null}
        </span>
      ),
    },
    {
      key: 'unit',
      header: t('consumptions.items.columns.unit'),
      cell: (item) => item.unit,
    },
    ...(canManage
      ? [
          {
            key: 'actions',
            header: t('consumptions.items.columns.actions'),
            cell: (item: ConsumptionItemView) => (
              <span className="flex flex-wrap gap-2">
                {item.archivedAt ? (
                  <Button
                    variant="secondary"
                    disabled={archive.isPending}
                    onClick={() => archive.mutate({ item, archived: false })}
                  >
                    {t('consumptions.items.restore', { code: item.code })}
                  </Button>
                ) : (
                  <>
                    <Button variant="secondary" onClick={() => reset(item)}>
                      {t('consumptions.items.edit', { code: item.code })}
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={archive.isPending}
                      onClick={() => archive.mutate({ item, archived: true })}
                    >
                      {t('consumptions.items.archive', { code: item.code })}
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
        title={t('consumptions.items.title')}
        description={t('consumptions.items.description')}
      />
      <UnsavedChangesDialog blocker={blocker} />
      {notice ? <Notice tone="info">{notice}</Notice> : null}
      {canManage ? (
        <Card
          title={
            editing
              ? t('consumptions.items.editTitle', { code: editing.code })
              : t('consumptions.items.createTitle')
          }
        >
          <form className="grid gap-4 md:grid-cols-2" noValidate onSubmit={submit}>
            {formError ? (
              <div className="md:col-span-2">
                <Notice tone="danger">{formError}</Notice>
              </div>
            ) : null}
            <TextField
              label={t('consumptions.items.fields.code')}
              hint={t('consumptions.items.fields.codeHint')}
              value={values.code}
              disabled={editing !== undefined}
              required
              onChange={(event) => set('code', event.target.value.toUpperCase())}
            />
            <TextField
              label={t('consumptions.items.fields.unit')}
              hint={t('consumptions.items.fields.unitHint')}
              value={values.unit}
              maxLength={CONSUMPTION_UNIT_MAX_LENGTH}
              disabled={editing !== undefined}
              required
              onChange={(event) => set('unit', event.target.value)}
            />
            <TextField
              label={t('consumptions.items.fields.labelFr')}
              value={values.fr}
              required
              onChange={(event) => set('fr', event.target.value)}
            />
            <TextField
              label={t('consumptions.items.fields.labelEn')}
              value={values.en}
              required
              onChange={(event) => set('en', event.target.value)}
            />
            <div className="flex flex-wrap gap-3 md:col-span-2">
              <Button type="submit" loading={save.isPending} disabled={!dirty}>
                {editing ? t('consumptions.items.save') : t('consumptions.items.create')}
              </Button>
              {editing || dirty ? (
                <Button variant="ghost" onClick={() => reset()}>
                  {t('consumptions.cancel')}
                </Button>
              ) : null}
            </div>
          </form>
        </Card>
      ) : null}
      <div className="max-w-xs">
        <SelectField
          size="md"
          label={t('consumptions.items.filter')}
          value={status}
          onChange={(event) => setStatus(event.target.value as ArchiveFilter)}
        >
          {ARCHIVE_FILTERS.map((filter) => (
            <option key={filter} value={filter}>
              {t(`consumptions.archiveFilters.${filter}`)}
            </option>
          ))}
        </SelectField>
      </div>
      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.items.length === 0}
        emptyTitle={t('consumptions.items.emptyTitle')}
        emptyDescription={t('consumptions.items.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('consumptions.items.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(item) => item.id}
          minWidth="40rem"
        />
      </ListStates>
    </>
  );
}
