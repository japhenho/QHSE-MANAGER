import { formatDateTime } from '@qhse/shared';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { DataTable, PageHeader } from '../../components/ui';
import { documentPath } from '../../app/navigation';
import { deviceTimeZone, getCurrentLocale } from '../../i18n';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { ListStates } from '../access/ListStates';
import { documentKeys, getReadingList } from './api';

/** `/documents/reading`: published versions distributed to the user, not yet read. */
export default function DocumentReadingPage() {
  const { t } = useTranslation();
  usePageTitle(t('documents.reading.title'));
  const locale = getCurrentLocale();
  const list = useQuery({
    queryKey: documentKeys.readingList,
    queryFn: ({ signal }) => getReadingList(signal),
  });

  return (
    <>
      <PageHeader
        title={t('documents.reading.title')}
        description={t('documents.reading.description')}
      />
      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.length === 0}
        emptyTitle={t('documents.reading.emptyTitle')}
        emptyDescription={t('documents.reading.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('documents.reading.title')}
          rows={list.data ?? []}
          rowKey={(item) => item.versionId}
          minWidth="36rem"
          columns={[
            {
              key: 'number',
              header: t('documents.reading.columns.number'),
              className: 'font-mono whitespace-nowrap',
              cell: (item) => item.number,
            },
            {
              key: 'title',
              header: t('documents.reading.columns.title'),
              cell: (item) => (
                <Link
                  to={documentPath(item.documentId)}
                  className="inline-flex min-h-touch items-center font-semibold break-words text-primary underline underline-offset-4"
                >
                  {item.title}
                </Link>
              ),
            },
            {
              key: 'version',
              header: t('documents.reading.columns.version'),
              cell: (item) => t('documents.versionLabel', { number: item.versionNumber }),
            },
            {
              key: 'publishedAt',
              header: t('documents.reading.columns.publishedAt'),
              className: 'font-mono whitespace-nowrap',
              cell: (item) =>
                formatDateTime(item.publishedAt, { locale, timeZone: deviceTimeZone() }),
            },
          ]}
        />
      </ListStates>
    </>
  );
}
