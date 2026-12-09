import {
  ARCHIVE_FILTERS,
  type ArchiveFilter,
  createPermitZoneSchema,
  PERMIT_ZONE_NAME_MAX_LENGTH,
  type PermitZoneView,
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
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { useUnsavedChangesWarning } from '../../lib/hooks/useUnsavedChangesWarning';
import { ListStates } from '../access/ListStates';
import {
  createPermitZone,
  getPermitZoneSites,
  listPermitZones,
  permitKeys,
  renamePermitZone,
  setPermitZoneArchived,
} from './permit-api';
import { describePermitError } from './permit-errors';

interface FormValues {
  siteId: string;
  code: string;
  name: string;
}
const EMPTY: FormValues = { siteId: '', code: '', name: '' };

const valuesOf = (zone: PermitZoneView): FormValues => ({
  siteId: zone.site.id,
  code: zone.code,
  name: zone.name,
});

/**
 * `/permit-zones` (lot P3-08): the work zones of the sites where the caller manages them.
 * A code never changes; a zone is renamed, archived and restored, never deleted.
 */
export default function PermitZonesPage() {
  const { t } = useTranslation();
  usePageTitle(t('permits.zones.title'));
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const [status, setStatus] = useState<ArchiveFilter>('active');
  /** The zone being renamed; undefined while adding one. */
  const [editing, setEditing] = useState<PermitZoneView | undefined>();
  const [values, setValues] = useState<FormValues>(EMPTY);
  const [baseline, setBaseline] = useState<FormValues>(EMPTY);
  const [clientId, setClientId] = useState(newClientId);
  const [formError, setFormError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();

  const list = useQuery({
    queryKey: permitKeys.zones(status),
    queryFn: ({ signal }) => listPermitZones(status, signal),
  });
  const sites = useQuery({
    queryKey: permitKeys.zoneSites,
    queryFn: ({ signal }) => getPermitZoneSites(signal),
  });
  const dirty = (Object.keys(EMPTY) as (keyof FormValues)[]).some(
    (field) => values[field] !== baseline[field],
  );
  const { blocker } = useUnsavedChangesWarning(dirty);

  const reset = (zone?: PermitZoneView) => {
    const next = zone ? valuesOf(zone) : EMPTY;
    setEditing(zone);
    setValues(next);
    setBaseline(next);
    setFormError(undefined);
    if (!zone) setClientId(newClientId());
  };
  const refresh = () => queryClient.invalidateQueries({ queryKey: permitKeys.allZones });

  const save = useMutation({
    mutationFn: () => {
      const name = values.name.trim();
      if (editing) {
        const body = { version: editing.version, name };
        return renamePermitZone(editing.id, body, keys.keyFor(['rename', editing.id, body]));
      }
      const body = { id: clientId, siteId: values.siteId, code: values.code.trim(), name };
      return createPermitZone(body, keys.keyFor(['create', body]));
    },
    onSuccess: async (zone) => {
      setNotice(t(editing ? 'permits.zones.saved' : 'permits.zones.created', { code: zone.code }));
      reset();
      await refresh();
    },
    onError: (error) => setFormError(describePermitError(error, t)),
  });

  const archive = useMutation({
    mutationFn: ({ zone, archived }: { zone: PermitZoneView; archived: boolean }) =>
      setPermitZoneArchived(
        zone.id,
        archived,
        keys.keyFor([archived ? 'archive' : 'restore', zone.id, zone.version]),
      ),
    onSuccess: async (zone) => {
      setNotice(
        t(zone.archivedAt ? 'permits.zones.archivedDone' : 'permits.zones.restored', {
          code: zone.code,
        }),
      );
      if (editing?.id === zone.id) reset();
      await refresh();
    },
    onError: (error) => setNotice(describePermitError(error, t)),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setNotice(undefined);
    const parsed = createPermitZoneSchema.safeParse({
      siteId: values.siteId,
      code: values.code,
      name: values.name,
    });
    if (!parsed.success) {
      setFormError(t('permits.zones.invalid'));
      return;
    }
    setFormError(undefined);
    save.mutate();
  };

  const columns: DataTableColumn<PermitZoneView>[] = [
    { key: 'site', header: t('permits.zones.columns.site'), cell: (zone) => zone.site.name },
    {
      key: 'code',
      header: t('permits.zones.columns.code'),
      className: 'font-mono',
      cell: (zone) => zone.code,
    },
    {
      key: 'name',
      header: t('permits.zones.columns.name'),
      cell: (zone) => (
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{zone.name}</span>
          {zone.archivedAt ? (
            <Badge tone="neutral">{t('permits.zones.archivedBadge')}</Badge>
          ) : null}
        </span>
      ),
    },
    {
      key: 'actions',
      header: t('permits.zones.columns.actions'),
      cell: (zone) => (
        <span className="flex flex-wrap gap-2">
          {zone.archivedAt ? (
            <Button
              variant="secondary"
              disabled={archive.isPending}
              onClick={() => archive.mutate({ zone, archived: false })}
            >
              {t('permits.zones.restore', { code: zone.code })}
            </Button>
          ) : (
            <>
              <Button variant="secondary" onClick={() => reset(zone)}>
                {t('permits.zones.edit', { code: zone.code })}
              </Button>
              <Button
                variant="ghost"
                disabled={archive.isPending}
                onClick={() => archive.mutate({ zone, archived: true })}
              >
                {t('permits.zones.archive', { code: zone.code })}
              </Button>
            </>
          )}
        </span>
      ),
    },
  ];

  const set = (field: keyof FormValues, value: string) =>
    setValues((before) => ({ ...before, [field]: value }));

  return (
    <>
      <PageHeader title={t('permits.zones.title')} description={t('permits.zones.description')} />
      <UnsavedChangesDialog blocker={blocker} />
      {notice ? <Notice tone="info">{notice}</Notice> : null}
      <Card
        title={
          editing
            ? t('permits.zones.editTitle', { code: editing.code })
            : t('permits.zones.createTitle')
        }
      >
        <form className="grid gap-4 md:grid-cols-3" noValidate onSubmit={submit}>
          {formError ? (
            <div className="md:col-span-3">
              <Notice tone="danger">{formError}</Notice>
            </div>
          ) : null}
          {sites.isSuccess && sites.data.length === 0 && !editing ? (
            <div className="md:col-span-3">
              <Notice tone="info">{t('permits.zones.noSite')}</Notice>
            </div>
          ) : null}
          <SelectField
            label={t('permits.zones.fields.site')}
            value={values.siteId}
            disabled={editing !== undefined || !sites.isSuccess}
            required
            onChange={(event) => set('siteId', event.target.value)}
          >
            <option value="">{t('permits.choose')}</option>
            {editing ? <option value={editing.site.id}>{editing.site.name}</option> : null}
            {sites.data
              ?.filter((site) => site.id !== editing?.site.id)
              .map((site) => (
                <option key={site.id} value={site.id}>
                  {`${site.name} (${site.companyName})`}
                </option>
              ))}
          </SelectField>
          <TextField
            label={t('permits.zones.fields.code')}
            hint={t('permits.zones.fields.codeHint')}
            value={values.code}
            disabled={editing !== undefined}
            required
            onChange={(event) => set('code', event.target.value.toUpperCase())}
          />
          <TextField
            label={t('permits.zones.fields.name')}
            value={values.name}
            maxLength={PERMIT_ZONE_NAME_MAX_LENGTH}
            required
            onChange={(event) => set('name', event.target.value)}
          />
          <div className="flex flex-wrap gap-3 md:col-span-3">
            <Button type="submit" loading={save.isPending} disabled={!dirty}>
              {editing ? t('permits.zones.save') : t('permits.zones.create')}
            </Button>
            {editing || dirty ? (
              <Button variant="ghost" onClick={() => reset()}>
                {t('permits.cancel')}
              </Button>
            ) : null}
          </div>
        </form>
      </Card>
      <div className="max-w-xs">
        <SelectField
          size="md"
          label={t('permits.zones.filter')}
          value={status}
          onChange={(event) => setStatus(event.target.value as ArchiveFilter)}
        >
          {ARCHIVE_FILTERS.map((filter) => (
            <option key={filter} value={filter}>
              {t(`permits.zones.statuses.${filter}`)}
            </option>
          ))}
        </SelectField>
      </div>
      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.length === 0}
        emptyTitle={t('permits.zones.emptyTitle')}
        emptyDescription={t('permits.zones.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('permits.zones.title')}
          columns={columns}
          rows={list.data ?? []}
          rowKey={(zone) => zone.id}
          minWidth="48rem"
        />
      </ListStates>
    </>
  );
}
