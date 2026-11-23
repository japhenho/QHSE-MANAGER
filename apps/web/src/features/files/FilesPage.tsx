import {
  FILE_MEDIA_TYPES,
  type FileView,
  formatDateTime,
  formatFileSize,
  PERMISSIONS,
} from '@qhse/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, PageHeader, Pagination } from '../../components/ui';
import { DownloadIcon } from '../../components/ui/icons';
import { deviceTimeZone, getCurrentLocale } from '../../i18n';
import { usePermissions } from '../../lib/auth';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { Notice } from '../account/PublicPage';
import { ListStates } from '../access/ListStates';
import { FILES_PAGE_SIZE, fileKeys, getFilePolicy, listFiles, requestDownloadLink } from './api';
import { describeFileError } from './errors';
import { FileUploader } from './FileUploader';

/** Navigates to a download link; replaced in tests. */
export const browser = {
  open(url: string): void {
    window.location.assign(url);
  },
};

export default function FilesPage() {
  const { t } = useTranslation();
  usePageTitle(t('files.title'));
  const can = usePermissions();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const locale = getCurrentLocale();
  // Files are not tied to a site yet: times are shown in the device's zone, stated above.
  const timeZone = deviceTimeZone();

  const files = useQuery({
    queryKey: fileKeys.list(page),
    queryFn: ({ signal }) => listFiles(page, signal),
    placeholderData: keepPreviousData,
  });
  const policy = useQuery({
    queryKey: fileKeys.policy,
    queryFn: ({ signal }) => getFilePolicy(signal),
    enabled: can(PERMISSIONS.FILE_UPLOAD),
    staleTime: 5 * 60_000,
  });
  const download = useMutation({
    mutationFn: (file: FileView) => requestDownloadLink(file.id),
    onSuccess: (link) => browser.open(link.url),
  });

  return (
    <>
      <PageHeader title={t('files.title')} description={t('files.description')} />

      {policy.data ? (
        <FileUploader
          policy={policy.data}
          onUploaded={() => {
            setPage(1);
            void queryClient.invalidateQueries({ queryKey: fileKeys.all });
          }}
        />
      ) : null}

      {download.isError ? (
        <div className="mb-4" role="alert">
          <Notice tone="danger">{describeFileError(download.error, t)}</Notice>
        </div>
      ) : null}

      <ListStates
        isPending={files.isPending}
        error={files.error}
        isEmpty={files.data?.items.length === 0}
        emptyTitle={t('files.emptyTitle')}
        emptyDescription={t('files.emptyBody')}
        onRetry={() => void files.refetch()}
      >
        <p className="mb-2 text-sm text-fg-muted">{t('files.timesShownIn', { zone: timeZone })}</p>
        <div className="overflow-x-auto rounded-card border border-line bg-surface">
          <table className="w-full min-w-[44rem] text-left text-sm">
            <thead className="border-b border-line tracking-wide text-fg-muted uppercase">
              <tr>
                {(
                  [
                    'files.columns.name',
                    'files.columns.type',
                    'files.columns.size',
                    'files.columns.uploadedBy',
                    'files.columns.uploadedAt',
                    'files.columns.actions',
                  ] as const
                ).map((key) => (
                  <th key={key} scope="col" className="px-3 py-3 font-semibold">
                    {t(key)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {files.data?.items.map((file) => (
                <tr key={file.id} className="border-b border-line align-top last:border-b-0">
                  <td className="px-3 py-2.5 break-all text-fg">
                    <p className="font-medium">{file.originalName}</p>
                    {file.scanStatus === 'NOT_SCANNED' ? (
                      <Badge tone="neutral">{t('files.notScanned')}</Badge>
                    ) : null}
                  </td>
                  <td className="px-3 py-2.5 text-fg">
                    {t(`files.types.${FILE_MEDIA_TYPES[file.mediaType]}`)}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap text-fg">
                    {formatFileSize(file.sizeBytes, locale)}
                  </td>
                  <td className="px-3 py-2.5 break-all text-fg">{file.uploadedBy.email}</td>
                  <td className="px-3 py-2.5 font-mono whitespace-nowrap text-fg">
                    <time dateTime={file.createdAt}>
                      {formatDateTime(file.createdAt, { locale, timeZone })}
                    </time>
                  </td>
                  <td className="px-3 py-2.5">
                    <Button
                      variant="secondary"
                      className="gap-2"
                      aria-label={t('files.downloadFile', { name: file.originalName })}
                      disabled={download.isPending && download.variables?.id === file.id}
                      onClick={() => download.mutate(file)}
                    >
                      <DownloadIcon className="h-5 w-5" />
                      {t('files.download')}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pagination
          page={page}
          pageSize={FILES_PAGE_SIZE}
          total={files.data?.total ?? 0}
          onChange={setPage}
        />
      </ListStates>
    </>
  );
}
