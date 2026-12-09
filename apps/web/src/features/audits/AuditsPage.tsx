import {
  AUDIT_FINDING_CLASSES,
  AUDIT_SCOPE_MAX_LENGTH,
  AUDIT_STATUSES,
  AUDIT_TITLE_MAX_LENGTH,
  type AuditSummary,
  formatCalendarDate,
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
  TextAreaField,
  TextField,
} from '../../components/ui';
import { auditPath } from '../../app/navigation';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { SiteFilterNotice } from '../../components/SiteFilterNotice';
import { enumParam, flagParam, uuidParam } from '../../lib/list-url';
import { usePermissions } from '../../lib/auth';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { ListStates } from '../access/ListStates';
import { textIn } from '../checklists/ChecklistsPage';
import {
  AUDIT_PAGE_SIZE,
  auditKeys,
  type AuditListParams,
  getAuditPlanningOptions,
  getAuditPlanningSites,
  listAudits,
  planAudit,
  type PlanAuditBody,
} from './api';
import { describeAuditError } from './errors';
import { AuditStatusBadge } from './AuditBadges';
import { type Team, TeamFields } from './TeamFields';

/** Years offered by the programme filter, around the current one. */
function programmeYears(): string[] {
  const now = new Date().getFullYear();
  return [now - 2, now - 1, now, now + 1, now + 2].map(String);
}

/** The month of a calendar date (`AAAA-MM-JJ`), in the interface language. */
export function monthOf(day: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' }).format(
    new Date(`${day}T00:00:00Z`),
  );
}

/**
 * `/audits`: the programme — the audits of a year (the current one at first) in the
 * caller's scope, month by month in the order of their planned day.
 */
export default function AuditsPage() {
  const { t } = useTranslation();
  usePageTitle(t('audits.title'));
  const can = usePermissions();
  const locale = getCurrentLocale();
  const [planning, setPlanning] = useState(false);
  const [address] = useSearchParams();
  const years = programmeYears();
  const [params, setParams] = useState<AuditListParams>(() => ({
    page: 1,
    search: '',
    status: enumParam(address, 'status', AUDIT_STATUSES),
    year: address.get('year') ?? String(new Date().getFullYear()),
    mine: flagParam(address, 'mine'),
    siteId: uuidParam(address, 'siteId'),
  }));
  const list = useQuery({
    queryKey: auditKeys.list(params),
    queryFn: ({ signal }) => listAudits(params, signal),
    placeholderData: keepPreviousData,
  });

  const columns: DataTableColumn<AuditSummary>[] = [
    {
      key: 'month',
      header: t('audits.columns.month'),
      className: 'whitespace-nowrap capitalize',
      cell: (item) => monthOf(item.plannedDate, locale),
    },
    {
      key: 'number',
      header: t('audits.columns.number'),
      className: 'font-mono whitespace-nowrap',
      cell: (item) => (
        <Link
          to={auditPath(item.id)}
          className="inline-flex min-h-touch items-center font-semibold text-primary underline underline-offset-4"
        >
          {item.number}
        </Link>
      ),
    },
    { key: 'title', header: t('audits.columns.title'), cell: (item) => item.title },
    { key: 'site', header: t('audits.columns.site'), cell: (item) => item.site.name },
    { key: 'lead', header: t('audits.columns.lead'), cell: (item) => item.lead.email },
    {
      key: 'plannedDate',
      header: t('audits.columns.plannedDate'),
      className: 'whitespace-nowrap',
      cell: (item) => formatCalendarDate(item.plannedDate, locale),
    },
    {
      key: 'findings',
      header: t('audits.columns.findings'),
      cell: (item) =>
        AUDIT_FINDING_CLASSES.filter((key) => item.findings[key] > 0)
          .map((key) =>
            t('audits.columns.findingCount', {
              label: t(`audits.classesShort.${key}`),
              count: item.findings[key],
            }),
          )
          .join(' · ') || '—',
    },
    {
      key: 'status',
      header: t('audits.columns.status'),
      cell: (item) => <AuditStatusBadge status={item.status} />,
    },
  ];

  return (
    <>
      <PageHeader
        title={t('audits.title')}
        description={t('audits.description')}
        actions={
          can(PERMISSIONS.AUDIT_MANAGE, { anywhere: true }) ? (
            <Button onClick={() => setPlanning(true)}>{t('audits.plan.open')}</Button>
          ) : undefined
        }
      />
      <SearchBar
        label={t('audits.filters.search')}
        submitLabel={t('audits.filters.submit')}
        onSearch={(search) => setParams({ ...params, page: 1, search })}
      >
        <SelectField
          size="md"
          label={t('audits.filters.year')}
          value={params.year}
          onChange={(event) => setParams({ ...params, page: 1, year: event.target.value })}
        >
          <option value="">{t('audits.filters.allYears')}</option>
          {(years.includes(params.year) || params.year === ''
            ? years
            : [params.year, ...years]
          ).map((year) => (
            <option key={year} value={year}>
              {year}
            </option>
          ))}
        </SelectField>
        <SelectField
          size="md"
          label={t('audits.filters.status')}
          value={params.status}
          onChange={(event) =>
            setParams({
              ...params,
              page: 1,
              status: event.target.value as AuditListParams['status'],
            })
          }
        >
          <option value="">{t('audits.filters.allStatuses')}</option>
          {AUDIT_STATUSES.map((status) => (
            <option key={status} value={status}>
              {t(`audits.statuses.${status}`)}
            </option>
          ))}
        </SelectField>
        <Checkbox
          label={t('audits.filters.mine')}
          checked={params.mine}
          onChange={(event) => setParams({ ...params, page: 1, mine: event.target.checked })}
        />
      </SearchBar>
      {params.siteId ? (
        <SiteFilterNotice onClear={() => setParams({ ...params, page: 1, siteId: '' })} />
      ) : null}
      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.items.length === 0}
        emptyTitle={t('audits.emptyTitle')}
        emptyDescription={t('audits.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={params.year ? t('audits.programmeOf', { year: params.year }) : t('audits.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(item) => item.id}
          minWidth="64rem"
        />
        <Pagination
          page={params.page}
          pageSize={AUDIT_PAGE_SIZE}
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
  title: string;
  scope: string;
  plannedDate: string;
}

/** Plans an audit: a site, a published grid, a scope, a day and an independent team. */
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
    title: '',
    scope: '',
    plannedDate: '',
  });
  const [team, setTeam] = useState<Team>({ leadAuditorId: '', memberIds: [] });
  const [showErrors, setShowErrors] = useState(false);
  const sites = useQuery({
    queryKey: auditKeys.sites,
    queryFn: ({ signal }) => getAuditPlanningSites(signal),
  });
  const options = useQuery({
    queryKey: auditKeys.options(values.siteId),
    queryFn: ({ signal }) => getAuditPlanningOptions(values.siteId, signal),
    enabled: values.siteId !== '',
  });
  const zone = sites.data?.find((site) => site.id === values.siteId)?.timeZone;
  const plan = useMutation({
    mutationFn: () => {
      const body: PlanAuditBody = {
        id: clientId,
        ...values,
        title: values.title.trim(),
        scope: values.scope.trim(),
        ...team,
      };
      return planAudit(body, keys.keyFor(['plan', body]));
    },
    onSuccess: (created) => {
      queryClient.setQueryData(auditKeys.detail(created.id), created);
      void queryClient.invalidateQueries({ queryKey: [...auditKeys.all, 'list'] });
      void navigate(auditPath(created.id));
    },
  });
  const busy = plan.isPending;
  const missing = (value: string) =>
    showErrors && value.trim() === '' ? t('audits.fields.required') : undefined;
  const noTemplate = options.isSuccess && options.data.templates.length === 0;

  return (
    <Dialog
      open
      title={t('audits.plan.title')}
      description={t('audits.plan.description')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t('audits.cancel')}
          </Button>
          <Button
            loading={busy}
            onClick={() => {
              if (
                Object.values(values).some((value) => value.trim() === '') ||
                team.leadAuditorId === ''
              ) {
                setShowErrors(true);
                return;
              }
              plan.mutate();
            }}
          >
            {t('audits.plan.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {sites.isSuccess && sites.data.length === 0 ? (
          <Notice tone="info">{t('audits.plan.noSite')}</Notice>
        ) : null}
        <TextField
          label={t('audits.fields.title')}
          value={values.title}
          maxLength={AUDIT_TITLE_MAX_LENGTH}
          disabled={busy}
          error={missing(values.title)}
          onChange={(event) => setValues((before) => ({ ...before, title: event.target.value }))}
        />
        <SelectField
          label={t('audits.fields.site')}
          value={values.siteId}
          disabled={busy || !sites.isSuccess}
          error={missing(values.siteId)}
          onChange={(event) => {
            setValues((before) => ({ ...before, siteId: event.target.value, templateId: '' }));
            setTeam({ leadAuditorId: '', memberIds: [] });
          }}
        >
          <option value="">{t('audits.choose')}</option>
          {sites.data?.map((site) => (
            <option key={site.id} value={site.id}>
              {t('incidents.siteOption', { company: site.companyName, site: site.name })}
            </option>
          ))}
        </SelectField>
        <TextAreaField
          label={t('audits.fields.scope')}
          hint={t('audits.fields.scopeHint')}
          rows={3}
          value={values.scope}
          maxLength={AUDIT_SCOPE_MAX_LENGTH}
          disabled={busy}
          error={missing(values.scope)}
          onChange={(event) => setValues((before) => ({ ...before, scope: event.target.value }))}
        />
        <SelectField
          label={t('audits.fields.template')}
          hint={noTemplate ? t('audits.plan.noTemplate') : t('audits.plan.templateHint')}
          value={values.templateId}
          disabled={busy || !options.isSuccess}
          error={values.siteId ? missing(values.templateId) : undefined}
          onChange={(event) =>
            setValues((before) => ({ ...before, templateId: event.target.value }))
          }
        >
          <option value="">{t('audits.choose')}</option>
          {options.data?.templates.map((template) => (
            <option key={template.id} value={template.id}>
              {t('audits.plan.templateOption', {
                number: template.number,
                title: textIn(template.title, locale, '—'),
                version: template.versionNumber,
                count: template.points,
              })}
            </option>
          ))}
        </SelectField>
        <TextField
          type="date"
          label={t('audits.fields.plannedDate')}
          hint={zone ? t('audits.fields.plannedDateHint', { zone }) : undefined}
          value={values.plannedDate}
          disabled={busy}
          error={missing(values.plannedDate)}
          onChange={(event) =>
            setValues((before) => ({ ...before, plannedDate: event.target.value }))
          }
        />
        {options.isSuccess ? (
          <>
            {options.data.auditors.length === 0 ? (
              <Notice tone="info">{t('audits.plan.noAuditor')}</Notice>
            ) : null}
            {options.data.auditOwnSiteAllowed ? null : (
              <p className="text-sm text-fg-muted">{t('audits.team.independenceRule')}</p>
            )}
            <TeamFields
              candidates={options.data.auditors}
              team={team}
              onChange={setTeam}
              disabled={busy}
              leadError={
                showErrors && team.leadAuditorId === '' ? t('audits.fields.required') : undefined
              }
            />
          </>
        ) : null}
        <div role="alert">
          {plan.error ? <Notice tone="danger">{describeAuditError(plan.error, t)}</Notice> : null}
        </div>
      </div>
    </Dialog>
  );
}
