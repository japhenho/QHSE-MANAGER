import {
  ARCHIVE_FILTERS,
  type ArchiveFilter,
  classificationLabel,
  createEmissionParameterSchema,
  EMISSION_UNIT_MAX_LENGTH,
  type EmissionParameterView,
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
  createEmissionParameter,
  emissionKeys,
  listEmissionParameters,
  setEmissionParameterArchived,
  updateEmissionParameter,
} from './api';
import { describeEmissionError } from './errors';

interface FormValues {
  code: string;
  fr: string;
  en: string;
  unit: string;
}

const EMPTY: FormValues = { code: '', fr: '', en: '', unit: '' };

const valuesOf = (parameter: EmissionParameterView): FormValues => ({
  code: parameter.code,
  fr: parameter.labels.fr ?? '',
  en: parameter.labels.en ?? '',
  unit: parameter.unit,
});

/**
 * `/emission-parameters`: what the tenant measures at its emission points, with the unit
 * (lot P4-08). No parameter, unit nor limit is supplied (D-18): each company enters its own.
 */
export default function EmissionParametersPage() {
  const { t } = useTranslation();
  usePageTitle(t('emissions.parameters.title'));
  const locale = getCurrentLocale();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const [status, setStatus] = useState<ArchiveFilter>('active');
  /** The parameter being changed; undefined while adding one. */
  const [editing, setEditing] = useState<EmissionParameterView | undefined>();
  const [values, setValues] = useState<FormValues>(EMPTY);
  const [baseline, setBaseline] = useState<FormValues>(EMPTY);
  const [clientId, setClientId] = useState(newClientId);
  const [formError, setFormError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();

  const list = useQuery({
    queryKey: emissionKeys.parameters(status),
    queryFn: ({ signal }) => listEmissionParameters(status, signal),
  });
  const canManage = list.data?.canManage === true;
  const dirty = JSON.stringify(values) !== JSON.stringify(baseline);
  const { blocker } = useUnsavedChangesWarning(dirty);

  const reset = (parameter?: EmissionParameterView) => {
    const next = parameter ? valuesOf(parameter) : EMPTY;
    setEditing(parameter);
    setValues(next);
    setBaseline(next);
    setFormError(undefined);
    if (!parameter) setClientId(newClientId());
  };
  const refresh = () => queryClient.invalidateQueries({ queryKey: emissionKeys.allParameters });
  const labels = () => ({ fr: values.fr.trim(), en: values.en.trim() });

  const save = useMutation({
    mutationFn: () => {
      if (editing) {
        const body = { version: editing.version, labels: labels() };
        return updateEmissionParameter(editing.id, body, keys.keyFor(['update', editing.id, body]));
      }
      const body = {
        id: clientId,
        code: values.code.trim(),
        labels: labels(),
        unit: values.unit.trim(),
      };
      return createEmissionParameter(body, keys.keyFor(['create', body]));
    },
    onSuccess: async (parameter) => {
      setNotice(
        t(editing ? 'emissions.parameters.saved' : 'emissions.parameters.created', {
          code: parameter.code,
        }),
      );
      reset();
      await refresh();
    },
    onError: (error) => setFormError(describeEmissionError(error, t)),
  });

  const archive = useMutation({
    mutationFn: ({
      parameter,
      archived,
    }: {
      parameter: EmissionParameterView;
      archived: boolean;
    }) =>
      setEmissionParameterArchived(
        parameter.id,
        archived,
        keys.keyFor([archived ? 'archive' : 'restore', parameter.id, parameter.version]),
      ),
    onSuccess: async (parameter) => {
      setNotice(
        t(
          parameter.archivedAt
            ? 'emissions.parameters.archivedDone'
            : 'emissions.parameters.restored',
          {
            code: parameter.code,
          },
        ),
      );
      if (editing?.id === parameter.id) reset();
      await refresh();
    },
    onError: (error) => setNotice(describeEmissionError(error, t)),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setNotice(undefined);
    const parsed = createEmissionParameterSchema.safeParse({
      code: editing ? editing.code : values.code,
      labels: { fr: values.fr, en: values.en },
      unit: values.unit,
    });
    if (!parsed.success) {
      setFormError(t('emissions.parameters.invalid'));
      return;
    }
    setFormError(undefined);
    save.mutate();
  };

  const columns: DataTableColumn<EmissionParameterView>[] = [
    {
      key: 'code',
      header: t('emissions.parameters.columns.code'),
      className: 'font-mono',
      cell: (parameter) => parameter.code,
    },
    {
      key: 'label',
      header: t('emissions.parameters.columns.label'),
      cell: (parameter) => (
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{classificationLabel(parameter, locale)}</span>
          {parameter.archivedAt ? (
            <Badge tone="neutral">{t('emissions.parameters.archivedBadge')}</Badge>
          ) : null}
        </span>
      ),
    },
    {
      key: 'unit',
      header: t('emissions.parameters.columns.unit'),
      cell: (parameter) => parameter.unit,
    },
    ...(canManage
      ? [
          {
            key: 'actions',
            header: t('emissions.parameters.columns.actions'),
            cell: (parameter: EmissionParameterView) => (
              <span className="flex flex-wrap gap-2">
                {parameter.archivedAt ? (
                  <Button
                    variant="secondary"
                    disabled={archive.isPending}
                    onClick={() => archive.mutate({ parameter, archived: false })}
                  >
                    {t('emissions.parameters.restore', { code: parameter.code })}
                  </Button>
                ) : (
                  <>
                    <Button variant="secondary" onClick={() => reset(parameter)}>
                      {t('emissions.parameters.edit', { code: parameter.code })}
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={archive.isPending}
                      onClick={() => archive.mutate({ parameter, archived: true })}
                    >
                      {t('emissions.parameters.archive', { code: parameter.code })}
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
        title={t('emissions.parameters.title')}
        description={t('emissions.parameters.description')}
      />
      <UnsavedChangesDialog blocker={blocker} />
      {notice ? <Notice tone="info">{notice}</Notice> : null}
      {canManage ? (
        <Card
          title={
            editing
              ? t('emissions.parameters.editTitle', { code: editing.code })
              : t('emissions.parameters.createTitle')
          }
        >
          <form className="grid gap-4 md:grid-cols-2" noValidate onSubmit={submit}>
            {formError ? (
              <div className="md:col-span-2">
                <Notice tone="danger">{formError}</Notice>
              </div>
            ) : null}
            <TextField
              label={t('emissions.parameters.fields.code')}
              hint={t('emissions.parameters.fields.codeHint')}
              value={values.code}
              disabled={editing !== undefined}
              required
              onChange={(event) => set('code', event.target.value.toUpperCase())}
            />
            <TextField
              label={t('emissions.parameters.fields.unit')}
              hint={t('emissions.parameters.fields.unitHint')}
              value={values.unit}
              maxLength={EMISSION_UNIT_MAX_LENGTH}
              disabled={editing !== undefined}
              required
              onChange={(event) => set('unit', event.target.value)}
            />
            <TextField
              label={t('emissions.parameters.fields.labelFr')}
              value={values.fr}
              required
              onChange={(event) => set('fr', event.target.value)}
            />
            <TextField
              label={t('emissions.parameters.fields.labelEn')}
              value={values.en}
              required
              onChange={(event) => set('en', event.target.value)}
            />
            <div className="flex flex-wrap gap-3 md:col-span-2">
              <Button type="submit" loading={save.isPending} disabled={!dirty}>
                {editing ? t('emissions.parameters.save') : t('emissions.parameters.create')}
              </Button>
              {editing || dirty ? (
                <Button variant="ghost" onClick={() => reset()}>
                  {t('emissions.cancel')}
                </Button>
              ) : null}
            </div>
          </form>
        </Card>
      ) : null}
      <div className="max-w-xs">
        <SelectField
          size="md"
          label={t('emissions.parameters.filter')}
          value={status}
          onChange={(event) => setStatus(event.target.value as ArchiveFilter)}
        >
          {ARCHIVE_FILTERS.map((filter) => (
            <option key={filter} value={filter}>
              {t(`emissions.archiveFilters.${filter}`)}
            </option>
          ))}
        </SelectField>
      </div>
      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.items.length === 0}
        emptyTitle={t('emissions.parameters.emptyTitle')}
        emptyDescription={t('emissions.parameters.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('emissions.parameters.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(parameter) => parameter.id}
          minWidth="40rem"
        />
      </ListStates>
    </>
  );
}
