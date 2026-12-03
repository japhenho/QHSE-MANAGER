import {
  type DocumentVersionView,
  type DocumentView,
  FILE_MEDIA_TYPES,
  formatDateTime,
  formatFileSize,
  PERMISSIONS,
} from '@qhse/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { Badge, Button, buttonClasses, PageHeader, Pagination } from '../../components/ui';
import { DownloadIcon } from '../../components/ui/icons';
import { ROUTES } from '../../app/navigation';
import { deviceTimeZone, getCurrentLocale } from '../../i18n';
import { IdempotencyKeys } from '../../lib/api';
import { usePermissions } from '../../lib/auth';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { Notice } from '../account/PublicPage';
import { ListStates } from '../access/ListStates';
import {
  documentKeys,
  getDocument,
  listVersions,
  requestVersionLink,
  setDocumentArchived,
  VERSIONS_PAGE_SIZE,
} from './api';
import { describeDocumentError } from './errors';
import { PlaceLabel } from './PlaceLabel';
import { VersionUploader } from './VersionUploader';

/** Navigates to a download link; replaced in tests. */
export const browser = {
  open(url: string): void {
    window.location.assign(url);
  },
};

export default function DocumentDetailPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const document = useQuery({
    queryKey: documentKeys.detail(id),
    queryFn: ({ signal }) => getDocument(id, signal),
  });
  usePageTitle(
    document.data ? `${document.data.number} · ${document.data.title}` : t('documents.title'),
  );

  return (
    <ListStates
      isPending={document.isPending}
      error={document.error}
      isEmpty={false}
      emptyTitle=""
      onRetry={() => void document.refetch()}
    >
      {document.data ? (
        <DocumentDetail document={document.data} onReload={() => void document.refetch()} />
      ) : null}
    </ListStates>
  );
}

function DocumentDetail({ document, onReload }: { document: DocumentView; onReload: () => void }) {
  const { t } = useTranslation();
  const can = usePermissions();
  const queryClient = useQueryClient();
  const locale = getCurrentLocale();
  const [page, setPage] = useState(1);
  const [published, setPublished] = useState<number | null>(null);
  const [confirmingArchive, setConfirmingArchive] = useState(false);
  const keys = useRef(new IdempotencyKeys()).current;

  // Dates are shown where the document applies: the site's zone, else the device's.
  const timeZone = document.siteTimeZone ?? deviceTimeZone();
  const archived = document.archivedAt !== null;
  // The server decides whether this very document is within the user's scope.
  const canManage = can(PERMISSIONS.DOCUMENT_MANAGE, { anywhere: true });
  const date = (iso: string) => formatDateTime(iso, { locale, timeZone });

  const versions = useQuery({
    queryKey: documentKeys.versions(document.id, page),
    queryFn: ({ signal }) => listVersions(document.id, page, signal),
    placeholderData: keepPreviousData,
  });

  const download = useMutation({
    mutationFn: (version: DocumentVersionView) => requestVersionLink(document.id, version.id),
    onSuccess: (link) => browser.open(link.url),
  });

  const archive = useMutation({
    mutationFn: (toArchived: boolean) =>
      setDocumentArchived(
        document.id,
        toArchived,
        keys.keyFor([toArchived ? 'archive' : 'restore', document.id, document.version]),
      ),
    onSuccess: async (result) => {
      keys.reset();
      queryClient.setQueryData(documentKeys.detail(result.id), result);
      await queryClient.invalidateQueries({ queryKey: documentKeys.all });
      setConfirmingArchive(false);
    },
  });

  async function onPublished(version: DocumentVersionView) {
    setPublished(version.versionNumber);
    setPage(1);
    await queryClient.invalidateQueries({ queryKey: documentKeys.all });
  }

  const current = document.currentVersion;

  return (
    <>
      <PageHeader
        title={`${document.number} · ${document.title}`}
        actions={
          <Link to={ROUTES.documents} className={buttonClasses({ variant: 'secondary' })}>
            {t('documents.back')}
          </Link>
        }
      />

      <section className="mb-6 flex flex-col gap-3 rounded-card border border-line bg-surface p-4 sm:p-6">
        {archived ? (
          <p className="rounded-control border-2 border-info bg-info-surface px-3 py-2 text-info-fg">
            {t('documents.detail.archivedNotice')}
          </p>
        ) : null}
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
          <div>
            <dt className="text-sm font-semibold text-fg-muted">{t('documents.columns.number')}</dt>
            <dd className="font-mono text-fg">{document.number}</dd>
          </div>
          <div>
            <dt className="text-sm font-semibold text-fg-muted">{t('documents.columns.type')}</dt>
            <dd className="text-fg">{t(`documents.types.${document.type}`)}</dd>
          </div>
          <div>
            <dt className="text-sm font-semibold text-fg-muted">{t('documents.columns.place')}</dt>
            <dd className="text-fg">
              <PlaceLabel companyName={document.companyName} siteName={document.siteName} />
            </dd>
          </div>
          <div>
            <dt className="text-sm font-semibold text-fg-muted">
              {t('documents.columns.currentVersion')}
            </dt>
            <dd className="text-fg">
              {current
                ? t('documents.versionLabel', { number: current.versionNumber })
                : t('documents.detail.noVersionYet')}
            </dd>
          </div>
        </dl>
        <p className="text-sm text-fg-muted">
          {t('documents.detail.createdBy', {
            email: document.createdBy.email,
            date: date(document.createdAt),
          })}
          {' · '}
          {document.siteTimeZone
            ? t('documents.detail.timesInSite', { zone: timeZone })
            : t('documents.detail.timesInDevice', { zone: timeZone })}
        </p>
        {current ? (
          <div>
            <Button
              className="gap-2"
              disabled={download.isPending}
              onClick={() => download.mutate(current)}
            >
              <DownloadIcon className="h-5 w-5" />
              {t('documents.detail.downloadCurrent', { number: current.versionNumber })}
            </Button>
          </div>
        ) : null}

        <div role="alert">
          {download.error || archive.error ? (
            <Notice tone="danger">
              {describeDocumentError(download.error ?? archive.error, t)}
            </Notice>
          ) : null}
        </div>

        {canManage ? (
          <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
            {archived ? (
              <Button
                variant="secondary"
                loading={archive.isPending}
                onClick={() => archive.mutate(false)}
              >
                {t('documents.restore')}
              </Button>
            ) : confirmingArchive ? (
              <div
                role="group"
                aria-label={t('documents.archive')}
                className="flex flex-wrap items-center gap-2 rounded-control border-2 border-warning bg-warning-surface p-2 text-warning-fg"
              >
                <p className="px-1">{t('documents.archiveConfirm', { number: document.number })}</p>
                <Button
                  variant="secondary"
                  loading={archive.isPending}
                  onClick={() => archive.mutate(true)}
                >
                  {t('documents.archiveConfirmYes')}
                </Button>
                <Button variant="ghost" onClick={() => setConfirmingArchive(false)}>
                  {t('documents.cancel')}
                </Button>
              </div>
            ) : (
              <Button variant="ghost" onClick={() => setConfirmingArchive(true)}>
                {t('documents.archive')}
              </Button>
            )}
          </div>
        ) : null}
      </section>

      <div role="status">
        {published !== null ? (
          <div className="mb-4">
            <Notice tone="success">{t('documents.upload.done', { number: published })}</Notice>
          </div>
        ) : null}
      </div>

      {canManage && !archived ? (
        <VersionUploader
          document={document}
          onPublished={(version) => void onPublished(version)}
          onReload={onReload}
        />
      ) : null}

      <h2 className="mb-3 text-lg font-semibold text-fg">{t('documents.versions.title')}</h2>
      <ListStates
        isPending={versions.isPending}
        error={versions.error}
        isEmpty={versions.data?.items.length === 0}
        emptyTitle={t('documents.versions.emptyTitle')}
        emptyDescription={t('documents.versions.emptyBody')}
        onRetry={() => void versions.refetch()}
      >
        <div className="overflow-x-auto rounded-card border border-line bg-surface">
          <table className="w-full min-w-[48rem] text-left text-sm">
            <thead className="border-b border-line tracking-wide text-fg-muted uppercase">
              <tr>
                {(
                  [
                    'documents.versions.columns.version',
                    'documents.versions.columns.publishedAt',
                    'documents.versions.columns.publishedBy',
                    'documents.versions.columns.note',
                    'documents.versions.columns.file',
                    'documents.versions.columns.actions',
                  ] as const
                ).map((key) => (
                  <th key={key} scope="col" className="px-3 py-3 font-semibold">
                    {t(key)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {versions.data?.items.map((version) => (
                <tr key={version.id} className="border-b border-line align-top last:border-b-0">
                  <td className="px-3 py-2.5 whitespace-nowrap text-fg">
                    <p className="font-semibold">
                      {t('documents.versionLabel', { number: version.versionNumber })}
                    </p>
                    {version.isCurrent ? (
                      <Badge tone="success">{t('documents.versions.current')}</Badge>
                    ) : null}
                  </td>
                  <td className="px-3 py-2.5 font-mono whitespace-nowrap text-fg">
                    <time dateTime={version.createdAt}>{date(version.createdAt)}</time>
                  </td>
                  <td className="px-3 py-2.5 break-all text-fg">{version.createdBy.email}</td>
                  <td className="px-3 py-2.5 break-words text-fg">{version.changeNote ?? '—'}</td>
                  <td className="px-3 py-2.5 text-fg">
                    <p className="break-all">{version.file.originalName}</p>
                    <p className="whitespace-nowrap text-fg-muted">
                      {t(`files.types.${FILE_MEDIA_TYPES[version.file.mediaType]}`)} ·{' '}
                      {formatFileSize(version.file.sizeBytes, locale)}
                    </p>
                  </td>
                  <td className="px-3 py-2.5">
                    <Button
                      variant="secondary"
                      className="gap-2"
                      aria-label={t('documents.versions.downloadVersion', {
                        number: version.versionNumber,
                      })}
                      disabled={download.isPending && download.variables?.id === version.id}
                      onClick={() => download.mutate(version)}
                    >
                      <DownloadIcon className="h-5 w-5" />
                      {t('documents.versions.download')}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pagination
          page={page}
          pageSize={VERSIONS_PAGE_SIZE}
          total={versions.data?.total ?? 0}
          onChange={setPage}
        />
      </ListStates>
    </>
  );
}
