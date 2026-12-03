import { PERMISSIONS, type SiteView } from '@qhse/shared';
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
import { getCurrentLocale } from '../../i18n';
import { usePermissions } from '../../lib/auth';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { ListStates } from '../access/ListStates';
import { listEntities, listOptions, type ListParams, organizationKeys, ORG_PAGE_SIZE } from './api';
import { detailPath, ENTITIES, type EntityKind, type EntityView } from './entities';
import { OrganizationTabs } from './OrganizationTabs';

const PARENT_KIND: Record<EntityKind, EntityKind | undefined> = {
  companies: undefined,
  sites: 'companies',
  departments: 'sites',
};

type Column = 'code' | 'name' | 'company' | 'site' | 'country' | 'timeZone' | 'currency' | 'status';
const COLUMNS: Record<EntityKind, readonly Column[]> = {
  companies: ['code', 'name', 'status'],
  sites: ['code', 'name', 'company', 'country', 'timeZone', 'currency', 'status'],
  departments: ['name', 'site', 'status'],
};

export function OrganizationListPage({ kind }: { kind: EntityKind }) {
  const { t } = useTranslation();
  usePageTitle(`${t('organization.title')} · ${t(`organization.${kind}.tab`)}`);
  const can = usePermissions();
  const config = ENTITIES[kind];
  const parentKind = PARENT_KIND[kind];

  const [params, setParams] = useState<ListParams>({
    page: 1,
    search: '',
    status: 'active',
    sort: 'name',
    order: 'asc',
    parentId: '',
  });

  const list = useQuery({
    queryKey: organizationKeys.list(kind, params),
    queryFn: ({ signal }) => listEntities(kind, params, signal),
    placeholderData: keepPreviousData,
  });
  const parents = useQuery({
    queryKey: [...organizationKeys.all(parentKind ?? kind), 'options'],
    queryFn: ({ signal }) => listOptions(parentKind ?? kind, signal),
    enabled: parentKind !== undefined,
  });

  const regionNames = new Intl.DisplayNames([getCurrentLocale()], { type: 'region' });

  function toggleSort(column: 'name' | 'code') {
    setParams({
      ...params,
      page: 1,
      sort: column,
      order: params.sort === column && params.order === 'asc' ? 'desc' : 'asc',
    });
  }

  function cell(column: Column, entity: EntityView) {
    const site = entity as SiteView;
    switch (column) {
      case 'code':
        return <span className="font-mono">{site.code}</span>;
      case 'name':
        return (
          <Link
            to={detailPath(kind, entity.id)}
            className="inline-flex min-h-touch items-center font-semibold text-primary underline underline-offset-4"
          >
            {entity.name}
          </Link>
        );
      case 'company':
        return site.companyName;
      case 'site':
        return (entity as { siteName?: string }).siteName;
      case 'country':
        return regionNames.of(site.countryCode) ?? site.countryCode;
      case 'timeZone':
        return <span className="font-mono text-sm">{site.timeZone}</span>;
      case 'currency':
        return <span className="font-mono">{site.currencyCode}</span>;
      case 'status':
        return entity.archivedAt ? (
          <Badge tone="neutral">{t('organization.statusArchived')}</Badge>
        ) : (
          <Badge tone="success">{t('organization.statusActive')}</Badge>
        );
    }
  }

  const columns: DataTableColumn<EntityView, Column>[] = COLUMNS[kind].map((column) => ({
    key: column,
    header: t(`organization.fields.${column}`),
    cell: (entity) => cell(column, entity),
    sortable: (config.sortable as readonly string[]).includes(column),
  }));

  return (
    <>
      <PageHeader
        title={t('organization.title')}
        description={t('organization.description')}
        actions={
          // Creating a company needs the right for the whole tenant; a site or a
          // department can be created by someone managing a narrower scope.
          can(PERMISSIONS.ORGANIZATION_MANAGE, { anywhere: kind !== 'companies' }) ? (
            <Link to={config.newPath} className={buttonClasses()}>
              {t(`organization.${kind}.create`)}
            </Link>
          ) : null
        }
      />
      <OrganizationTabs />

      <SearchBar
        label={t('organization.filters.search')}
        submitLabel={t('organization.filters.searchSubmit')}
        onSearch={(search) => setParams({ ...params, page: 1, search })}
      >
        {parentKind ? (
          <SelectField
            size="md"
            label={t(
              parentKind === 'companies'
                ? 'organization.fields.company'
                : 'organization.fields.site',
            )}
            value={params.parentId}
            onChange={(event) => setParams({ ...params, page: 1, parentId: event.target.value })}
          >
            <option value="">
              {t(
                parentKind === 'companies'
                  ? 'organization.filters.allCompanies'
                  : 'organization.filters.allSites',
              )}
            </option>
            {parents.data?.items.map((parent) => (
              <option key={parent.id} value={parent.id}>
                {parent.name}
              </option>
            ))}
          </SelectField>
        ) : null}
        <SelectField
          size="md"
          label={t('organization.filters.status')}
          value={params.status}
          onChange={(event) =>
            setParams({ ...params, page: 1, status: event.target.value as ListParams['status'] })
          }
        >
          <option value="active">{t('organization.filters.active')}</option>
          <option value="archived">{t('organization.filters.archived')}</option>
          <option value="all">{t('organization.filters.all')}</option>
        </SelectField>
      </SearchBar>

      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.items.length === 0}
        emptyTitle={t(`organization.${kind}.emptyTitle`)}
        emptyDescription={t(`organization.${kind}.emptyBody`)}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t(`organization.${kind}.tab`)}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(entity) => entity.id}
          sort={{ key: params.sort, order: params.order }}
          onSortChange={(column) => {
            if (column === 'name' || column === 'code') toggleSort(column);
          }}
          sortLabel={(header) => t('common.sortBy', { column: header })}
        />
        <Pagination
          page={params.page}
          pageSize={ORG_PAGE_SIZE}
          total={list.data?.total ?? 0}
          onChange={(page) => setParams({ ...params, page })}
        />
      </ListStates>
    </>
  );
}
