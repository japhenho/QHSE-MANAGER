import {
  classificationLabel,
  EQUIPMENT_CHECK_DUE_FILTERS,
  EQUIPMENT_CHECK_SOON_DAYS,
  type EquipmentCheckDueItem,
  formatCalendarDate,
} from '@qhse/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { equipmentPath } from '../../app/navigation';
import { SiteFilterNotice } from '../../components/SiteFilterNotice';
import {
  Checkbox,
  DataTable,
  type DataTableColumn,
  PageHeader,
  Pagination,
  SelectField,
} from '../../components/ui';
import { getCurrentLocale } from '../../i18n';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { enumParam, flagParam, uuidParam } from '../../lib/list-url';
import { ListStates } from '../access/ListStates';
import { EQUIPMENT_PAGE_SIZE, type EquipmentDueParams, equipmentKeys, listDueChecks } from './api';
import { DueStateBadge } from './EquipmentBadges';

/**
 * `/equipment-checks`: the checks overdue, or due soon, on the caller's sites, earliest
 * first. Each due day is reckoned on the day of the equipment's site.
 */
export default function EquipmentChecksDuePage() {
  const { t } = useTranslation();
  usePageTitle(t('equipment.due.title'));
  const locale = getCurrentLocale();
  const [address] = useSearchParams();
  const [params, setParams] = useState<EquipmentDueParams>(() => ({
    page: 1,
    state: enumParam(address, 'state', EQUIPMENT_CHECK_DUE_FILTERS) || 'soon',
    mandatoryOnly: flagParam(address, 'mandatoryOnly'),
    siteId: uuidParam(address, 'siteId'),
  }));
  const filter = (change: Partial<EquipmentDueParams>) =>
    setParams((before) => ({ ...before, ...change, page: 1 }));
  const list = useQuery({
    queryKey: equipmentKeys.due(params),
    queryFn: ({ signal }) => listDueChecks(params, signal),
    placeholderData: keepPreviousData,
  });

  const columns: DataTableColumn<EquipmentCheckDueItem>[] = [
    {
      key: 'equipment',
      header: t('equipment.due.columns.equipment'),
      cell: (item) => (
        <Link
          to={equipmentPath(item.equipment.id)}
          className="inline-flex min-h-touch items-center font-semibold text-primary underline underline-offset-4"
        >
          {t('equipment.page.title', { number: item.equipment.number, name: item.equipment.name })}
        </Link>
      ),
    },
    {
      key: 'site',
      header: t('equipment.due.columns.site'),
      cell: (item) => item.equipment.site.name,
    },
    {
      key: 'type',
      header: t('equipment.due.columns.type'),
      cell: (item) => classificationLabel(item.checkType, locale),
    },
    {
      key: 'due',
      header: t('equipment.due.columns.dueOn'),
      className: 'whitespace-nowrap',
      cell: (item) => formatCalendarDate(item.nextDueOn, locale),
    },
    {
      key: 'state',
      header: t('equipment.due.columns.state'),
      cell: (item) => <DueStateBadge state={item.dueState} />,
    },
    {
      key: 'mandatory',
      header: t('equipment.due.columns.mandatory'),
      cell: (item) =>
        item.mandatory ? t('equipment.checks.mandatory') : t('equipment.checks.optional'),
    },
  ];

  return (
    <>
      <PageHeader
        title={t('equipment.due.title')}
        description={t('equipment.due.description', { days: EQUIPMENT_CHECK_SOON_DAYS })}
      />
      <div className="flex flex-wrap items-end gap-4">
        <div className="max-w-xs">
          <SelectField
            size="md"
            label={t('equipment.due.filterState')}
            value={params.state}
            onChange={(event) =>
              filter({ state: event.target.value as EquipmentDueParams['state'] })
            }
          >
            {EQUIPMENT_CHECK_DUE_FILTERS.map((state) => (
              <option key={state} value={state}>
                {t(`equipment.due.states.${state}`, { days: EQUIPMENT_CHECK_SOON_DAYS })}
              </option>
            ))}
          </SelectField>
        </div>
        <Checkbox
          label={t('equipment.due.mandatoryOnly')}
          checked={params.mandatoryOnly}
          onChange={(event) => filter({ mandatoryOnly: event.target.checked })}
        />
      </div>
      {params.siteId ? <SiteFilterNotice onClear={() => filter({ siteId: '' })} /> : null}
      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.items.length === 0}
        emptyTitle={t('equipment.due.emptyTitle')}
        emptyDescription={t('equipment.due.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('equipment.due.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(item) => item.planId}
          minWidth="56rem"
        />
        <Pagination
          page={params.page}
          pageSize={EQUIPMENT_PAGE_SIZE}
          total={list.data?.total ?? 0}
          onChange={(page) => setParams({ ...params, page })}
        />
      </ListStates>
    </>
  );
}
