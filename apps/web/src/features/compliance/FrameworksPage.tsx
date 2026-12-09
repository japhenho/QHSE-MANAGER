import {
  COMPLIANCE_CODE_MAX_LENGTH,
  COMPLIANCE_CODE_PATTERN,
  COMPLIANCE_FRAMEWORK_KINDS,
  COMPLIANCE_FRAMEWORK_STATUSES,
  COMPLIANCE_TITLE_MAX_LENGTH,
  type ComplianceFrameworkKind,
  type ComplianceFrameworkSummary,
  formatDateTime,
} from '@qhse/shared';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import {
  Button,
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
import { complianceFrameworkPath, complianceVersionPath } from '../../app/navigation';
import { deviceTimeZone, getCurrentLocale } from '../../i18n';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { ListStates } from '../access/ListStates';
import {
  complianceKeys,
  createFramework,
  FRAMEWORK_PAGE_SIZE,
  type FrameworkFilters,
  listFrameworks,
} from './api';
import { describeComplianceError } from './errors';

const linkClass =
  'inline-flex min-h-touch items-center font-semibold text-primary underline underline-offset-4';

/** `/compliance-frameworks`: the frameworks of the tenant, with their version in force. */
export default function FrameworksPage() {
  const { t } = useTranslation();
  usePageTitle(t('compliance.frameworks.title'));
  const locale = getCurrentLocale();
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState<FrameworkFilters>({ status: 'ACTIVE', search: '' });
  const [creating, setCreating] = useState(false);
  const list = useQuery({
    queryKey: complianceKeys.list(filters, page),
    queryFn: ({ signal }) => listFrameworks(filters, page, signal),
    placeholderData: keepPreviousData,
  });
  const filter = (change: Partial<FrameworkFilters>) => {
    setFilters((before) => ({ ...before, ...change }));
    setPage(1);
  };

  const columns: DataTableColumn<ComplianceFrameworkSummary>[] = [
    {
      key: 'code',
      header: t('compliance.columns.code'),
      className: 'font-mono whitespace-nowrap',
      cell: (item) => (
        <Link to={complianceFrameworkPath(item.id)} className={linkClass}>
          {item.code}
        </Link>
      ),
    },
    { key: 'title', header: t('compliance.columns.title'), cell: (item) => item.title },
    {
      key: 'kind',
      header: t('compliance.columns.kind'),
      cell: (item) => t(`compliance.kinds.${item.kind}`),
    },
    {
      key: 'published',
      header: t('compliance.columns.published'),
      cell: (item) =>
        item.published
          ? t('compliance.versionSince', {
              number: item.published.number,
              label: item.published.label,
              count: item.published.requirements,
              date: formatDateTime(item.published.publishedAt, {
                locale,
                timeZone: deviceTimeZone(),
              }),
            })
          : t('compliance.nonePublished'),
    },
    {
      key: 'draft',
      header: t('compliance.columns.draft'),
      cell: (item) =>
        item.draft ? (
          <Link to={complianceVersionPath(item.id, item.draft.id)} className={linkClass}>
            {t('compliance.versionNumber', { number: item.draft.number })}
          </Link>
        ) : (
          '—'
        ),
    },
  ];

  return (
    <>
      <PageHeader
        title={t('compliance.frameworks.title')}
        description={t('compliance.frameworks.description')}
        actions={<Button onClick={() => setCreating(true)}>{t('compliance.create.open')}</Button>}
      />
      <Notice tone="info">{t('compliance.frameworks.contentNotice')}</Notice>
      <SearchBar
        label={t('compliance.filters.search')}
        submitLabel={t('compliance.filters.submit')}
        onSearch={(search) => filter({ search })}
      >
        <SelectField
          size="md"
          label={t('compliance.filters.status')}
          value={filters.status}
          onChange={(event) => filter({ status: event.target.value as FrameworkFilters['status'] })}
        >
          {COMPLIANCE_FRAMEWORK_STATUSES.map((status) => (
            <option key={status} value={status}>
              {t(`compliance.statuses.${status}`)}
            </option>
          ))}
        </SelectField>
      </SearchBar>
      <ListStates
        isPending={list.isPending}
        error={list.error}
        isEmpty={list.data?.items.length === 0}
        emptyTitle={t('compliance.frameworks.emptyTitle')}
        emptyDescription={t('compliance.frameworks.emptyBody')}
        onRetry={() => void list.refetch()}
      >
        <DataTable
          caption={t('compliance.frameworks.title')}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(item) => item.id}
          minWidth="48rem"
        />
        <Pagination
          page={page}
          pageSize={FRAMEWORK_PAGE_SIZE}
          total={list.data?.total ?? 0}
          onChange={setPage}
        />
      </ListStates>
      {creating ? <CreateDialog onClose={() => setCreating(false)} /> : null}
    </>
  );
}

/** Creates a framework (code, kind, title) with an empty first draft, then opens the draft. */
function CreateDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const keys = useRef(new IdempotencyKeys()).current;
  const clientId = useRef(newClientId()).current;
  const [code, setCode] = useState('');
  const [kind, setKind] = useState<ComplianceFrameworkKind>('INTERNAL');
  const [title, setTitle] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const normalized = code.trim().toUpperCase();
  const codeError = !normalized
    ? t('compliance.fields.required')
    : COMPLIANCE_CODE_PATTERN.test(normalized)
      ? undefined
      : t('compliance.fields.codeInvalid');
  const titleError = title.trim() ? undefined : t('compliance.fields.required');
  const create = useMutation({
    mutationFn: () => {
      const body = { id: clientId, code: normalized, kind, title: title.trim() };
      return createFramework(body, keys.keyFor(['create', body]));
    },
    onSuccess: (framework) => {
      const draft = framework.draft;
      void navigate(
        draft
          ? complianceVersionPath(framework.id, draft.id)
          : complianceFrameworkPath(framework.id),
      );
    },
  });
  return (
    <Dialog
      open
      title={t('compliance.create.title')}
      description={t('compliance.create.description')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={create.isPending}>
            {t('compliance.cancel')}
          </Button>
          <Button
            loading={create.isPending}
            onClick={() => {
              if (codeError || titleError) {
                setShowErrors(true);
                return;
              }
              create.mutate();
            }}
          >
            {t('compliance.create.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <TextField
          label={t('compliance.fields.code')}
          hint={t('compliance.fields.codeHint')}
          value={code}
          maxLength={COMPLIANCE_CODE_MAX_LENGTH}
          disabled={create.isPending}
          error={showErrors ? codeError : undefined}
          onChange={(event) => setCode(event.target.value)}
        />
        <SelectField
          label={t('compliance.fields.kind')}
          value={kind}
          disabled={create.isPending}
          onChange={(event) => setKind(event.target.value as ComplianceFrameworkKind)}
        >
          {COMPLIANCE_FRAMEWORK_KINDS.map((value) => (
            <option key={value} value={value}>
              {t(`compliance.kinds.${value}`)}
            </option>
          ))}
        </SelectField>
        <TextField
          label={t('compliance.fields.title')}
          value={title}
          maxLength={COMPLIANCE_TITLE_MAX_LENGTH}
          disabled={create.isPending}
          error={showErrors ? titleError : undefined}
          onChange={(event) => setTitle(event.target.value)}
        />
        <div role="alert">
          {create.error ? (
            <Notice tone="danger">{describeComplianceError(create.error, t)}</Notice>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
