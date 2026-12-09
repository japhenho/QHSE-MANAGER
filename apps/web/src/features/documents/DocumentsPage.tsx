import { DOCUMENT_TYPES, type DocumentView, PERMISSIONS } from '@qhse/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  Badge,
  buttonClasses,
  DataTable,
  type DataTableColumn,
  PageHeader,
  Pagination,
  SearchBar,
  SelectField,
} from '../../components/ui';
import { documentPath, ROUTES } from '../../app/navigation';
import { usePermissions } from '../../lib/auth';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { ListStates } from '../access/ListStates';
import { DOCUMENTS_PAGE_SIZE, documentKeys, type DocumentListParams, listDocuments } from './api';
import { PlaceLabel } from './PlaceLabel';

export default function DocumentsPage() {
  const { t } = useTranslation();
  usePageTitle(t('documents.title'));
  const can = usePermissions();
  const [params, setParams] = useState<DocumentListParams>({
    page: 1,
    search: '',
    type: '',
    status: 'active',
    workflow: 'all',
    review: 'all',
  });
  // The server narrows "in progress" to the documents whose circuit the user may follow.
  const followsCircuits =
    can(PERMISSIONS.DOCUMENT_MANAGE, { anywhere: true }) ||
    can(PERMISSIONS.DOCUMENT_APPROVE, { anywhere: true });

  const list = useQuery({
    queryKey: documentKeys.list(params),
    queryFn: ({ signal }) => listDocuments(params, signal),
    placeholderData: keepPreviousData,
  });

  const columns: DataTableColumn<DocumentView>[] = [
    {
      key: 'number',
      header: t('documents.columns.number'),
      className: 'font-mono whitespace-nowrap',
      cell: (document) => document.number,
    },
    {
      key: 'title',
      header: t('documents.columns.title'),
      cell: (document) => (
        <Link
          to={documentPath(document.id)}
          className="inline-flex min-h-touch items-center font-semibold break-words text-primary underline underline-offset-4"
        >
          {document.title}
        </Link>
      ),
    },
    {
      key: 'type',
      header: t('documents.columns.type'),
      cell: (document) => t(`documents.types.${document.type}`),
    },
    {
      key: 'place',
      header: t('documents.columns.place'),
      cell: (document) => (
        <PlaceLabel companyName={document.companyName} siteName={document.siteName} />
      ),
    },
    {
      key: 'currentVersion',
      header: t('documents.columns.currentVersion'),
      cell: (document) =>
        document.currentVersion
          ? t('documents.versionLabel', { number: document.currentVersion.versionNumber })
          : t('documents.noVersion'),
    },
    {
      key: 'status',
      header: t('documents.columns.status'),
      cell: (document) => (
        <div className="flex flex-wrap gap-1">
          {document.archivedAt ? (
            <Badge tone="neutral">{t('documents.statusArchived')}</Badge>
          ) : (
            <Badge tone="success">{t('documents.statusActive')}</Badge>
          )}
          {document.workingVersion ? (
            <Badge tone="info">
              {t('documents.inProgress', { number: document.workingVersion.versionNumber })}
            </Badge>
          ) : null}
          {document.reviewDue ? <Badge tone="warning">{t('documents.reviewDue')}</Badge> : null}
        </div>
      ),
    },
  ];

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

      <SearchBar
        label={t('documents.filters.search')}
        submitLabel={t('documents.filters.submit')}
        onSearch={(search) => setParams({ ...params, page: 1, search })}
      >
        <SelectField
          size="md"
          label={t('documents.filters.type')}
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
        </SelectField>
        <SelectField
          size="md"
          label={t('documents.filters.status')}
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
        </SelectField>
        {followsCircuits ? (
          <SelectField
            size="md"
            label={t('documents.filters.workflow')}
            value={params.workflow}
            onChange={(event) =>
              setParams({
                ...params,
                page: 1,
                workflow: event.target.value as DocumentListParams['workflow'],
              })
            }
          >
            <option value="all">{t('documents.filters.workflowAll')}</option>
            <option value="in_progress">{t('documents.filters.workflowInProgress')}</option>
          </SelectField>
        ) : null}
        <SelectField
          size="md"
          label={t('documents.filters.review')}
          value={params.review}
          onChange={(event) =>
            setParams({
              ...params,
              page: 1,
              review: event.target.value as DocumentListParams['review'],
            })
          }
        >
          <option value="all">{t('documents.filters.reviewAll')}</option>
          <option value="due">{t('documents.filters.reviewDue')}</option>
        </SelectField>
      </SearchBar>

      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.items.length === 0}
        emptyTitle={t('documents.emptyTitle')}
        emptyDescription={t('documents.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('documents.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(document) => document.id}
          minWidth="44rem"
        />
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
