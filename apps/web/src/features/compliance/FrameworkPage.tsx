import {
  COMPLIANCE_FRAMEWORK_ACTIONS_REQUIRING_REASON,
  COMPLIANCE_FRAMEWORK_KINDS,
  COMPLIANCE_REASON_MAX_LENGTH,
  COMPLIANCE_TITLE_MAX_LENGTH,
  type ComplianceFrameworkAction,
  type ComplianceFrameworkKind,
  type ComplianceFrameworkStatus,
  type ComplianceFrameworkView,
  type ComplianceVersionStatus,
  type ComplianceVersionSummary,
  formatDateTime,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Badge,
  Button,
  buttonClasses,
  Card,
  DataTable,
  type DataTableColumn,
  Dialog,
  Notice,
  PageHeader,
  SelectField,
  type StatusTone,
  TextAreaField,
  TextField,
} from '../../components/ui';
import { UnsavedChangesDialog } from '../../components/UnsavedChangesDialog';
import { complianceVersionPath, ROUTES } from '../../app/navigation';
import { deviceTimeZone, getCurrentLocale } from '../../i18n';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { useUnsavedChangesWarning } from '../../lib/hooks/useUnsavedChangesWarning';
import { ListStates } from '../access/ListStates';
import {
  applyFrameworkTransition,
  complianceKeys,
  createDraft,
  getFramework,
  getFrameworkHistory,
  updateFramework,
} from './api';
import { describeComplianceError } from './errors';

const VERSION_TONES: Record<ComplianceVersionStatus, StatusTone> = {
  DRAFT: 'info',
  PUBLISHED: 'success',
  RETIRED: 'neutral',
};
const STATUS_TONES: Record<ComplianceFrameworkStatus, StatusTone> = {
  ACTIVE: 'success',
  ARCHIVED: 'neutral',
};

export function VersionStatusBadge({ status }: { status: ComplianceVersionStatus }) {
  const { t } = useTranslation();
  return <Badge tone={VERSION_TONES[status]}>{t(`compliance.versionStatuses.${status}`)}</Badge>;
}

export function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-fg-muted">{label}</dt>
      <dd className="mt-1 break-words text-fg">{children}</dd>
    </div>
  );
}

/** Frameworks belong to the whole tenant: their times are shown in the device's zone. */
export const useDate = () => {
  const locale = getCurrentLocale();
  return (iso: string | null) =>
    iso ? formatDateTime(iso, { locale, timeZone: deviceTimeZone() }) : '—';
};

/** `/compliance-frameworks/:id`: a framework, its versions and its history. */
export default function FrameworkPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const framework = useQuery({
    queryKey: complianceKeys.detail(id),
    queryFn: ({ signal }) => getFramework(id, signal),
  });
  const data = framework.data;
  const title = data ? `${data.code} — ${data.title}` : '…';
  usePageTitle(title);
  return (
    <>
      <PageHeader
        title={title}
        actions={
          <Link
            to={ROUTES.complianceFrameworks}
            className={buttonClasses({ variant: 'secondary' })}
          >
            {t('compliance.back')}
          </Link>
        }
      />
      <ListStates
        isPending={framework.isPending}
        error={framework.error}
        isEmpty={false}
        emptyTitle=""
        onRetry={() => void framework.refetch()}
      >
        {data ? (
          <div className="flex flex-col gap-6">
            <SummaryCard framework={data} />
            {data.status === 'ACTIVE' ? (
              <DescribeCard key={String(data.version)} framework={data} />
            ) : null}
            <VersionsCard framework={data} />
            <HistoryCard framework={data} />
          </div>
        ) : null}
      </ListStates>
    </>
  );
}

/** Keeps every view of the framework in step with what the server answered. */
function useFrameworkUpdated() {
  const queryClient = useQueryClient();
  return (updated: ComplianceFrameworkView) => {
    queryClient.setQueryData(complianceKeys.detail(updated.id), updated);
    void queryClient.invalidateQueries({ queryKey: complianceKeys.history(updated.id) });
    void queryClient.invalidateQueries({ queryKey: [...complianceKeys.all, 'frameworks'] });
    // Whether a draft can still change follows the framework's status.
    void queryClient.invalidateQueries({
      queryKey: [...complianceKeys.all, 'version', updated.id],
    });
  };
}

function SummaryCard({ framework }: { framework: ComplianceFrameworkView }) {
  const { t } = useTranslation();
  const date = useDate();
  const [transition, setTransition] = useState<ComplianceFrameworkAction | null>(null);
  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Badge tone={STATUS_TONES[framework.status]}>
          {t(`compliance.statuses.${framework.status}`)}
        </Badge>
        {framework.availableActions.length > 0 ? (
          <div className="flex flex-wrap gap-3">
            {framework.availableActions.map((action) => (
              <Button key={action} variant="secondary" onClick={() => setTransition(action)}>
                {t(`compliance.actions.${action}.label`)}
              </Button>
            ))}
          </div>
        ) : null}
      </div>
      <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
        <Item label={t('compliance.fields.code')}>
          <span className="font-mono">{framework.code}</span>
        </Item>
        <Item label={t('compliance.fields.kind')}>{t(`compliance.kinds.${framework.kind}`)}</Item>
        <Item label={t('compliance.fields.inForce')}>
          {framework.published
            ? t('compliance.versionSince', {
                number: framework.published.number,
                label: framework.published.label,
                count: framework.published.requirements,
                date: date(framework.published.publishedAt),
              })
            : t('compliance.nonePublished')}
        </Item>
        <Item label={t('compliance.fields.createdBy')}>
          {t('compliance.fields.byOn', {
            email: framework.createdBy,
            date: date(framework.createdAt),
          })}
        </Item>
        {framework.archivedAt ? (
          <Item label={t('compliance.fields.archivedAt')}>{date(framework.archivedAt)}</Item>
        ) : null}
      </dl>
      <p className="mt-4 text-sm text-fg-muted">
        {t('compliance.timesShownIn', { zone: deviceTimeZone() })}
      </p>
      {transition ? (
        <TransitionDialog
          framework={framework}
          transition={transition}
          onClose={() => setTransition(null)}
        />
      ) : null}
    </Card>
  );
}

function TransitionDialog({
  framework,
  transition,
  onClose,
}: {
  framework: ComplianceFrameworkView;
  transition: ComplianceFrameworkAction;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const updated = useFrameworkUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const needsReason = COMPLIANCE_FRAMEWORK_ACTIONS_REQUIRING_REASON.includes(transition);
  const [reason, setReason] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const apply = useMutation({
    mutationFn: () => {
      const body = {
        action: transition,
        version: framework.version,
        ...(needsReason ? { reason: reason.trim() } : {}),
      };
      return applyFrameworkTransition(
        framework.id,
        body,
        keys.keyFor(['transition', framework.id, body]),
      );
    },
    onSuccess: (result) => {
      keys.reset();
      updated(result);
      onClose();
    },
  });
  return (
    <Dialog
      open
      title={t(`compliance.actions.${transition}.title`, { code: framework.code })}
      description={t(`compliance.actions.${transition}.description`)}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={apply.isPending}>
            {t('compliance.cancel')}
          </Button>
          <Button
            loading={apply.isPending}
            onClick={() => {
              if (needsReason && !reason.trim()) {
                setShowErrors(true);
                return;
              }
              apply.mutate();
            }}
          >
            {t(`compliance.actions.${transition}.confirm`)}
          </Button>
        </>
      }
    >
      {needsReason ? (
        <TextAreaField
          label={t('compliance.fields.reason')}
          value={reason}
          rows={4}
          maxLength={COMPLIANCE_REASON_MAX_LENGTH}
          disabled={apply.isPending}
          error={showErrors && !reason.trim() ? t('compliance.fields.required') : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
      ) : null}
      <div role="alert">
        {apply.error ? (
          <Notice tone="danger">{describeComplianceError(apply.error, t)}</Notice>
        ) : null}
      </div>
    </Dialog>
  );
}

/** Changes the title and kind of the framework; its code never changes. */
function DescribeCard({ framework }: { framework: ComplianceFrameworkView }) {
  const { t } = useTranslation();
  const updated = useFrameworkUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const [title, setTitle] = useState(framework.title);
  const [kind, setKind] = useState<ComplianceFrameworkKind>(framework.kind);
  const dirty = title !== framework.title || kind !== framework.kind;
  const missing = !title.trim();
  const { blocker } = useUnsavedChangesWarning(dirty);
  const save = useMutation({
    mutationFn: () => {
      const body = { version: framework.version, title: title.trim(), kind };
      return updateFramework(framework.id, body, keys.keyFor(['describe', body]));
    },
    onSuccess: (result) => {
      keys.reset();
      updated(result);
    },
  });
  return (
    <Card title={t('compliance.describe.title')}>
      <UnsavedChangesDialog blocker={blocker} />
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (dirty && !missing) save.mutate();
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label={t('compliance.fields.title')}
            value={title}
            maxLength={COMPLIANCE_TITLE_MAX_LENGTH}
            disabled={save.isPending}
            error={missing ? t('compliance.fields.required') : undefined}
            onChange={(event) => setTitle(event.target.value)}
          />
          <SelectField
            label={t('compliance.fields.kind')}
            value={kind}
            disabled={save.isPending}
            onChange={(event) => setKind(event.target.value as ComplianceFrameworkKind)}
          >
            {COMPLIANCE_FRAMEWORK_KINDS.map((value) => (
              <option key={value} value={value}>
                {t(`compliance.kinds.${value}`)}
              </option>
            ))}
          </SelectField>
        </div>
        <div role="alert">
          {save.error ? (
            <Notice tone="danger">{describeComplianceError(save.error, t)}</Notice>
          ) : null}
        </div>
        <div>
          <Button type="submit" loading={save.isPending} disabled={!dirty || missing}>
            {t('compliance.describe.save')}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function VersionsCard({ framework }: { framework: ComplianceFrameworkView }) {
  const { t } = useTranslation();
  const date = useDate();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const clientId = useRef(newClientId()).current;
  const draft = useMutation({
    mutationFn: () =>
      createDraft(framework.id, { id: clientId }, keys.keyFor(['draft', framework.id])),
    onSuccess: (version) => {
      void queryClient.invalidateQueries({ queryKey: complianceKeys.all });
      void navigate(complianceVersionPath(framework.id, version.id));
    },
  });
  const columns: DataTableColumn<ComplianceVersionSummary>[] = [
    {
      key: 'number',
      header: t('compliance.columns.version'),
      cell: (item) => (
        <Link
          to={complianceVersionPath(framework.id, item.id)}
          className="inline-flex min-h-touch items-center font-semibold text-primary underline underline-offset-4"
        >
          {t('compliance.versionNumber', { number: item.number })}
        </Link>
      ),
    },
    { key: 'label', header: t('compliance.columns.label'), cell: (item) => item.label || '—' },
    {
      key: 'status',
      header: t('compliance.columns.status'),
      cell: (item) => <VersionStatusBadge status={item.status} />,
    },
    {
      key: 'publishedAt',
      header: t('compliance.columns.publishedAt'),
      cell: (item) => date(item.publishedAt),
    },
    {
      key: 'retiredAt',
      header: t('compliance.columns.retiredAt'),
      cell: (item) => date(item.retiredAt),
    },
  ];
  return (
    <Card
      title={t('compliance.versions.title')}
      aside={
        framework.status === 'ACTIVE' && !framework.draft ? (
          <Button loading={draft.isPending} onClick={() => draft.mutate()}>
            {t('compliance.versions.newDraft')}
          </Button>
        ) : undefined
      }
    >
      <p className="mb-4 text-fg-muted">{t('compliance.versions.hint')}</p>
      <div role="alert">
        {draft.error ? (
          <Notice tone="danger">{describeComplianceError(draft.error, t)}</Notice>
        ) : null}
      </div>
      <DataTable
        caption={t('compliance.versions.title')}
        columns={columns}
        rows={framework.versions}
        rowKey={(item) => item.id}
        minWidth="40rem"
      />
    </Card>
  );
}

const KNOWN_EVENTS = new Set([
  'framework_created',
  'framework_updated',
  'framework_archived',
  'framework_restored',
  'draft_created',
  'draft_updated',
  'version_published',
  'version_retired',
]);

function HistoryCard({ framework }: { framework: ComplianceFrameworkView }) {
  const { t } = useTranslation();
  const date = useDate();
  const history = useQuery({
    queryKey: complianceKeys.history(framework.id),
    queryFn: ({ signal }) => getFrameworkHistory(framework.id, signal),
  });
  return (
    <Card title={t('compliance.history.title')}>
      <ListStates
        isPending={history.isPending}
        error={history.error}
        isEmpty={history.data?.length === 0}
        emptyTitle={t('compliance.history.empty')}
        onRetry={() => void history.refetch()}
      >
        <ol className="flex flex-col gap-4 border-l-2 border-line pl-4">
          {history.data?.map((entry) => {
            const event = entry.action.replace(/^compliance\./, '');
            return (
              <li key={entry.id} className="flex flex-col gap-1">
                <p className="font-medium text-fg">
                  {KNOWN_EVENTS.has(event)
                    ? t(`compliance.history.${event as 'framework_created'}`, {
                        number: entry.versionNumber ?? '?',
                      })
                    : entry.action}
                </p>
                {entry.reason ? (
                  <p className="break-words whitespace-pre-wrap text-fg">
                    {t('compliance.history.reason', { reason: entry.reason })}
                  </p>
                ) : null}
                <p className="text-sm text-fg-muted">
                  {date(entry.occurredAt)}
                  {' · '}
                  {entry.actorEmail ?? t('compliance.history.system')}
                </p>
              </li>
            );
          })}
        </ol>
      </ListStates>
    </Card>
  );
}
