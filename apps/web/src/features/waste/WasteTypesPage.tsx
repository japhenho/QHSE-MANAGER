import {
  ARCHIVE_FILTERS,
  type ArchiveFilter,
  classificationLabel,
  createWasteTypeSchema,
  WASTE_ROUTES_LIMIT,
  WASTE_UNITS,
  type WasteTypeView,
  type WasteUnit,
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
  createWasteType,
  listWasteTypes,
  setWasteTypeArchived,
  updateWasteType,
  wasteKeys,
} from './api';
import { describeWasteError } from './errors';
import { HazardBadge } from './WasteBadges';

interface RouteValues {
  code: string;
  fr: string;
  en: string;
}

interface FormValues {
  code: string;
  fr: string;
  en: string;
  unit: WasteUnit | '';
  hazardous: boolean;
  routes: RouteValues[];
}

const EMPTY_ROUTE: RouteValues = { code: '', fr: '', en: '' };
const EMPTY: FormValues = {
  code: '',
  fr: '',
  en: '',
  unit: '',
  hazardous: false,
  routes: [EMPTY_ROUTE],
};

const valuesOf = (type: WasteTypeView): FormValues => ({
  code: type.code,
  fr: type.labels.fr ?? '',
  en: type.labels.en ?? '',
  unit: type.unit,
  hazardous: type.hazardous,
  routes: type.routes.map((route) => ({
    code: route.code,
    fr: route.labels.fr,
    en: route.labels.en,
  })),
});

const routesOf = (values: FormValues) =>
  values.routes.map((route) => ({
    code: route.code.trim(),
    labels: { fr: route.fr.trim(), en: route.en.trim() },
  }));

/**
 * `/waste-types`: the waste types of the tenant (lot P4-05). No nomenclature is supplied
 * (D-18): each company enters its own types and treatment routes.
 */
export default function WasteTypesPage() {
  const { t } = useTranslation();
  usePageTitle(t('waste.types.title'));
  const locale = getCurrentLocale();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const [status, setStatus] = useState<ArchiveFilter>('active');
  /** The type being changed; undefined while adding one. */
  const [editing, setEditing] = useState<WasteTypeView | undefined>();
  const [values, setValues] = useState<FormValues>(EMPTY);
  const [baseline, setBaseline] = useState<FormValues>(EMPTY);
  const [clientId, setClientId] = useState(newClientId);
  const [formError, setFormError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();

  const list = useQuery({
    queryKey: wasteKeys.types(status),
    queryFn: ({ signal }) => listWasteTypes(status, signal),
  });
  const canManage = list.data?.canManage === true;
  const dirty = JSON.stringify(values) !== JSON.stringify(baseline);
  const { blocker } = useUnsavedChangesWarning(dirty);

  const reset = (type?: WasteTypeView) => {
    const next = type ? valuesOf(type) : EMPTY;
    setEditing(type);
    setValues(next);
    setBaseline(next);
    setFormError(undefined);
    if (!type) setClientId(newClientId());
  };
  const refresh = () => queryClient.invalidateQueries({ queryKey: wasteKeys.allTypes });
  const labels = () => ({ fr: values.fr.trim(), en: values.en.trim() });

  const save = useMutation({
    mutationFn: () => {
      if (editing) {
        const body = { version: editing.version, labels: labels(), routes: routesOf(values) };
        return updateWasteType(editing.id, body, keys.keyFor(['update', editing.id, body]));
      }
      const body = {
        id: clientId,
        code: values.code.trim(),
        labels: labels(),
        hazardous: values.hazardous,
        unit: values.unit as WasteUnit,
        routes: routesOf(values),
      };
      return createWasteType(body, keys.keyFor(['create', body]));
    },
    onSuccess: async (type) => {
      setNotice(t(editing ? 'waste.types.saved' : 'waste.types.created', { code: type.code }));
      reset();
      await refresh();
    },
    onError: (error) => setFormError(describeWasteError(error, t)),
  });

  const archive = useMutation({
    mutationFn: ({ type, archived }: { type: WasteTypeView; archived: boolean }) =>
      setWasteTypeArchived(
        type.id,
        archived,
        keys.keyFor([archived ? 'archive' : 'restore', type.id, type.version]),
      ),
    onSuccess: async (type) => {
      setNotice(
        t(type.archivedAt ? 'waste.types.archivedDone' : 'waste.types.restored', {
          code: type.code,
        }),
      );
      if (editing?.id === type.id) reset();
      await refresh();
    },
    onError: (error) => setNotice(describeWasteError(error, t)),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setNotice(undefined);
    const parsed = createWasteTypeSchema.safeParse({
      code: editing ? editing.code : values.code,
      labels: { fr: values.fr, en: values.en },
      hazardous: values.hazardous,
      unit: values.unit,
      routes: routesOf(values),
    });
    if (!parsed.success) {
      setFormError(t('waste.types.invalid'));
      return;
    }
    setFormError(undefined);
    save.mutate();
  };

  const columns: DataTableColumn<WasteTypeView>[] = [
    {
      key: 'code',
      header: t('waste.types.columns.code'),
      className: 'font-mono',
      cell: (type) => type.code,
    },
    {
      key: 'label',
      header: t('waste.types.columns.label'),
      cell: (type) => (
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{classificationLabel(type, locale)}</span>
          {type.archivedAt ? <Badge tone="neutral">{t('waste.types.archivedBadge')}</Badge> : null}
        </span>
      ),
    },
    {
      key: 'unit',
      header: t('waste.types.columns.unit'),
      cell: (type) => t(`waste.units.${type.unit}`),
    },
    {
      key: 'hazard',
      header: t('waste.types.columns.hazard'),
      cell: (type) => <HazardBadge hazardous={type.hazardous} />,
    },
    {
      key: 'routes',
      header: t('waste.types.columns.routes'),
      cell: (type) => (
        <ul className="flex flex-col gap-1">
          {type.routes.map((route) => (
            <li key={route.code}>
              <span className="font-mono text-sm">{route.code}</span>{' '}
              {classificationLabel(route, locale)}
            </li>
          ))}
        </ul>
      ),
    },
    ...(canManage
      ? [
          {
            key: 'actions',
            header: t('waste.types.columns.actions'),
            cell: (type: WasteTypeView) => (
              <span className="flex flex-wrap gap-2">
                {type.archivedAt ? (
                  <Button
                    variant="secondary"
                    disabled={archive.isPending}
                    onClick={() => archive.mutate({ type, archived: false })}
                  >
                    {t('waste.types.restore', { code: type.code })}
                  </Button>
                ) : (
                  <>
                    <Button variant="secondary" onClick={() => reset(type)}>
                      {t('waste.types.edit', { code: type.code })}
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={archive.isPending}
                      onClick={() => archive.mutate({ type, archived: true })}
                    >
                      {t('waste.types.archive', { code: type.code })}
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
  const setRoute = (index: number, field: keyof RouteValues, value: string) =>
    setValues((before) => ({
      ...before,
      routes: before.routes.map((route, at) =>
        at === index ? { ...route, [field]: value } : route,
      ),
    }));

  return (
    <>
      <PageHeader title={t('waste.types.title')} description={t('waste.types.description')} />
      <UnsavedChangesDialog blocker={blocker} />
      {notice ? <Notice tone="info">{notice}</Notice> : null}
      {canManage ? (
        <Card
          title={
            editing
              ? t('waste.types.editTitle', { code: editing.code })
              : t('waste.types.createTitle')
          }
        >
          <form className="grid gap-4 md:grid-cols-2" noValidate onSubmit={submit}>
            {formError ? (
              <div className="md:col-span-2">
                <Notice tone="danger">{formError}</Notice>
              </div>
            ) : null}
            <TextField
              label={t('waste.types.fields.code')}
              hint={t('waste.types.fields.codeHint')}
              value={values.code}
              disabled={editing !== undefined}
              required
              onChange={(event) => set('code', event.target.value.toUpperCase())}
            />
            <SelectField
              label={t('waste.types.fields.unit')}
              hint={t('waste.types.fields.unitHint')}
              value={values.unit}
              disabled={editing !== undefined}
              required
              onChange={(event) => set('unit', event.target.value as WasteUnit | '')}
            >
              <option value="">—</option>
              {WASTE_UNITS.map((unit) => (
                <option key={unit} value={unit}>
                  {t(`waste.unitNames.${unit}`)}
                </option>
              ))}
            </SelectField>
            <TextField
              label={t('waste.types.fields.labelFr')}
              value={values.fr}
              required
              onChange={(event) => set('fr', event.target.value)}
            />
            <TextField
              label={t('waste.types.fields.labelEn')}
              value={values.en}
              required
              onChange={(event) => set('en', event.target.value)}
            />
            <div className="md:col-span-2">
              <Checkbox
                label={t('waste.types.fields.hazardous')}
                description={t('waste.types.fields.hazardousHint')}
                checked={values.hazardous}
                disabled={editing !== undefined}
                onChange={(event) => set('hazardous', event.target.checked)}
              />
            </div>
            <fieldset className="flex flex-col gap-3 md:col-span-2">
              <legend className="font-semibold text-fg">{t('waste.types.fields.routes')}</legend>
              <p className="text-sm text-fg-muted">{t('waste.types.fields.routesHint')}</p>
              {values.routes.map((route, index) => {
                const position = { index: index + 1 };
                return (
                  <div key={index} className="grid items-end gap-3 md:grid-cols-[1fr_2fr_2fr_auto]">
                    <TextField
                      label={t('waste.types.fields.routeCode', position)}
                      value={route.code}
                      required
                      onChange={(event) =>
                        setRoute(index, 'code', event.target.value.toUpperCase())
                      }
                    />
                    <TextField
                      label={t('waste.types.fields.routeFr', position)}
                      value={route.fr}
                      required
                      onChange={(event) => setRoute(index, 'fr', event.target.value)}
                    />
                    <TextField
                      label={t('waste.types.fields.routeEn', position)}
                      value={route.en}
                      required
                      onChange={(event) => setRoute(index, 'en', event.target.value)}
                    />
                    <Button
                      variant="ghost"
                      disabled={values.routes.length === 1}
                      onClick={() =>
                        set(
                          'routes',
                          values.routes.filter((_, at) => at !== index),
                        )
                      }
                    >
                      {t('waste.types.fields.removeRoute', position)}
                    </Button>
                  </div>
                );
              })}
              <div>
                <Button
                  variant="secondary"
                  disabled={values.routes.length >= WASTE_ROUTES_LIMIT}
                  onClick={() => set('routes', [...values.routes, EMPTY_ROUTE])}
                >
                  {t('waste.types.fields.addRoute')}
                </Button>
              </div>
            </fieldset>
            <div className="flex flex-wrap gap-3 md:col-span-2">
              <Button type="submit" loading={save.isPending} disabled={!dirty}>
                {editing ? t('waste.types.save') : t('waste.types.create')}
              </Button>
              {editing || dirty ? (
                <Button variant="ghost" onClick={() => reset()}>
                  {t('waste.cancel')}
                </Button>
              ) : null}
            </div>
          </form>
        </Card>
      ) : null}
      <div className="max-w-xs">
        <SelectField
          size="md"
          label={t('waste.types.filter')}
          value={status}
          onChange={(event) => setStatus(event.target.value as ArchiveFilter)}
        >
          {ARCHIVE_FILTERS.map((filter) => (
            <option key={filter} value={filter}>
              {t(`waste.types.statuses.${filter}`)}
            </option>
          ))}
        </SelectField>
      </div>
      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.items.length === 0}
        emptyTitle={t('waste.types.emptyTitle')}
        emptyDescription={t('waste.types.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('waste.types.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(type) => type.id}
          minWidth="56rem"
        />
      </ListStates>
    </>
  );
}
