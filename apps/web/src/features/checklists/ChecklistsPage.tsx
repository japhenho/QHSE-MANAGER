import {
  CHECKLIST_STATUSES,
  type ChecklistLabels,
  type ChecklistSite,
  type ChecklistSummary,
  formatDateTime,
  type Locale,
  PERMISSIONS,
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
import { checklistPath, checklistVersionPath } from '../../app/navigation';
import { deviceTimeZone, getCurrentLocale } from '../../i18n';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { usePermissions } from '../../lib/auth';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { ListStates } from '../access/ListStates';
import {
  CHECKLIST_PAGE_SIZE,
  type ChecklistFilters,
  checklistKeys,
  createChecklist,
  getPlaces,
  listChecklists,
} from './api';
import { describeChecklistError } from './errors';

export const TITLE_MAX_LENGTH = 120;

/** Where a template applies, in words. */
export function placeName(site: ChecklistSite | null, t: TFunction) {
  return site
    ? t('checklists.place.site', { company: site.companyName, site: site.name })
    : t('checklists.place.tenant');
}

/** A label in the reader's language, or in another one when it is still empty. */
export function textIn(labels: ChecklistLabels, locale: Locale, fallback: string): string {
  const own = labels[locale].trim();
  if (own) return own;
  return Object.values(labels).find((value) => value.trim() !== '') ?? fallback;
}

/** `/checklists`: the templates of the caller's scope, with their version in use. */
export default function ChecklistsPage() {
  const { t } = useTranslation();
  usePageTitle(t('checklists.title'));
  const can = usePermissions();
  const locale = getCurrentLocale();
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState<ChecklistFilters>({ status: 'ACTIVE', search: '' });
  const [creating, setCreating] = useState(false);
  const list = useQuery({
    queryKey: checklistKeys.list(filters, page),
    queryFn: ({ signal }) => listChecklists(filters, page, signal),
    placeholderData: keepPreviousData,
  });
  const mayManage = can(PERMISSIONS.CHECKLIST_MANAGE, { anywhere: true });
  const places = useQuery({
    queryKey: checklistKeys.places,
    queryFn: ({ signal }) => getPlaces(signal),
    enabled: mayManage,
  });
  const canCreate = Boolean(places.data && (places.data.tenant || places.data.sites.length > 0));
  const filter = (change: Partial<ChecklistFilters>) => {
    setFilters((before) => ({ ...before, ...change }));
    setPage(1);
  };

  const columns: DataTableColumn<ChecklistSummary>[] = [
    {
      key: 'number',
      header: t('checklists.columns.number'),
      className: 'font-mono whitespace-nowrap',
      cell: (item) => (
        <Link
          to={checklistPath(item.id)}
          className="inline-flex min-h-touch items-center font-semibold text-primary underline underline-offset-4"
        >
          {item.number}
        </Link>
      ),
    },
    {
      key: 'title',
      header: t('checklists.columns.title'),
      cell: (item) => textIn(item.title, locale, '—'),
    },
    {
      key: 'place',
      header: t('checklists.columns.place'),
      cell: (item) => placeName(item.site, t),
    },
    {
      key: 'published',
      header: t('checklists.columns.published'),
      cell: (item) =>
        item.published
          ? t('checklists.versionSince', {
              number: item.published.number,
              count: item.published.points,
              date: formatDateTime(item.published.publishedAt, {
                locale,
                timeZone: item.site?.timeZone ?? deviceTimeZone(),
              }),
            })
          : t('checklists.nonePublished'),
    },
    {
      key: 'draft',
      header: t('checklists.columns.draft'),
      cell: (item) =>
        item.draft ? (
          <Link
            to={checklistVersionPath(item.id, item.draft.id)}
            className="inline-flex min-h-touch items-center text-primary underline underline-offset-4"
          >
            {t('checklists.versionNumber', { number: item.draft.number })}
          </Link>
        ) : (
          '—'
        ),
    },
  ];

  return (
    <>
      <PageHeader
        title={t('checklists.title')}
        description={t('checklists.description')}
        actions={
          canCreate ? (
            <Button onClick={() => setCreating(true)}>{t('checklists.create.open')}</Button>
          ) : undefined
        }
      />
      <SearchBar
        label={t('checklists.filters.search')}
        submitLabel={t('checklists.filters.submit')}
        onSearch={(search) => filter({ search })}
      >
        <SelectField
          size="md"
          label={t('checklists.filters.status')}
          value={filters.status}
          onChange={(event) => filter({ status: event.target.value as ChecklistFilters['status'] })}
        >
          {CHECKLIST_STATUSES.map((status) => (
            <option key={status} value={status}>
              {t(`checklists.statuses.${status}`)}
            </option>
          ))}
        </SelectField>
      </SearchBar>
      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.items.length === 0}
        emptyTitle={t('checklists.emptyTitle')}
        emptyDescription={t('checklists.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('checklists.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(item) => item.id}
          minWidth="48rem"
        />
        <Pagination
          page={page}
          pageSize={CHECKLIST_PAGE_SIZE}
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

export const emptyLabels = (): ChecklistLabels =>
  Object.fromEntries(SUPPORTED_LOCALES.map((locale) => [locale, ''])) as ChecklistLabels;

/** Creates a template of a place, titled in every language, as an empty draft. */
function CreateDialog({
  tenant,
  sites,
  onClose,
}: {
  tenant: boolean;
  sites: ChecklistSite[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const keys = useRef(new IdempotencyKeys()).current;
  const clientId = useRef(newClientId()).current;
  const [place, setPlace] = useState(tenant ? TENANT : (sites[0]?.id ?? ''));
  const [title, setTitle] = useState(emptyLabels);
  const [showErrors, setShowErrors] = useState(false);
  const missing = SUPPORTED_LOCALES.filter((locale) => !title[locale].trim());
  const create = useMutation({
    mutationFn: () => {
      const body = {
        id: clientId,
        ...(place === TENANT ? {} : { siteId: place }),
        title: Object.fromEntries(
          SUPPORTED_LOCALES.map((locale) => [locale, title[locale].trim()]),
        ) as ChecklistLabels,
        definition: { sections: [] },
      };
      return createChecklist(body, keys.keyFor(['create', body]));
    },
    onSuccess: (checklist) => {
      const draft = checklist.versions[0];
      void navigate(
        draft ? checklistVersionPath(checklist.id, draft.id) : checklistPath(checklist.id),
      );
    },
  });
  return (
    <Dialog
      open
      title={t('checklists.create.title')}
      description={t('checklists.create.description')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={create.isPending}>
            {t('checklists.cancel')}
          </Button>
          <Button
            loading={create.isPending}
            onClick={() => {
              if (missing.length > 0) {
                setShowErrors(true);
                return;
              }
              create.mutate();
            }}
          >
            {t('checklists.create.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <SelectField
          label={t('checklists.create.place')}
          value={place}
          disabled={create.isPending}
          onChange={(event) => setPlace(event.target.value)}
        >
          {tenant ? <option value={TENANT}>{t('checklists.place.tenant')}</option> : null}
          {sites.map((site) => (
            <option key={site.id} value={site.id}>
              {placeName(site, t)}
            </option>
          ))}
        </SelectField>
        {SUPPORTED_LOCALES.map((locale) => (
          <TextField
            key={locale}
            label={t('checklists.fields.titleIn', {
              language: t(`checklists.languages.${locale}`),
            })}
            value={title[locale]}
            maxLength={TITLE_MAX_LENGTH}
            disabled={create.isPending}
            error={
              showErrors && missing.includes(locale)
                ? t('checklists.fields.titleMissing')
                : undefined
            }
            onChange={(event) =>
              setTitle((before) => ({ ...before, [locale]: event.target.value }))
            }
          />
        ))}
        <div role="alert">
          {create.error ? (
            <Notice tone="danger">{describeChecklistError(create.error, t)}</Notice>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
