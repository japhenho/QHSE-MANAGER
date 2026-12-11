import {
  EQUIPMENT_CALIBRATION_DUE_FILTERS,
  EQUIPMENT_CHECK_SOON_DAYS,
  type EquipmentCalibrationDueItem,
  formatCalendarDate,
} from '@qhse/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { equipmentPath } from '../../app/navigation';
import { SiteFilterNotice } from '../../components/SiteFilterNotice';
import {
  DataTable,
  type DataTableColumn,
  PageHeader,
  Pagination,
  SelectField,
} from '../../components/ui';
import { getCurrentLocale } from '../../i18n';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { enumParam, uuidParam } from '../../lib/list-url';
import { ListStates } from '../access/ListStates';
import {
  type CalibrationDueParams,
  EQUIPMENT_PAGE_SIZE,
  equipmentKeys,
  listDueCalibrations,
} from './api';
import { CalibrationDueBadge } from './EquipmentBadges';

/**
 * `/equipment-calibrations`: the measuring instruments never calibrated, out of
 * tolerance, overdue or due soon, on the caller's sites. Each due day is reckoned on the
 * day of the instrument's site.
 */
export default function EquipmentCalibrationsDuePage() {
  const { t } = useTranslation();
  usePageTitle(t('equipment.calibrationsDue.title'));
  const locale = getCurrentLocale();
  const [address] = useSearchParams();
  const [params, setParams] = useState<CalibrationDueParams>(() => ({
    page: 1,
    state: enumParam(address, 'state', EQUIPMENT_CALIBRATION_DUE_FILTERS) || 'soon',
    siteId: uuidParam(address, 'siteId'),
  }));
  const filter = (change: Partial<CalibrationDueParams>) =>
    setParams((before) => ({ ...before, ...change, page: 1 }));
  const list = useQuery({
    queryKey: equipmentKeys.calibrationsDue(params),
    queryFn: ({ signal }) => listDueCalibrations(params, signal),
    placeholderData: keepPreviousData,
  });

  const columns: DataTableColumn<EquipmentCalibrationDueItem>[] = [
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
      key: 'due',
      header: t('equipment.due.columns.dueOn'),
      className: 'whitespace-nowrap',
      cell: (item) =>
        item.dueOn ? formatCalendarDate(item.dueOn, locale) : t('equipment.calibrationsDue.none'),
    },
    {
      key: 'state',
      header: t('equipment.due.columns.state'),
      cell: (item) => <CalibrationDueBadge state={item.dueState} />,
    },
  ];

  return (
    <>
      <PageHeader
        title={t('equipment.calibrationsDue.title')}
        description={t('equipment.calibrationsDue.description', {
          days: EQUIPMENT_CHECK_SOON_DAYS,
        })}
      />
      <div className="max-w-xs">
        <SelectField
          size="md"
          label={t('equipment.due.filterState')}
          value={params.state}
          onChange={(event) =>
            filter({ state: event.target.value as CalibrationDueParams['state'] })
          }
        >
          {EQUIPMENT_CALIBRATION_DUE_FILTERS.map((state) => (
            <option key={state} value={state}>
              {t(`equipment.calibrationsDue.states.${state}`, { days: EQUIPMENT_CHECK_SOON_DAYS })}
            </option>
          ))}
        </SelectField>
      </div>
      {params.siteId ? <SiteFilterNotice onClear={() => filter({ siteId: '' })} /> : null}
      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.items.length === 0}
        emptyTitle={t('equipment.calibrationsDue.emptyTitle')}
        emptyDescription={t('equipment.calibrationsDue.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('equipment.calibrationsDue.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(item) => item.equipment.id}
          minWidth="48rem"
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
