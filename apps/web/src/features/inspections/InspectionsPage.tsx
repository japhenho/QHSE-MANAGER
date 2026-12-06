import {
  formatCalendarDate,
  INSPECTION_STATUSES,
  type InspectionSummary,
  PERMISSIONS,
} from '@qhse/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Button,
  Checkbox,
  DataTable,
  type DataTableColumn,
  Dialog,
  Notice,
  PageHeader,
  Pagination,
  SearchBar,
  SelectField,
  TextField,
} from '../../components/ui';
import { inspectionPath } from '../../app/navigation';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { ExportButtons } from '../../components/ExportButtons';
import { SiteFilterNotice } from '../../components/SiteFilterNotice';
import { enumParam, flagParam, uuidParam } from '../../lib/list-url';
import { usePermissions } from '../../lib/auth';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { ListStates } from '../access/ListStates';
import { textIn } from '../checklists/ChecklistsPage';
import {
  getPlanningOptions,
  getPlanningSites,
  INSPECTION_PAGE_SIZE,
  inspectionFilters,
  inspectionKeys,
  type InspectionListParams,
  listInspections,
  planInspection,
  type PlanInspectionBody,
} from './api';
import { describeInspectionError } from './errors';
import { InspectionOverdueBadge, InspectionStatusBadge } from './InspectionBadges';

/** `/inspections`: those of the caller's scope, soonest first; lateness from the server. */
export default function InspectionsPage() {
  const { t } = useTranslation();
  usePageTitle(t('inspections.title'));
  const can = usePermissions();
  const locale = getCurrentLocale();
  const [planning, setPlanning] = useState(false);
  const [address] = useSearchParams();
  const [params, setParams] = useState<InspectionListParams>(() => ({
    page: 1,
    search: '',
    status: enumParam(address, 'status', INSPECTION_STATUSES),
    overdue: flagParam(address, 'overdue'),
    mine: flagParam(address, 'mine'),
    active: flagParam(address, 'active'),
    siteId: uuidParam(address, 'siteId'),
  }));
  const list = useQuery({
    queryKey: inspectionKeys.list(params),
    queryFn: ({ signal }) => listInspections(params, signal),
    placeholderData: keepPreviousData,
  });

  const columns: DataTableColumn<InspectionSummary>[] = [
    {
      key: 'number',
      header: t('inspections.columns.number'),
      className: 'font-mono whitespace-nowrap',
      cell: (item) => (
        <Link
          to={inspectionPath(item.id)}
          className="inline-flex min-h-touch items-center font-semibold text-primary underline underline-offset-4"
        >
          {item.number}
        </Link>
      ),
    },
    {
      key: 'template',
      header: t('inspections.columns.template'),
      cell: (item) => `${item.template.number} — ${textIn(item.template.title, locale, '—')}`,
    },
    { key: 'site', header: t('inspections.columns.site'), cell: (item) => item.site.name },
    {
      key: 'inspector',
      header: t('inspections.columns.inspector'),
      cell: (item) => item.inspector.email,
    },
    {
      key: 'plannedDate',
      header: t('inspections.columns.plannedDate'),
      className: 'whitespace-nowrap',
      cell: (item) => (
        <span className="inline-flex flex-wrap items-center gap-2">
          {formatCalendarDate(item.plannedDate, locale)}
          <InspectionOverdueBadge overdue={item.overdue} />
        </span>
      ),
    },
    {
      key: 'findings',
      header: t('inspections.columns.findings'),
      cell: (item) => String(item.findings),
    },
    {
      key: 'status',
      header: t('inspections.columns.status'),
      cell: (item) => <InspectionStatusBadge status={item.status} />,
    },
  ];

  return (
    <>
      <PageHeader
        title={t('inspections.title')}
        description={t('inspections.description')}
        actions={
          can(PERMISSIONS.INSPECTION_MANAGE, { anywhere: true }) ? (
            <Button onClick={() => setPlanning(true)}>{t('inspections.plan.open')}</Button>
          ) : undefined
        }
      />
      <SearchBar
        label={t('inspections.filters.search')}
        submitLabel={t('inspections.filters.submit')}
        onSearch={(search) => setParams({ ...params, page: 1, search })}
      >
        <SelectField
          size="md"
          label={t('inspections.filters.status')}
          value={params.status}
          onChange={(event) =>
            setParams({
              ...params,
              page: 1,
              status: event.target.value as InspectionListParams['status'],
            })
          }
        >
          <option value="">{t('inspections.filters.allStatuses')}</option>
          {INSPECTION_STATUSES.map((status) => (
            <option key={status} value={status}>
              {t(`inspections.statuses.${status}`)}
            </option>
          ))}
        </SelectField>
        <Checkbox
          label={t('inspections.filters.overdue')}
          checked={params.overdue}
          onChange={(event) => setParams({ ...params, page: 1, overdue: event.target.checked })}
        />
        <Checkbox
          label={t('inspections.filters.mine')}
          checked={params.mine}
          onChange={(event) => setParams({ ...params, page: 1, mine: event.target.checked })}
        />
        <Checkbox
          label={t('inspections.filters.active')}
          checked={params.active}
          onChange={(event) => setParams({ ...params, page: 1, active: event.target.checked })}
        />
      </SearchBar>
      {params.siteId ? (
        <SiteFilterNotice onClear={() => setParams({ ...params, page: 1, siteId: '' })} />
      ) : null}
      {can(PERMISSIONS.INSPECTION_EXPORT, { anywhere: true }) ? (
        <ExportButtons path="/inspections" filters={inspectionFilters(params)} />
      ) : null}
      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.items.length === 0}
        emptyTitle={t('inspections.emptyTitle')}
        emptyDescription={t('inspections.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('inspections.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(item) => item.id}
          minWidth="56rem"
        />
        <Pagination
          page={params.page}
          pageSize={INSPECTION_PAGE_SIZE}
          total={list.data?.total ?? 0}
          onChange={(page) => setParams({ ...params, page })}
        />
      </ListStates>
      {planning ? <PlanDialog onClose={() => setPlanning(false)} /> : null}
    </>
  );
}

interface PlanValues {
  siteId: string;
  templateId: string;
  inspectorId: string;
  plannedDate: string;
}

/** Plans an inspection: a site, one of its published templates, an inspector, a day. */
function PlanDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const locale = getCurrentLocale();
  const keys = useRef(new IdempotencyKeys()).current;
  const clientId = useRef(newClientId()).current;
  const [values, setValues] = useState<PlanValues>({
    siteId: '',
    templateId: '',
    inspectorId: '',
    plannedDate: '',
  });
  const [showErrors, setShowErrors] = useState(false);
  const sites = useQuery({
    queryKey: inspectionKeys.sites,
    queryFn: ({ signal }) => getPlanningSites(signal),
  });
  const options = useQuery({
    queryKey: inspectionKeys.options(values.siteId),
    queryFn: ({ signal }) => getPlanningOptions(values.siteId, signal),
    enabled: values.siteId !== '',
  });
  const zone = sites.data?.find((site) => site.id === values.siteId)?.timeZone;
  const plan = useMutation({
    mutationFn: () => {
      const body: PlanInspectionBody = { id: clientId, ...values };
      return planInspection(body, keys.keyFor(['plan', body]));
    },
    onSuccess: (created) => {
      queryClient.setQueryData(inspectionKeys.detail(created.id), created);
      void queryClient.invalidateQueries({ queryKey: [...inspectionKeys.all, 'list'] });
      void navigate(inspectionPath(created.id));
    },
  });
  const busy = plan.isPending;
  const missing = (value: string) =>
    showErrors && value === '' ? t('inspections.fields.required') : undefined;
  const noTemplate = options.isSuccess && options.data.templates.length === 0;
  const noInspector = options.isSuccess && options.data.inspectors.length === 0;

  return (
    <Dialog
      open
      title={t('inspections.plan.title')}
      description={t('inspections.plan.description')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t('inspections.cancel')}
          </Button>
          <Button
            loading={busy}
            onClick={() => {
              if (Object.values(values).some((value) => value === '')) {
                setShowErrors(true);
                return;
              }
              plan.mutate();
            }}
          >
            {t('inspections.plan.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {sites.isSuccess && sites.data.length === 0 ? (
          <Notice tone="info">{t('inspections.plan.noSite')}</Notice>
        ) : null}
        <SelectField
          label={t('inspections.fields.site')}
          value={values.siteId}
          disabled={busy || !sites.isSuccess}
          error={missing(values.siteId)}
          onChange={(event) =>
            setValues((before) => ({
              ...before,
              siteId: event.target.value,
              templateId: '',
              inspectorId: '',
            }))
          }
        >
          <option value="">{t('inspections.choose')}</option>
          {sites.data?.map((site) => (
            <option key={site.id} value={site.id}>
              {t('incidents.siteOption', { company: site.companyName, site: site.name })}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={t('inspections.fields.template')}
          hint={noTemplate ? t('inspections.plan.noTemplate') : undefined}
          value={values.templateId}
          disabled={busy || !options.isSuccess}
          error={values.siteId ? missing(values.templateId) : undefined}
          onChange={(event) =>
            setValues((before) => ({ ...before, templateId: event.target.value }))
          }
        >
          <option value="">{t('inspections.choose')}</option>
          {options.data?.templates.map((template) => (
            <option key={template.id} value={template.id}>
              {t('inspections.plan.templateOption', {
                number: template.number,
                title: textIn(template.title, locale, '—'),
                version: template.versionNumber,
                count: template.points,
              })}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={t('inspections.fields.inspector')}
          hint={
            noInspector ? t('inspections.plan.noInspector') : t('inspections.plan.inspectorHint')
          }
          value={values.inspectorId}
          disabled={busy || !options.isSuccess}
          error={values.siteId ? missing(values.inspectorId) : undefined}
          onChange={(event) =>
            setValues((before) => ({ ...before, inspectorId: event.target.value }))
          }
        >
          <option value="">{t('inspections.choose')}</option>
          {options.data?.inspectors.map((person) => (
            <option key={person.id} value={person.id}>
              {person.email}
            </option>
          ))}
        </SelectField>
        <TextField
          type="date"
          label={t('inspections.fields.plannedDate')}
          hint={zone ? t('inspections.fields.plannedDateHint', { zone }) : undefined}
          value={values.plannedDate}
          disabled={busy}
          error={missing(values.plannedDate)}
          onChange={(event) =>
            setValues((before) => ({ ...before, plannedDate: event.target.value }))
          }
        />
        <div role="alert">
          {plan.error ? (
            <Notice tone="danger">{describeInspectionError(plan.error, t)}</Notice>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
