import {
  ARCHIVE_FILTERS,
  type ArchiveFilter,
  classificationLabel,
  createPpeItemSchema,
  PPE_LIFESPAN_MAX_MONTHS,
  type PpeItemView,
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
import { createPpeItem, listPpeItems, setPpeItemArchived, ppeKeys, updatePpeItem } from './api';
import { describePpeError } from './errors';

interface FormValues {
  code: string;
  fr: string;
  en: string;
  months: string;
}
const EMPTY: FormValues = { code: '', fr: '', en: '', months: '' };

const valuesOf = (item: PpeItemView): FormValues => ({
  code: item.code,
  fr: item.labels.fr ?? '',
  en: item.labels.en ?? '',
  months: item.lifespanMonths === null ? '' : String(item.lifespanMonths),
});

/** `/ppe-items`: the catalogue of PPE articles of the tenant, with their lifespan. */
export default function PpeItemsPage() {
  const { t } = useTranslation();
  usePageTitle(t('ppe.items.title'));
  const locale = getCurrentLocale();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const [status, setStatus] = useState<ArchiveFilter>('active');
  /** The article being changed; undefined while adding one. */
  const [editing, setEditing] = useState<PpeItemView | undefined>();
  const [values, setValues] = useState<FormValues>(EMPTY);
  const [baseline, setBaseline] = useState<FormValues>(EMPTY);
  const [clientId, setClientId] = useState(newClientId);
  const [formError, setFormError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();

  const list = useQuery({
    queryKey: ppeKeys.items(status),
    queryFn: ({ signal }) => listPpeItems(status, signal),
  });
  const canManage = list.data?.canManage === true;
  const dirty = (Object.keys(EMPTY) as (keyof FormValues)[]).some(
    (field) => values[field] !== baseline[field],
  );
  const { blocker } = useUnsavedChangesWarning(dirty);

  const reset = (item?: PpeItemView) => {
    const next = item ? valuesOf(item) : EMPTY;
    setEditing(item);
    setValues(next);
    setBaseline(next);
    setFormError(undefined);
    if (!item) setClientId(newClientId());
  };
  const refresh = () => queryClient.invalidateQueries({ queryKey: ppeKeys.allItems });

  const fields = () => {
    return {
      labels: { fr: values.fr.trim(), en: values.en.trim() },
      lifespanMonths: values.months.trim() === '' ? null : Number(values.months),
    };
  };

  const save = useMutation({
    mutationFn: () => {
      const body = fields();
      if (editing) {
        return updatePpeItem(
          editing.id,
          { version: editing.version, ...body },
          keys.keyFor(['update', editing.id, editing.version, body]),
        );
      }
      return createPpeItem(
        { id: clientId, code: values.code.trim(), ...body },
        keys.keyFor(['create', clientId, body]),
      );
    },
    onSuccess: async (item) => {
      setNotice(t(editing ? 'ppe.items.saved' : 'ppe.items.created', { code: item.code }));
      reset();
      await refresh();
    },
    onError: (error) => setFormError(describePpeError(error, t)),
  });

  const archive = useMutation({
    mutationFn: ({ item, archived }: { item: PpeItemView; archived: boolean }) =>
      setPpeItemArchived(
        item.id,
        archived,
        keys.keyFor([archived ? 'archive' : 'restore', item.id, item.version]),
      ),
    onSuccess: async (item) => {
      setNotice(
        t(item.archivedAt ? 'ppe.items.archivedDone' : 'ppe.items.restored', {
          code: item.code,
        }),
      );
      if (editing?.id === item.id) reset();
      await refresh();
    },
    onError: (error) => setNotice(describePpeError(error, t)),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setNotice(undefined);
    const parsed = createPpeItemSchema.safeParse({
      code: editing ? editing.code : values.code,
      ...fields(),
      labels: { fr: values.fr, en: values.en },
    });
    if (!parsed.success) {
      setFormError(t('ppe.items.invalid'));
      return;
    }
    setFormError(undefined);
    save.mutate();
  };

  const columns: DataTableColumn<PpeItemView>[] = [
    {
      key: 'code',
      header: t('ppe.items.columns.code'),
      className: 'font-mono',
      cell: (item) => item.code,
    },
    {
      key: 'label',
      header: t('ppe.items.columns.label'),
      cell: (item) => (
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{classificationLabel(item, locale)}</span>
          {item.archivedAt ? <Badge tone="neutral">{t('ppe.items.archivedBadge')}</Badge> : null}
        </span>
      ),
    },
    {
      key: 'lifespan',
      header: t('ppe.items.columns.lifespan'),
      cell: (item) =>
        item.lifespanMonths === null
          ? t('ppe.items.notRenewed')
          : t('ppe.items.months', { count: item.lifespanMonths }),
    },
    ...(canManage
      ? [
          {
            key: 'actions',
            header: t('ppe.items.columns.actions'),
            cell: (item: PpeItemView) => (
              <span className="flex flex-wrap gap-2">
                {item.archivedAt ? (
                  <Button
                    variant="secondary"
                    disabled={archive.isPending}
                    onClick={() => archive.mutate({ item: item, archived: false })}
                  >
                    {t('ppe.items.restore', { code: item.code })}
                  </Button>
                ) : (
                  <>
                    <Button variant="secondary" onClick={() => reset(item)}>
                      {t('ppe.items.edit', { code: item.code })}
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={archive.isPending}
                      onClick={() => archive.mutate({ item: item, archived: true })}
                    >
                      {t('ppe.items.archive', { code: item.code })}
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
      <PageHeader title={t('ppe.items.title')} description={t('ppe.items.description')} />
      <UnsavedChangesDialog blocker={blocker} />
      {notice ? <Notice tone="info">{notice}</Notice> : null}
      {canManage ? (
        <Card
          title={
            editing ? t('ppe.items.editTitle', { code: editing.code }) : t('ppe.items.createTitle')
          }
        >
          <form className="grid gap-4 md:grid-cols-2" noValidate onSubmit={submit}>
            {formError ? (
              <div className="md:col-span-2">
                <Notice tone="danger">{formError}</Notice>
              </div>
            ) : null}
            <TextField
              label={t('ppe.items.fields.code')}
              hint={t('ppe.items.fields.codeHint')}
              value={values.code}
              disabled={editing !== undefined}
              required
              onChange={(event) => set('code', event.target.value.toUpperCase())}
            />
            <TextField
              label={t('ppe.items.fields.labelFr')}
              value={values.fr}
              required
              onChange={(event) => set('fr', event.target.value)}
            />
            <TextField
              label={t('ppe.items.fields.labelEn')}
              value={values.en}
              required
              onChange={(event) => set('en', event.target.value)}
            />
            <TextField
              label={t('ppe.items.fields.months')}
              hint={t('ppe.items.fields.monthsHint')}
              type="number"
              min={1}
              max={PPE_LIFESPAN_MAX_MONTHS}
              value={values.months}
              onChange={(event) => set('months', event.target.value)}
            />
            <div className="flex flex-wrap gap-3 md:col-span-2">
              <Button type="submit" loading={save.isPending} disabled={!dirty}>
                {editing ? t('ppe.items.save') : t('ppe.items.create')}
              </Button>
              {editing || dirty ? (
                <Button variant="ghost" onClick={() => reset()}>
                  {t('ppe.cancel')}
                </Button>
              ) : null}
            </div>
          </form>
        </Card>
      ) : null}
      <div className="max-w-xs">
        <SelectField
          size="md"
          label={t('ppe.items.filter')}
          value={status}
          onChange={(event) => setStatus(event.target.value as ArchiveFilter)}
        >
          {ARCHIVE_FILTERS.map((filter) => (
            <option key={filter} value={filter}>
              {t(`ppe.items.statuses.${filter}`)}
            </option>
          ))}
        </SelectField>
      </div>
      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.items.length === 0}
        emptyTitle={t('ppe.items.emptyTitle')}
        emptyDescription={t('ppe.items.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('ppe.items.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(item) => item.id}
          minWidth="48rem"
        />
      </ListStates>
    </>
  );
}
