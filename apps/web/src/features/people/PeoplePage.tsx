import { ARCHIVE_FILTERS, PERMISSIONS, type PersonView } from '@qhse/shared';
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
import { personPath, ROUTES } from '../../app/navigation';
import { usePermissions } from '../../lib/auth';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { ListStates } from '../access/ListStates';
import { listPeople, PEOPLE_PAGE_SIZE, type PeopleFilters, peopleKeys } from './api';

/** `/people`: the people assigned to the sites of the caller's scope. */
export default function PeoplePage() {
  const { t } = useTranslation();
  usePageTitle(t('people.title'));
  const can = usePermissions();
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState<PeopleFilters>({ status: 'active', search: '' });
  const list = useQuery({
    queryKey: peopleKeys.list(filters, page),
    queryFn: ({ signal }) => listPeople(filters, page, signal),
    placeholderData: keepPreviousData,
  });
  const filter = (change: Partial<PeopleFilters>) => {
    setFilters((before) => ({ ...before, ...change }));
    setPage(1);
  };

  const columns: DataTableColumn<PersonView>[] = [
    {
      key: 'number',
      header: t('people.columns.number'),
      className: 'font-mono whitespace-nowrap',
      cell: (item) => (
        <Link
          to={personPath(item.id)}
          className="inline-flex min-h-touch items-center font-semibold text-primary underline underline-offset-4"
        >
          {item.number}
        </Link>
      ),
    },
    {
      key: 'name',
      header: t('people.columns.name'),
      cell: (item) => (
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-medium">
            {t('people.fullName', { lastName: item.lastName, firstName: item.firstName })}
          </span>
          {item.archivedAt ? <Badge tone="neutral">{t('people.archivedBadge')}</Badge> : null}
        </span>
      ),
    },
    {
      key: 'employeeNumber',
      header: t('people.columns.employeeNumber'),
      className: 'font-mono',
      cell: (item) => item.employeeNumber ?? '—',
    },
    { key: 'site', header: t('people.columns.site'), cell: (item) => item.site.name },
    { key: 'employer', header: t('people.columns.employer'), cell: (item) => item.employer.name },
    {
      key: 'account',
      header: t('people.columns.account'),
      cell: (item) => (item.hasAccount ? t('people.yes') : t('people.no')),
    },
  ];

  return (
    <>
      <PageHeader
        title={t('people.title')}
        description={t('people.description')}
        actions={
          can(PERMISSIONS.PEOPLE_MANAGE, { anywhere: true }) ? (
            <Link to={ROUTES.personNew} className={buttonClasses()}>
              {t('people.create.open')}
            </Link>
          ) : undefined
        }
      />
      <SearchBar
        label={t('people.filters.search')}
        submitLabel={t('people.filters.submit')}
        onSearch={(search) => filter({ search })}
      >
        <SelectField
          size="md"
          label={t('people.filters.status')}
          value={filters.status}
          onChange={(event) => filter({ status: event.target.value as PeopleFilters['status'] })}
        >
          {ARCHIVE_FILTERS.map((status) => (
            <option key={status} value={status}>
              {t(`people.statuses.${status}`)}
            </option>
          ))}
        </SelectField>
      </SearchBar>
      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.items.length === 0}
        emptyTitle={t('people.emptyTitle')}
        emptyDescription={t('people.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('people.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(item) => item.id}
          minWidth="48rem"
        />
        <Pagination
          page={page}
          pageSize={PEOPLE_PAGE_SIZE}
          total={list.data?.total ?? 0}
          onChange={setPage}
        />
      </ListStates>
    </>
  );
}
