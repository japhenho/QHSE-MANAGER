import {
  classificationLabel,
  formatCalendarDate,
  PERMISSIONS,
  PPE_ISSUE_STATUSES,
  PPE_RENEWAL_FILTERS,
  PPE_SIZE_MAX_LENGTH,
  type PpeIssueSummary,
} from '@qhse/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Button,
  DataTable,
  type DataTableColumn,
  Dialog,
  Notice,
  PageHeader,
  Pagination,
  SelectField,
  TextField,
} from '../../components/ui';
import { ppeIssuePath } from '../../app/navigation';
import { SiteFilterNotice } from '../../components/SiteFilterNotice';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { usePermissions } from '../../lib/auth';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { enumParam, uuidParam } from '../../lib/list-url';
import { ListStates } from '../access/ListStates';
import {
  getPpeIssueOptions,
  type IssuePpeBody,
  issuePpe,
  listPpeIssues,
  PPE_PAGE_SIZE,
  type PpeIssueListParams,
  ppeKeys,
} from './api';
import { describePpeError } from './errors';
import { PpeRenewalBadge, PpeStatusBadge } from './PpeBadges';

/**
 * `/ppe-issues`: the articles issued on the caller's sites, latest first; filtered on
 * renewals, those due first.
 */
export default function PpeIssuesPage() {
  const { t } = useTranslation();
  usePageTitle(t('ppe.issues.title'));
  const can = usePermissions();
  const locale = getCurrentLocale();
  const [issuing, setIssuing] = useState(false);
  const [address] = useSearchParams();
  const [params, setParams] = useState<PpeIssueListParams>(() => ({
    page: 1,
    status: enumParam(address, 'status', PPE_ISSUE_STATUSES),
    renewal: enumParam(address, 'renewal', PPE_RENEWAL_FILTERS),
    siteId: uuidParam(address, 'siteId'),
  }));
  const list = useQuery({
    queryKey: ppeKeys.list(params),
    queryFn: ({ signal }) => listPpeIssues(params, signal),
    placeholderData: keepPreviousData,
  });

  const columns: DataTableColumn<PpeIssueSummary>[] = [
    {
      key: 'number',
      header: t('ppe.issues.columns.number'),
      className: 'font-mono whitespace-nowrap',
      cell: (item) => (
        <Link
          to={ppeIssuePath(item.id)}
          className="inline-flex min-h-touch items-center font-semibold text-primary underline underline-offset-4"
        >
          {item.number}
        </Link>
      ),
    },
    {
      key: 'person',
      header: t('ppe.issues.columns.person'),
      cell: (item) =>
        t('ppe.personName', {
          last: item.person.lastName,
          first: item.person.firstName,
          number: item.person.number,
        }),
    },
    {
      key: 'item',
      header: t('ppe.issues.columns.item'),
      cell: (item) => `${item.item.code} — ${classificationLabel(item.item, locale)}`,
    },
    { key: 'size', header: t('ppe.issues.columns.size'), cell: (item) => item.size ?? '—' },
    { key: 'site', header: t('ppe.issues.columns.site'), cell: (item) => item.site.name },
    {
      key: 'issuedOn',
      header: t('ppe.issues.columns.issuedOn'),
      className: 'whitespace-nowrap',
      cell: (item) => formatCalendarDate(item.issuedOn, locale),
    },
    {
      key: 'dueOn',
      header: t('ppe.issues.columns.dueOn'),
      cell: (item) => (
        <span className="flex flex-wrap items-center gap-2">
          <span className="whitespace-nowrap">
            {item.dueOn ? formatCalendarDate(item.dueOn, locale) : '—'}
          </span>
          <PpeRenewalBadge renewal={item.renewal} />
        </span>
      ),
    },
    {
      key: 'status',
      header: t('ppe.issues.columns.status'),
      cell: (item) => <PpeStatusBadge status={item.status} />,
    },
  ];

  return (
    <>
      <PageHeader
        title={t('ppe.issues.title')}
        description={t('ppe.issues.description')}
        actions={
          can(PERMISSIONS.PPE_MANAGE, { anywhere: true }) ? (
            <Button onClick={() => setIssuing(true)}>{t('ppe.issue.open')}</Button>
          ) : undefined
        }
      />
      <div className="grid max-w-2xl gap-4 sm:grid-cols-2">
        <SelectField
          size="md"
          label={t('ppe.issues.filterRenewal')}
          value={params.renewal}
          onChange={(event) =>
            setParams({
              ...params,
              page: 1,
              renewal: event.target.value as PpeIssueListParams['renewal'],
            })
          }
        >
          <option value="">{t('ppe.issues.allRenewals')}</option>
          {PPE_RENEWAL_FILTERS.map((filter) => (
            <option key={filter} value={filter}>
              {t(`ppe.issues.renewalFilters.${filter}`)}
            </option>
          ))}
        </SelectField>
        <SelectField
          size="md"
          label={t('ppe.issues.filterStatus')}
          value={params.status}
          onChange={(event) =>
            setParams({
              ...params,
              page: 1,
              status: event.target.value as PpeIssueListParams['status'],
            })
          }
        >
          <option value="">{t('ppe.issues.allStatuses')}</option>
          {PPE_ISSUE_STATUSES.map((status) => (
            <option key={status} value={status}>
              {t(`ppe.statuses.${status}`)}
            </option>
          ))}
        </SelectField>
      </div>
      {params.siteId ? (
        <SiteFilterNotice onClear={() => setParams({ ...params, page: 1, siteId: '' })} />
      ) : null}
      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.items.length === 0}
        emptyTitle={t('ppe.issues.emptyTitle')}
        emptyDescription={t('ppe.issues.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('ppe.issues.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(item) => item.id}
          minWidth="60rem"
        />
        <Pagination
          page={params.page}
          pageSize={PPE_PAGE_SIZE}
          total={list.data?.total ?? 0}
          onChange={(page) => setParams({ ...params, page })}
        />
      </ListStates>
      {issuing ? <IssueDialog onClose={() => setIssuing(false)} /> : null}
    </>
  );
}

interface IssueValues {
  siteId: string;
  personId: string;
  itemId: string;
  size: string;
  issuedOn: string;
}

/** Issues an article of the catalogue to a person of a site, on a day of its calendar. */
function IssueDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const locale = getCurrentLocale();
  const keys = useRef(new IdempotencyKeys()).current;
  const clientId = useRef(newClientId()).current;
  const [values, setValues] = useState<IssueValues>({
    siteId: '',
    personId: '',
    itemId: '',
    size: '',
    issuedOn: '',
  });
  const [showErrors, setShowErrors] = useState(false);
  const options = useQuery({
    queryKey: ppeKeys.options(values.siteId),
    queryFn: ({ signal }) => getPpeIssueOptions(values.siteId, signal),
    placeholderData: keepPreviousData,
  });
  const site = options.data?.sites.find((candidate) => candidate.id === values.siteId);
  const ready = options.isSuccess && values.siteId !== '' && options.data.today !== null;
  const issue = useMutation({
    mutationFn: () => {
      const body: IssuePpeBody = {
        id: clientId,
        personId: values.personId,
        itemId: values.itemId,
        size: values.size.trim() === '' ? null : values.size.trim(),
        issuedOn: values.issuedOn,
      };
      return issuePpe(body, keys.keyFor(['issue', body]));
    },
    onSuccess: (created) => {
      queryClient.setQueryData(ppeKeys.detail(created.id), created);
      void queryClient.invalidateQueries({ queryKey: [...ppeKeys.all, 'list'] });
      void navigate(ppeIssuePath(created.id));
    },
  });
  const busy = issue.isPending;
  const missing = (value: string) =>
    showErrors && value.trim() === '' ? t('ppe.fields.required') : undefined;
  const today = ready ? options.data.today : null;
  const future = today !== null && values.issuedOn !== '' && values.issuedOn > today;

  return (
    <Dialog
      open
      title={t('ppe.issue.title')}
      description={t('ppe.issue.description')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t('ppe.cancel')}
          </Button>
          <Button
            loading={busy}
            onClick={() => {
              const required = [values.siteId, values.personId, values.itemId, values.issuedOn];
              if (required.some((value) => value === '') || future) {
                setShowErrors(true);
                return;
              }
              issue.mutate();
            }}
          >
            {t('ppe.issue.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {options.isSuccess && options.data.sites.length === 0 ? (
          <Notice tone="info">{t('ppe.issue.noSite')}</Notice>
        ) : null}
        <SelectField
          label={t('ppe.fields.site')}
          value={values.siteId}
          disabled={busy || !options.isSuccess}
          error={missing(values.siteId)}
          onChange={(event) =>
            setValues((before) => ({ ...before, siteId: event.target.value, personId: '' }))
          }
        >
          <option value="">{t('ppe.choose')}</option>
          {options.data?.sites.map((candidate) => (
            <option key={candidate.id} value={candidate.id}>
              {t('incidents.siteOption', { company: candidate.companyName, site: candidate.name })}
            </option>
          ))}
        </SelectField>
        {ready && options.data.people.length === 0 ? (
          <Notice tone="info">{t('ppe.issue.noPerson')}</Notice>
        ) : null}
        {ready && options.data.items.length === 0 ? (
          <Notice tone="info">{t('ppe.issue.noItem')}</Notice>
        ) : null}
        <SelectField
          label={t('ppe.fields.person')}
          value={values.personId}
          disabled={busy || !ready}
          error={missing(values.personId)}
          onChange={(event) => setValues((before) => ({ ...before, personId: event.target.value }))}
        >
          <option value="">{t('ppe.choose')}</option>
          {ready
            ? options.data.people.map((person) => (
                <option key={person.id} value={person.id}>
                  {t('ppe.personName', {
                    last: person.lastName,
                    first: person.firstName,
                    number: person.number,
                  })}
                </option>
              ))
            : null}
        </SelectField>
        <SelectField
          label={t('ppe.fields.item')}
          value={values.itemId}
          disabled={busy || !ready}
          error={missing(values.itemId)}
          onChange={(event) => setValues((before) => ({ ...before, itemId: event.target.value }))}
        >
          <option value="">{t('ppe.choose')}</option>
          {ready
            ? options.data.items.map((item) => (
                <option key={item.id} value={item.id}>
                  {`${item.code} — ${classificationLabel(item, locale)}`}
                </option>
              ))
            : null}
        </SelectField>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label={t('ppe.fields.size')}
            hint={t('ppe.fields.sizeHint')}
            value={values.size}
            maxLength={PPE_SIZE_MAX_LENGTH}
            disabled={busy}
            onChange={(event) => setValues((before) => ({ ...before, size: event.target.value }))}
          />
          <TextField
            type="date"
            label={t('ppe.fields.issuedOn')}
            hint={site ? t('ppe.fields.dayHint', { zone: site.timeZone }) : undefined}
            value={values.issuedOn}
            max={today ?? undefined}
            disabled={busy}
            error={
              missing(values.issuedOn) ??
              (showErrors && future ? t('ppe.errors.date_in_future') : undefined)
            }
            onChange={(event) =>
              setValues((before) => ({ ...before, issuedOn: event.target.value }))
            }
          />
        </div>
        <div role="alert">
          {issue.error ? <Notice tone="danger">{describePpeError(issue.error, t)}</Notice> : null}
        </div>
      </div>
    </Dialog>
  );
}
