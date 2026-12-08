import {
  emptyPermitTypeDefinition,
  formatDateTime,
  type LocalizedLabels,
  PERMISSIONS,
  PERMIT_TYPE_STATUSES,
  type PermitTypeSite,
  type PermitTypeSummary,
  permitTypeCodeSchema,
  SUPPORTED_LOCALES,
} from '@qhse/shared';
import type { TFunction } from 'i18next';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import {
  Button,
  DataTable,
  type DataTableColumn,
  Dialog,
  Notice,
  PageHeader,
  Pagination,
  SearchBar,
  SelectField,
  TextField,
} from '../../components/ui';
import { permitTypePath, permitTypeVersionPath } from '../../app/navigation';
import { deviceTimeZone, getCurrentLocale } from '../../i18n';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { usePermissions } from '../../lib/auth';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { ListStates } from '../access/ListStates';
import {
  createPermitType,
  getPlaces,
  listPermitTypes,
  PERMIT_TYPE_PAGE_SIZE,
  type PermitTypeFilters,
  permitTypeKeys,
} from './api';
import { describePermitTypeError } from './errors';

export const TITLE_MAX_LENGTH = 120;

/** Where a type applies, in words. */
export function placeName(site: PermitTypeSite | null, t: TFunction) {
  return site
    ? t('permitTypes.place.site', { company: site.companyName, site: site.name })
    : t('permitTypes.place.tenant');
}

/** Zone the dates of a type are shown in: its site's, or the device's for the tenant's. */
export function zoneOf(type: { site: { timeZone: string } | null }): string {
  return type.site?.timeZone ?? deviceTimeZone();
}

/** `/permit-types`: the permit types of the caller's scope, with their version in use. */
export default function PermitTypesPage() {
  const { t } = useTranslation();
  usePageTitle(t('permitTypes.title'));
  const can = usePermissions();
  const locale = getCurrentLocale();
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState<PermitTypeFilters>({ status: 'ACTIVE', search: '' });
  const [creating, setCreating] = useState(false);
  const list = useQuery({
    queryKey: permitTypeKeys.list(filters, page),
    queryFn: ({ signal }) => listPermitTypes(filters, page, signal),
    placeholderData: keepPreviousData,
  });
  const mayManage = can(PERMISSIONS.PERMIT_TYPE_MANAGE, { anywhere: true });
  const places = useQuery({
    queryKey: permitTypeKeys.places,
    queryFn: ({ signal }) => getPlaces(signal),
    enabled: mayManage,
  });
  const canCreate = Boolean(places.data && (places.data.tenant || places.data.sites.length > 0));
  const filter = (change: Partial<PermitTypeFilters>) => {
    setFilters((before) => ({ ...before, ...change }));
    setPage(1);
  };

  const columns: DataTableColumn<PermitTypeSummary>[] = [
    {
      key: 'code',
      header: t('permitTypes.columns.code'),
      className: 'font-mono whitespace-nowrap',
      cell: (item) => (
        <Link
          to={permitTypePath(item.id)}
          className="inline-flex min-h-touch items-center font-semibold text-primary underline underline-offset-4"
        >
          {item.code}
        </Link>
      ),
    },
    {
      key: 'title',
      header: t('permitTypes.columns.title'),
      cell: (item) => item.title[locale],
    },
    {
      key: 'place',
      header: t('permitTypes.columns.place'),
      cell: (item) => placeName(item.site, t),
    },
    {
      key: 'published',
      header: t('permitTypes.columns.published'),
      cell: (item) =>
        item.published
          ? t('permitTypes.versionSince', {
              number: item.published.number,
              date: formatDateTime(item.published.publishedAt, {
                locale,
                timeZone: zoneOf(item),
              }),
            })
          : t('permitTypes.nonePublished'),
    },
    {
      key: 'draft',
      header: t('permitTypes.columns.draft'),
      cell: (item) =>
        item.draft ? (
          <Link
            to={permitTypeVersionPath(item.id, item.draft.id)}
            className="inline-flex min-h-touch items-center text-primary underline underline-offset-4"
          >
            {t('permitTypes.versionNumber', { number: item.draft.number })}
          </Link>
        ) : (
          '—'
        ),
    },
  ];

  return (
    <>
      <PageHeader
        title={t('permitTypes.title')}
        description={t('permitTypes.description')}
        actions={
          canCreate ? (
            <Button onClick={() => setCreating(true)}>{t('permitTypes.create.open')}</Button>
          ) : undefined
        }
      />
      <SearchBar
        label={t('permitTypes.filters.search')}
        submitLabel={t('permitTypes.filters.submit')}
        onSearch={(search) => filter({ search })}
      >
        <SelectField
          size="md"
          label={t('permitTypes.filters.status')}
          value={filters.status}
          onChange={(event) =>
            filter({ status: event.target.value as PermitTypeFilters['status'] })
          }
        >
          {PERMIT_TYPE_STATUSES.map((status) => (
            <option key={status} value={status}>
              {t(`permitTypes.statuses.${status}`)}
            </option>
          ))}
        </SelectField>
      </SearchBar>
      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.items.length === 0}
        emptyTitle={t('permitTypes.emptyTitle')}
        emptyDescription={t('permitTypes.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('permitTypes.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(item) => item.id}
          minWidth="48rem"
        />
        <Pagination
          page={page}
          pageSize={PERMIT_TYPE_PAGE_SIZE}
          total={list.data?.total ?? 0}
          onChange={setPage}
        />
      </ListStates>
      {creating && places.data ? (
        <CreateDialog
          tenant={places.data.tenant}
          sites={places.data.sites}
          onClose={() => setCreating(false)}
        />
      ) : null}
    </>
  );
}

const TENANT = 'tenant';

const emptyLabels = (): LocalizedLabels =>
  Object.fromEntries(SUPPORTED_LOCALES.map((locale) => [locale, ''])) as LocalizedLabels;

/** Creates a type of a place, with a code and a title in every language, as a first draft. */
function CreateDialog({
  tenant,
  sites,
  onClose,
}: {
  tenant: boolean;
  sites: PermitTypeSite[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const keys = useRef(new IdempotencyKeys()).current;
  const clientId = useRef(newClientId()).current;
  const stepId = useRef(newClientId()).current;
  const [place, setPlace] = useState(tenant ? TENANT : (sites[0]?.id ?? ''));
  const [code, setCode] = useState('');
  const [title, setTitle] = useState(emptyLabels);
  const [showErrors, setShowErrors] = useState(false);
  const missing = SUPPORTED_LOCALES.filter((locale) => !title[locale].trim());
  const parsedCode = permitTypeCodeSchema.safeParse(code);
  const create = useMutation({
    mutationFn: () => {
      const body = {
        id: clientId,
        ...(place === TENANT ? {} : { siteId: place }),
        code: parsedCode.success ? parsedCode.data : code,
        title: Object.fromEntries(
          SUPPORTED_LOCALES.map((locale) => [locale, title[locale].trim()]),
        ) as LocalizedLabels,
        definition: emptyPermitTypeDefinition(stepId),
      };
      return createPermitType(body, keys.keyFor(['create', body]));
    },
    onSuccess: (type) => {
      const draft = type.versions[0];
      void navigate(draft ? permitTypeVersionPath(type.id, draft.id) : permitTypePath(type.id));
    },
  });
  return (
    <Dialog
      open
      title={t('permitTypes.create.title')}
      description={t('permitTypes.create.description')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={create.isPending}>
            {t('permitTypes.cancel')}
          </Button>
          <Button
            loading={create.isPending}
            onClick={() => {
              if (missing.length > 0 || !parsedCode.success) {
                setShowErrors(true);
                return;
              }
              create.mutate();
            }}
          >
            {t('permitTypes.create.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <SelectField
          label={t('permitTypes.create.place')}
          hint={t('permitTypes.create.placeHint')}
          value={place}
          disabled={create.isPending}
          onChange={(event) => setPlace(event.target.value)}
        >
          {tenant ? <option value={TENANT}>{t('permitTypes.place.tenant')}</option> : null}
          {sites.map((site) => (
            <option key={site.id} value={site.id}>
              {placeName(site, t)}
            </option>
          ))}
        </SelectField>
        <TextField
          label={t('permitTypes.fields.code')}
          hint={t('permitTypes.fields.codeHint')}
          value={code}
          maxLength={32}
          disabled={create.isPending}
          error={
            showErrors && !parsedCode.success ? t('permitTypes.fields.codeInvalid') : undefined
          }
          onChange={(event) => setCode(event.target.value)}
        />
        {SUPPORTED_LOCALES.map((locale) => (
          <TextField
            key={locale}
            label={t('permitTypes.fields.titleIn', {
              language: t(`permitTypes.languages.${locale}`),
            })}
            value={title[locale]}
            maxLength={TITLE_MAX_LENGTH}
            disabled={create.isPending}
            error={
              showErrors && missing.includes(locale)
                ? t('permitTypes.fields.titleMissing')
                : undefined
            }
            onChange={(event) =>
              setTitle((before) => ({ ...before, [locale]: event.target.value }))
            }
          />
        ))}
        <div role="alert">
          {create.error ? (
            <Notice tone="danger">{describePermitTypeError(create.error, t)}</Notice>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
