import {
  classificationLabel,
  EQUIPMENT_CRITICALITIES,
  EQUIPMENT_STATUSES,
  type EquipmentSummary,
  PERMISSIONS,
} from '@qhse/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { equipmentPath } from '../../app/navigation';
import { SiteFilterNotice } from '../../components/SiteFilterNotice';
import {
  Button,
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
import { enumParam, uuidParam } from '../../lib/list-url';
import { ListStates } from '../access/ListStates';
import {
  EQUIPMENT_PAGE_SIZE,
  type EquipmentListParams,
  equipmentKeys,
  listEquipment,
  listEquipmentCategories,
} from './api';
import { CriticalityBadge, EquipmentStatusBadge } from './EquipmentBadges';
import { EquipmentFormDialog } from './EquipmentForm';
import { LabelSheetButton } from './EquipmentLabel';

/**
 * `/equipment`: the equipment of the caller's sites. Decommissioned equipment shows only
 * when asked for by its status.
 */
export default function EquipmentListPage() {
  const { t } = useTranslation();
  usePageTitle(t('equipment.list.title'));
  const can = usePermissions();
  const navigate = useNavigate();
  const locale = getCurrentLocale();
  const [registering, setRegistering] = useState(false);
  const [address] = useSearchParams();
  const [params, setParams] = useState<EquipmentListParams>(() => ({
    page: 1,
    search: '',
    status: enumParam(address, 'status', EQUIPMENT_STATUSES),
    criticality: enumParam(address, 'criticality', EQUIPMENT_CRITICALITIES),
    categoryId: uuidParam(address, 'categoryId'),
    siteId: uuidParam(address, 'siteId'),
  }));
  const filter = (change: Partial<EquipmentListParams>) =>
    setParams((before) => ({ ...before, ...change, page: 1 }));
  const list = useQuery({
    queryKey: equipmentKeys.list(params),
    queryFn: ({ signal }) => listEquipment(params, signal),
    placeholderData: keepPreviousData,
  });
  const categories = useQuery({
    queryKey: equipmentKeys.categories('all'),
    queryFn: ({ signal }) => listEquipmentCategories('all', signal),
  });

  const columns: DataTableColumn<EquipmentSummary>[] = [
    {
      key: 'number',
      header: t('equipment.list.columns.number'),
      className: 'font-mono whitespace-nowrap',
      cell: (item) => (
        <Link
          to={equipmentPath(item.id)}
          className="inline-flex min-h-touch items-center font-semibold text-primary underline underline-offset-4"
        >
          {item.number}
        </Link>
      ),
    },
    { key: 'name', header: t('equipment.list.columns.name'), cell: (item) => item.name },
    {
      key: 'category',
      header: t('equipment.list.columns.category'),
      cell: (item) => classificationLabel(item.category, locale),
    },
    { key: 'site', header: t('equipment.list.columns.site'), cell: (item) => item.site.name },
    {
      key: 'location',
      header: t('equipment.list.columns.location'),
      cell: (item) => item.location ?? '—',
    },
    {
      key: 'criticality',
      header: t('equipment.list.columns.criticality'),
      cell: (item) => <CriticalityBadge criticality={item.criticality} />,
    },
    {
      key: 'status',
      header: t('equipment.list.columns.status'),
      cell: (item) => <EquipmentStatusBadge status={item.status} />,
    },
  ];

  return (
    <>
      <PageHeader
        title={t('equipment.list.title')}
        description={t('equipment.list.description')}
        actions={
          can(PERMISSIONS.EQUIPMENT_MANAGE, { anywhere: true }) ? (
            <Button onClick={() => setRegistering(true)}>{t('equipment.register.open')}</Button>
          ) : undefined
        }
      />
      <SearchBar
        label={t('equipment.list.search')}
        submitLabel={t('equipment.list.searchSubmit')}
        onSearch={(search) => filter({ search })}
      >
        <SelectField
          size="md"
          label={t('equipment.list.filterStatus')}
          value={params.status}
          onChange={(event) =>
            filter({ status: event.target.value as EquipmentListParams['status'] })
          }
        >
          <option value="">{t('equipment.list.allStatuses')}</option>
          {EQUIPMENT_STATUSES.map((status) => (
            <option key={status} value={status}>
              {t(`equipment.statuses.${status}`)}
            </option>
          ))}
        </SelectField>
        <SelectField
          size="md"
          label={t('equipment.list.filterCriticality')}
          value={params.criticality}
          onChange={(event) =>
            filter({ criticality: event.target.value as EquipmentListParams['criticality'] })
          }
        >
          <option value="">{t('equipment.list.allCriticalities')}</option>
          {EQUIPMENT_CRITICALITIES.map((criticality) => (
            <option key={criticality} value={criticality}>
              {t(`equipment.criticalities.${criticality}`)}
            </option>
          ))}
        </SelectField>
        <SelectField
          size="md"
          label={t('equipment.list.filterCategory')}
          value={params.categoryId}
          onChange={(event) => filter({ categoryId: event.target.value })}
        >
          <option value="">{t('equipment.list.allCategories')}</option>
          {categories.data?.items.map((category) => (
            <option key={category.id} value={category.id}>
              {classificationLabel(category, locale)}
            </option>
          ))}
        </SelectField>
      </SearchBar>
      {params.status === '' ? (
        <p className="text-sm text-fg-muted">{t('equipment.list.decommissionedHidden')}</p>
      ) : null}
      {params.siteId ? <SiteFilterNotice onClear={() => filter({ siteId: '' })} /> : null}
      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.items.length === 0}
        emptyTitle={t('equipment.list.emptyTitle')}
        emptyDescription={t('equipment.list.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('equipment.list.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(item) => item.id}
          minWidth="60rem"
        />
        <Pagination
          page={params.page}
          pageSize={EQUIPMENT_PAGE_SIZE}
          total={list.data?.total ?? 0}
          onChange={(page) => setParams({ ...params, page })}
        />
        {list.data && list.data.items.length > 0 ? (
          <LabelSheetButton
            ids={list.data.items.map((item) => item.id)}
            button={t('equipment.labels.printPage')}
            label={t('equipment.labels.printPageLabel')}
          />
        ) : null}
      </ListStates>
      {registering ? (
        <EquipmentFormDialog
          onClose={() => setRegistering(false)}
          onSaved={(saved) => void navigate(equipmentPath(saved.id))}
        />
      ) : null}
    </>
  );
}
