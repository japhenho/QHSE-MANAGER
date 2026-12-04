import {
  type ClassificationValueView,
  createClassificationValueSchema,
  INCIDENT_CLASSIFICATION_KINDS,
  type IncidentClassificationKind,
  type Locale,
  PERMISSIONS,
  SUPPORTED_LOCALES,
  updateClassificationValueSchema,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Button,
  buttonClasses,
  ConfirmDialog,
  Notice,
  PageHeader,
  SelectField,
  TextField,
} from '../../components/ui';
import { UnsavedChangesDialog } from '../../components/UnsavedChangesDialog';
import { classificationValuePath, ROUTES } from '../../app/navigation';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { usePermissions } from '../../lib/auth';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { useUnsavedChangesWarning } from '../../lib/hooks/useUnsavedChangesWarning';
import { ListStates } from '../access/ListStates';
import {
  classificationKeys,
  createValue,
  getValue,
  listSites,
  setValueActive,
  updateValue,
} from './api';
import { classificationErrorReason, describeClassificationError } from './errors';

type Field = 'kind' | 'code' | 'rank' | 'level' | `label.${Locale}`;

interface FormValues {
  kind: IncidentClassificationKind | '';
  code: string;
  rank: string;
  /** `''` for the whole tenant, else a site id. */
  level: string;
  labels: Record<Locale, string>;
}

const EMPTY_LABELS = Object.fromEntries(SUPPORTED_LOCALES.map((locale) => [locale, ''])) as Record<
  Locale,
  string
>;

function valuesOf(value: ClassificationValueView): FormValues {
  return {
    kind: value.kind,
    code: value.code,
    rank: String(value.rank),
    level: value.siteId ?? '',
    labels: Object.fromEntries(
      SUPPORTED_LOCALES.map((locale) => [locale, value.labels[locale] ?? '']),
    ) as Record<Locale, string>,
  };
}

const EMPTY: FormValues = { kind: '', code: '', rank: '', level: '', labels: EMPTY_LABELS };

/** Field an issue of the shared schema points at. */
function fieldOf(path: readonly PropertyKey[]): Field {
  const [first, second] = path;
  if (first === 'labels') return `label.${String(second) as Locale}`;
  if (first === 'siteId') return 'level';
  return first as Field;
}

/** `/incident-classification/new` creates a value; `/incident-classification/:id` edits one. */
export default function ValueFormPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const [generation, setGeneration] = useState(0);
  const value = useQuery({
    queryKey: classificationKeys.detail(id ?? ''),
    queryFn: ({ signal }) => getValue(id ?? '', signal),
    enabled: id !== undefined,
    // The form is filled once from this data: never refresh it under the user's hands.
    staleTime: Infinity,
    gcTime: 0,
  });
  usePageTitle(
    id === undefined
      ? t('incidentClassification.newTitle')
      : t('incidentClassification.editTitle', { code: value.data?.code ?? '…' }),
  );

  if (id === undefined) return <ValueForm key="new" />;
  return (
    <ListStates
      isPending={value.isPending}
      error={value.error}
      isEmpty={false}
      emptyTitle=""
      onRetry={() => void value.refetch()}
    >
      {value.data ? (
        <ValueForm
          key={`${value.data.id}:${String(generation)}`}
          value={value.data}
          onReloaded={() => setGeneration((current) => current + 1)}
        />
      ) : null}
    </ListStates>
  );
}

function ValueForm({
  value,
  onReloaded,
}: {
  value?: ClassificationValueView;
  onReloaded?: () => void;
}) {
  const { t } = useTranslation();
  const can = usePermissions();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [initial] = useState<FormValues>(() => (value ? valuesOf(value) : EMPTY));
  const [values, setValues] = useState<FormValues>(initial);
  const [baseline, setBaseline] = useState<FormValues>(initial);
  const [invalid, setInvalid] = useState<ReadonlySet<Field>>(new Set());
  const [saved, setSaved] = useState(false);
  const [confirming, setConfirming] = useState(false);
  // The latest known state of the value, after a save or an (in)activation.
  const [current, setCurrent] = useState(value);

  // The server decides whether this very value is within the user's scope.
  const canManage = can(PERMISSIONS.INCIDENT_CLASSIFICATION_MANAGE, { anywhere: true });
  const dirty = JSON.stringify(values) !== JSON.stringify(baseline);

  const sites = useQuery({
    queryKey: classificationKeys.sites,
    queryFn: ({ signal }) => listSites(signal),
    enabled: value === undefined && canManage,
    retry: false,
  });
  const { blocker, allowNextNavigation } = useUnsavedChangesWarning(dirty && canManage);

  // Chosen once: submitting again after a lost answer cannot create a second value.
  const [clientId] = useState(newClientId);
  const keys = useRef(new IdempotencyKeys()).current;

  const invalidate = () => queryClient.invalidateQueries({ queryKey: classificationKeys.all });

  function accept(result: ClassificationValueView) {
    keys.reset();
    queryClient.setQueryData(classificationKeys.detail(result.id), result);
    setCurrent(result);
    setValues(valuesOf(result));
    setBaseline(valuesOf(result));
  }

  const save = useMutation({
    mutationFn: (body: object) =>
      current
        ? updateValue(current.id, body, keys.keyFor(['update', current.id, body]))
        : createValue(body, keys.keyFor(['create', body])),
    onSuccess: async (result) => {
      await invalidate();
      accept(result);
      setSaved(true);
      if (!value) {
        allowNextNavigation();
        void navigate(classificationValuePath(result.id), { replace: true });
      }
    },
  });

  const toggle = useMutation({
    mutationFn: (active: boolean) =>
      setValueActive(
        current?.id ?? '',
        active,
        keys.keyFor([active ? 'activate' : 'deactivate', current?.id, current?.version]),
      ),
    onSuccess: async (result) => {
      keys.reset();
      await invalidate();
      queryClient.setQueryData(classificationKeys.detail(result.id), result);
      setCurrent(result);
      setConfirming(false);
    },
  });

  async function reload() {
    if (!value) return;
    allowNextNavigation();
    await queryClient.refetchQueries({ queryKey: classificationKeys.detail(value.id) });
    onReloaded?.();
  }

  function set(change: Partial<FormValues>) {
    setSaved(false);
    setValues((before) => ({ ...before, ...change }));
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaved(false);
    const rank = values.rank.trim() === '' ? undefined : Number(values.rank);
    const parsed = current
      ? updateClassificationValueSchema.safeParse({
          version: current.version,
          labels: values.labels,
          rank,
        })
      : createClassificationValueSchema.safeParse({
          id: clientId,
          kind: values.kind || undefined,
          code: values.code,
          labels: values.labels,
          rank,
          siteId: values.level || undefined,
        });
    if (!parsed.success) {
      setInvalid(new Set(parsed.error.issues.map((issue) => fieldOf(issue.path))));
      return;
    }
    setInvalid(new Set());
    save.mutate(parsed.data);
  }

  const busy = save.isPending || toggle.isPending;
  const editable = canManage && !busy;
  const error = save.error ?? toggle.error;
  const errorOf = (field: Field, key: 'kind' | 'code' | 'rank' | 'label') =>
    invalid.has(field) ? t(`incidentClassification.fieldErrors.${key}`) : undefined;

  return (
    <>
      <PageHeader
        title={
          current
            ? t('incidentClassification.editTitle', { code: current.code })
            : t('incidentClassification.newTitle')
        }
        actions={
          <Link
            to={ROUTES.incidentClassification}
            className={buttonClasses({ variant: 'secondary' })}
          >
            {t('incidentClassification.back')}
          </Link>
        }
      />
      <UnsavedChangesDialog blocker={blocker} />

      <form
        noValidate
        onSubmit={onSubmit}
        className="flex flex-col gap-5 rounded-card border border-line bg-surface p-4 sm:p-6"
      >
        {current && !current.active ? (
          <Notice tone="info">{t('incidentClassification.inactiveNotice')}</Notice>
        ) : null}
        {!canManage ? <Notice tone="info">{t('incidentClassification.readOnly')}</Notice> : null}

        <div role="alert">
          {error || invalid.size > 0 ? (
            <Notice tone="danger">
              {error ? describeClassificationError(error, t) : t('incidentClassification.invalid')}
            </Notice>
          ) : null}
          {current && classificationErrorReason(error) === 'stale_version' ? (
            <Button variant="secondary" className="mt-2" onClick={() => void reload()}>
              {t('incidentClassification.reload')}
            </Button>
          ) : null}
        </div>
        <div role="status">
          {saved && !error ? (
            <Notice tone="success">{t('incidentClassification.saved')}</Notice>
          ) : null}
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <SelectField
            label={t('incidentClassification.fields.kind')}
            disabled={!editable || current !== undefined}
            value={values.kind}
            error={errorOf('kind', 'kind')}
            onChange={(event) => set({ kind: event.target.value as FormValues['kind'] })}
          >
            <option value="">{t('incidentClassification.fields.choose')}</option>
            {INCIDENT_CLASSIFICATION_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {t(`incidentClassification.kinds.${kind}`)}
              </option>
            ))}
          </SelectField>

          <SelectField
            label={t('incidentClassification.fields.level')}
            disabled={!editable || current !== undefined}
            value={values.level}
            hint={
              current
                ? undefined
                : sites.isError
                  ? t('incidentClassification.sitesUnavailable')
                  : t('incidentClassification.fields.levelHint')
            }
            error={invalid.has('level') ? t('incidentClassification.fieldErrors.level') : undefined}
            onChange={(event) => set({ level: event.target.value })}
          >
            <option value="">{t('incidentClassification.wholeTenant')}</option>
            {current?.siteId ? (
              <option value={current.siteId}>{current.siteName}</option>
            ) : (
              sites.data?.items.map((site) => (
                <option key={site.id} value={site.id}>
                  {site.name}
                </option>
              ))
            )}
          </SelectField>

          <TextField
            label={t('incidentClassification.fields.code')}
            hint={current ? undefined : t('incidentClassification.fields.codeHint')}
            disabled={!editable || current !== undefined}
            value={values.code}
            maxLength={32}
            autoCapitalize="characters"
            spellCheck={false}
            error={errorOf('code', 'code')}
            onChange={(event) => set({ code: event.target.value })}
          />

          <TextField
            label={t('incidentClassification.fields.rank')}
            hint={t('incidentClassification.fields.rankHint')}
            disabled={!editable}
            inputMode="numeric"
            value={values.rank}
            error={errorOf('rank', 'rank')}
            onChange={(event) => set({ rank: event.target.value })}
          />

          {SUPPORTED_LOCALES.map((locale) => (
            <TextField
              key={locale}
              label={t(`incidentClassification.fields.labels.${locale}`)}
              disabled={!editable}
              value={values.labels[locale]}
              maxLength={120}
              lang={locale}
              error={errorOf(`label.${locale}`, 'label')}
              onChange={(event) =>
                set({ labels: { ...values.labels, [locale]: event.target.value } })
              }
            />
          ))}
        </div>

        {canManage ? (
          <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
            <Button type="submit" loading={save.isPending} disabled={toggle.isPending}>
              {current ? t('incidentClassification.save') : t('incidentClassification.createSave')}
            </Button>
            {current ? (
              <Button variant="secondary" disabled={busy} onClick={() => setConfirming(true)}>
                {current.active
                  ? t('incidentClassification.deactivate')
                  : t('incidentClassification.activate')}
              </Button>
            ) : null}
          </div>
        ) : null}
      </form>

      {current ? (
        <ConfirmDialog
          open={confirming}
          title={
            current.active
              ? t('incidentClassification.deactivateConfirm', { code: current.code })
              : t('incidentClassification.activateConfirm', { code: current.code })
          }
          description={current.active ? t('incidentClassification.deactivateExplain') : undefined}
          confirmLabel={
            current.active
              ? t('incidentClassification.deactivate')
              : t('incidentClassification.activate')
          }
          cancelLabel={t('incidentClassification.cancel')}
          loading={toggle.isPending}
          onConfirm={() => toggle.mutate(!current.active)}
          onCancel={() => setConfirming(false)}
        />
      ) : null}
    </>
  );
}
