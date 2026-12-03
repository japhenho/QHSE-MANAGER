import { DOCUMENT_TYPES, type DocumentView, PERMISSIONS } from '@qhse/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { type FormEvent, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Badge, Button, buttonClasses, PageHeader, Pagination } from '../../components/ui';
import { documentPath, ROUTES } from '../../app/navigation';
import { usePermissions } from '../../lib/auth';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { ListStates } from '../access/ListStates';
import { DOCUMENTS_PAGE_SIZE, documentKeys, type DocumentListParams, listDocuments } from './api';
import { PlaceLabel } from './PlaceLabel';

const FIELD_CLASSES =
  'min-h-touch w-full rounded-control border-2 border-line-strong bg-surface-sunken px-3 text-base text-fg';

export default function DocumentsPage() {
  const { t } = useTranslation();
  usePageTitle(t('documents.title'));
  const can = usePermissions();
  const formId = useId();
  const [searchInput, setSearchInput] = useState('');
  const [params, setParams] = useState<DocumentListParams>({
    page: 1,
    search: '',
    type: '',
    status: 'active',
  });

  const list = useQuery({
    queryKey: documentKeys.list(params),
    queryFn: ({ signal }) => listDocuments(params, signal),
    placeholderData: keepPreviousData,
  });

  function onSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setParams({ ...params, page: 1, search: searchInput.trim() });
  }

  return (
    <>
      <PageHeader
        title={t('documents.title')}
        description={t('documents.description')}
        actions={
          // The server decides on which company or site the user may create one.
          can(PERMISSIONS.DOCUMENT_MANAGE, { anywhere: true }) ? (
            <Link to={ROUTES.documentNew} className={buttonClasses()}>
              {t('documents.create')}
            </Link>
          ) : null
        }
      />

      <form
        onSubmit={onSearch}
        role="search"
        className="mb-4 grid gap-3 rounded-card border border-line bg-surface p-4 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_auto] lg:items-end"
      >
        <div className="flex flex-col gap-1">
          <label htmlFor={`${formId}-search`} className="text-sm font-semibold text-fg">
            {t('documents.filters.search')}
          </label>
          <input
            id={`${formId}-search`}
            type="search"
            className={FIELD_CLASSES}
            maxLength={100}
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={`${formId}-type`} className="text-sm font-semibold text-fg">
            {t('documents.filters.type')}
          </label>
          <select
            id={`${formId}-type`}
            className={FIELD_CLASSES}
            value={params.type}
            onChange={(event) =>
              setParams({
                ...params,
                page: 1,
                type: event.target.value as DocumentListParams['type'],
              })
            }
          >
            <option value="">{t('documents.filters.allTypes')}</option>
            {DOCUMENT_TYPES.map((type) => (
              <option key={type} value={type}>
                {t(`documents.types.${type}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={`${formId}-status`} className="text-sm font-semibold text-fg">
            {t('documents.filters.status')}
          </label>
          <select
            id={`${formId}-status`}
            className={FIELD_CLASSES}
            value={params.status}
            onChange={(event) =>
              setParams({
                ...params,
                page: 1,
                status: event.target.value as DocumentListParams['status'],
              })
            }
          >
            <option value="active">{t('documents.filters.active')}</option>
            <option value="archived">{t('documents.filters.archived')}</option>
            <option value="all">{t('documents.filters.all')}</option>
          </select>
        </div>
        <Button type="submit" variant="secondary">
          {t('documents.filters.submit')}
        </Button>
      </form>

      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.items.length === 0}
        emptyTitle={t('documents.emptyTitle')}
        emptyDescription={t('documents.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <div className="overflow-x-auto rounded-card border border-line bg-surface">
          <table className="w-full min-w-[44rem] text-left">
            <thead className="border-b border-line text-sm tracking-wide text-fg-muted uppercase">
              <tr>
                {(
                  [
                    'documents.columns.number',
                    'documents.columns.title',
                    'documents.columns.type',
                    'documents.columns.place',
                    'documents.columns.currentVersion',
                    'documents.columns.status',
                  ] as const
                ).map((key) => (
                  <th key={key} scope="col" className="px-4 py-3 font-semibold">
                    {t(key)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {list.data?.items.map((document) => (
                <DocumentRow key={document.id} document={document} />
              ))}
            </tbody>
          </table>
        </div>
        <Pagination
          page={params.page}
          pageSize={DOCUMENTS_PAGE_SIZE}
          total={list.data?.total ?? 0}
          onChange={(page) => setParams({ ...params, page })}
        />
      </ListStates>
    </>
  );
}

function DocumentRow({ document }: { document: DocumentView }) {
  const { t } = useTranslation();
  return (
    <tr className="border-b border-line align-middle last:border-b-0">
      <td className="px-4 py-2 font-mono whitespace-nowrap text-fg">{document.number}</td>
      <td className="px-4 py-2">
        <Link
          to={documentPath(document.id)}
          className="inline-flex min-h-touch items-center font-semibold break-words text-primary underline underline-offset-4"
        >
          {document.title}
        </Link>
      </td>
      <td className="px-4 py-2 text-fg">{t(`documents.types.${document.type}`)}</td>
      <td className="px-4 py-2 text-fg">
        <PlaceLabel companyName={document.companyName} siteName={document.siteName} />
      </td>
      <td className="px-4 py-2 text-fg">
        {document.currentVersion
          ? t('documents.versionLabel', { number: document.currentVersion.versionNumber })
          : t('documents.noVersion')}
      </td>
      <td className="px-4 py-2">
        {document.archivedAt ? (
          <Badge tone="neutral">{t('documents.statusArchived')}</Badge>
        ) : (
          <Badge tone="success">{t('documents.statusActive')}</Badge>
        )}
      </td>
    </tr>
  );
}
