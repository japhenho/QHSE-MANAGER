import {
  PERMIT_TYPE_ACTIONS_REQUIRING_REASON,
  PERMIT_TYPE_REASON_MAX_LENGTH,
  type PermitTypeAction,
  type LocalizedLabels,
  type PermitTypeStatus,
  type PermitTypeVersionStatus,
  type PermitTypeVersionSummary,
  type PermitTypeView,
  formatDateTime,
  SUPPORTED_LOCALES,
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
  type StatusTone,
  TextAreaField,
  TextField,
} from '../../components/ui';
import { UnsavedChangesDialog } from '../../components/UnsavedChangesDialog';
import { permitTypeVersionPath, ROUTES } from '../../app/navigation';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { useUnsavedChangesWarning } from '../../lib/hooks/useUnsavedChangesWarning';
import { ListStates } from '../access/ListStates';
import {
  applyPermitTypeTransition,
  permitTypeKeys,
  createDraft,
  getPermitType,
  getPermitTypeHistory,
  updatePermitType,
} from './api';
import { placeName, TITLE_MAX_LENGTH, zoneOf } from './PermitTypesPage';
import { describePermitTypeError } from './errors';

const VERSION_TONES: Record<PermitTypeVersionStatus, StatusTone> = {
  DRAFT: 'info',
  PUBLISHED: 'success',
  RETIRED: 'neutral',
};
const STATUS_TONES: Record<PermitTypeStatus, StatusTone> = {
  ACTIVE: 'success',
  ARCHIVED: 'neutral',
};

export function VersionStatusBadge({ status }: { status: PermitTypeVersionStatus }) {
  const { t } = useTranslation();
  return <Badge tone={VERSION_TONES[status]}>{t(`permitTypes.versionStatuses.${status}`)}</Badge>;
}

export function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-sm text-fg-muted">{label}</dt>
      <dd className="mt-1 text-fg">{children}</dd>
    </div>
  );
}

/** `/permit-types/:id`: a permit type, its versions and its history. */
export default function PermitTypePage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const locale = getCurrentLocale();
  const permitType = useQuery({
    queryKey: permitTypeKeys.detail(id),
    queryFn: ({ signal }) => getPermitType(id, signal),
  });
  const data = permitType.data;
  const title = data ? `${data.code} — ${data.title[locale]}` : '…';
  usePageTitle(title);
  return (
    <>
      <PageHeader
        title={title}
        actions={
          <Link to={ROUTES.permitTypes} className={buttonClasses({ variant: 'secondary' })}>
            {t('permitTypes.back')}
          </Link>
        }
      />
      <ListStates
        isPending={permitType.isPending}
        error={permitType.error}
        isEmpty={false}
        emptyTitle=""
        onRetry={() => void permitType.refetch()}
      >
        {data ? (
          <div className="flex flex-col gap-6">
            <SummaryCard permitType={data} />
            {data.canManage ? <TitleCard key={String(data.version)} permitType={data} /> : null}
            <VersionsCard permitType={data} />
            <HistoryCard permitType={data} />
          </div>
        ) : null}
      </ListStates>
    </>
  );
}

/** Keeps every view of the permit type in step with what the server answered. */
function usePermitTypeUpdated() {
  const queryClient = useQueryClient();
  return (updated: PermitTypeView) => {
    queryClient.setQueryData(permitTypeKeys.detail(updated.id), updated);
    void queryClient.invalidateQueries({ queryKey: permitTypeKeys.history(updated.id) });
    void queryClient.invalidateQueries({ queryKey: [...permitTypeKeys.all, 'list'] });
    // Whether a draft can still change follows the permit type's status.
    void queryClient.invalidateQueries({
      queryKey: [...permitTypeKeys.all, 'version', updated.id],
    });
  };
}

function SummaryCard({ permitType }: { permitType: PermitTypeView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const [transition, setTransition] = useState<PermitTypeAction | null>(null);
  const date = (iso: string) => formatDateTime(iso, { locale, timeZone: zoneOf(permitType) });
  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Badge tone={STATUS_TONES[permitType.status]}>
          {t(`permitTypes.statuses.${permitType.status}`)}
        </Badge>
        {permitType.availableActions.length > 0 ? (
          <div className="flex flex-wrap gap-3">
            {permitType.availableActions.map((action) => (
              <Button key={action} variant="secondary" onClick={() => setTransition(action)}>
                {t(`permitTypes.actions.${action}.label`)}
              </Button>
            ))}
          </div>
        ) : null}
      </div>
      <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
        <Item label={t('permitTypes.fields.code')}>
          <span className="font-mono">{permitType.code}</span>
        </Item>
        {SUPPORTED_LOCALES.map((language) => (
          <Item
            key={language}
            label={t('permitTypes.fields.titleIn', {
              language: t(`permitTypes.languages.${language}`),
            })}
          >
            {permitType.title[language]}
          </Item>
        ))}
        <Item label={t('permitTypes.fields.place')}>{placeName(permitType.site, t)}</Item>
        <Item label={t('permitTypes.fields.inUse')}>
          {permitType.published
            ? t('permitTypes.versionSince', {
                number: permitType.published.number,
                date: date(permitType.published.publishedAt),
              })
            : t('permitTypes.nonePublished')}
        </Item>
        <Item label={t('permitTypes.fields.createdBy')}>
          {t('permitTypes.fields.byOn', {
            email: permitType.createdBy,
            date: date(permitType.createdAt),
          })}
        </Item>
        {permitType.archivedAt ? (
          <Item label={t('permitTypes.fields.archivedAt')}>{date(permitType.archivedAt)}</Item>
        ) : null}
      </dl>
      {permitType.site === null ? (
        <p className="mt-4 text-sm text-fg-muted">
          {t('permitTypes.timesShownIn', { zone: zoneOf(permitType) })}
        </p>
      ) : null}
      {transition ? (
        <TransitionDialog
          permitType={permitType}
          transition={transition}
          onClose={() => setTransition(null)}
        />
      ) : null}
    </Card>
  );
}

function TransitionDialog({
  permitType,
  transition,
  onClose,
}: {
  permitType: PermitTypeView;
  transition: PermitTypeAction;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const updated = usePermitTypeUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const needsReason = PERMIT_TYPE_ACTIONS_REQUIRING_REASON.includes(transition);
  const [reason, setReason] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const apply = useMutation({
    mutationFn: () => {
      const body = {
        action: transition,
        version: permitType.version,
        ...(needsReason ? { reason: reason.trim() } : {}),
      };
      return applyPermitTypeTransition(
        permitType.id,
        body,
        keys.keyFor(['transition', permitType.id, body]),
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
      title={t(`permitTypes.actions.${transition}.title`, { code: permitType.code })}
      description={t(`permitTypes.actions.${transition}.description`)}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={apply.isPending}>
            {t('permitTypes.cancel')}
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
            {t(`permitTypes.actions.${transition}.confirm`)}
          </Button>
        </>
      }
    >
      {needsReason ? (
        <TextAreaField
          label={t('permitTypes.actions.reason')}
          value={reason}
          rows={4}
          maxLength={PERMIT_TYPE_REASON_MAX_LENGTH}
          disabled={apply.isPending}
          error={showErrors && !reason.trim() ? t('permitTypes.actions.reasonMissing') : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
      ) : null}
      <div role="alert">
        {apply.error ? (
          <Notice tone="danger">{describePermitTypeError(apply.error, t)}</Notice>
        ) : null}
      </div>
    </Dialog>
  );
}

/** Renames the permit type, in every language, with the version that was read. */
function TitleCard({ permitType }: { permitType: PermitTypeView }) {
  const { t } = useTranslation();
  const updated = usePermitTypeUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const [title, setTitle] = useState<LocalizedLabels>(permitType.title);
  const dirty = SUPPORTED_LOCALES.some((locale) => title[locale] !== permitType.title[locale]);
  const missing = SUPPORTED_LOCALES.filter((locale) => !title[locale].trim());
  const { blocker } = useUnsavedChangesWarning(dirty);
  const save = useMutation({
    mutationFn: () => {
      const body = {
        version: permitType.version,
        title: Object.fromEntries(
          SUPPORTED_LOCALES.map((locale) => [locale, title[locale].trim()]),
        ) as LocalizedLabels,
      };
      return updatePermitType(permitType.id, body, keys.keyFor(['rename', body]));
    },
    onSuccess: (result) => {
      keys.reset();
      updated(result);
    },
  });
  return (
    <Card title={t('permitTypes.rename.title')}>
      <UnsavedChangesDialog blocker={blocker} />
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (dirty && missing.length === 0) save.mutate();
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          {SUPPORTED_LOCALES.map((locale) => (
            <TextField
              key={locale}
              label={t('permitTypes.fields.titleIn', {
                language: t(`permitTypes.languages.${locale}`),
              })}
              value={title[locale]}
              maxLength={TITLE_MAX_LENGTH}
              disabled={save.isPending}
              error={missing.includes(locale) ? t('permitTypes.fields.titleMissing') : undefined}
              onChange={(event) =>
                setTitle((before) => ({ ...before, [locale]: event.target.value }))
              }
            />
          ))}
        </div>
        <div role="alert">
          {save.error ? (
            <Notice tone="danger">{describePermitTypeError(save.error, t)}</Notice>
          ) : null}
        </div>
        <div>
          <Button type="submit" loading={save.isPending} disabled={!dirty || missing.length > 0}>
            {t('permitTypes.rename.save')}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function VersionsCard({ permitType }: { permitType: PermitTypeView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const clientId = useRef(newClientId()).current;
  const draft = useMutation({
    mutationFn: () =>
      createDraft(permitType.id, { id: clientId }, keys.keyFor(['draft', permitType.id])),
    onSuccess: (version) => {
      void queryClient.invalidateQueries({ queryKey: permitTypeKeys.all });
      void navigate(permitTypeVersionPath(permitType.id, version.id));
    },
  });
  const date = (iso: string | null) =>
    iso ? formatDateTime(iso, { locale, timeZone: zoneOf(permitType) }) : '—';
  const columns: DataTableColumn<PermitTypeVersionSummary>[] = [
    {
      key: 'number',
      header: t('permitTypes.columns.version'),
      cell: (item) => (
        <Link
          to={permitTypeVersionPath(permitType.id, item.id)}
          className="inline-flex min-h-touch items-center font-semibold text-primary underline underline-offset-4"
        >
          {t('permitTypes.versionNumber', { number: item.number })}
        </Link>
      ),
    },
    {
      key: 'status',
      header: t('permitTypes.columns.status'),
      cell: (item) => <VersionStatusBadge status={item.status} />,
    },
    {
      key: 'created',
      header: t('permitTypes.columns.created'),
      cell: (item) => date(item.createdAt),
    },
    {
      key: 'publishedAt',
      header: t('permitTypes.columns.publishedAt'),
      cell: (item) => date(item.publishedAt),
    },
    {
      key: 'retiredAt',
      header: t('permitTypes.columns.retiredAt'),
      cell: (item) => date(item.retiredAt),
    },
  ];
  return (
    <Card
      title={t('permitTypes.versions.title')}
      aside={
        permitType.canManage && !permitType.draft ? (
          <Button loading={draft.isPending} onClick={() => draft.mutate()}>
            {t('permitTypes.versions.newDraft')}
          </Button>
        ) : undefined
      }
    >
      <p className="mb-4 text-fg-muted">{t('permitTypes.versions.hint')}</p>
      <div role="alert">
        {draft.error ? (
          <Notice tone="danger">{describePermitTypeError(draft.error, t)}</Notice>
        ) : null}
      </div>
      <DataTable
        caption={t('permitTypes.versions.title')}
        columns={columns}
        rows={permitType.versions}
        rowKey={(item) => item.id}
        minWidth="40rem"
      />
    </Card>
  );
}

const KNOWN_EVENTS = new Set([
  'created',
  'updated',
  'archived',
  'restored',
  'draft_created',
  'draft_updated',
  'version_published',
  'version_retired',
]);

function HistoryCard({ permitType }: { permitType: PermitTypeView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const history = useQuery({
    queryKey: permitTypeKeys.history(permitType.id),
    queryFn: ({ signal }) => getPermitTypeHistory(permitType.id, signal),
  });
  return (
    <Card title={t('permitTypes.history.title')}>
      <ListStates
        isPending={history.isPending}
        error={history.error}
        isEmpty={history.data?.length === 0}
        emptyTitle={t('permitTypes.history.empty')}
        onRetry={() => void history.refetch()}
      >
        <ol className="flex flex-col gap-4 border-l-2 border-line pl-4">
          {history.data?.map((entry) => {
            const event = entry.action.replace(/^permit_type\./, '');
            return (
              <li key={entry.id} className="flex flex-col gap-1">
                <p className="font-medium text-fg">
                  {KNOWN_EVENTS.has(event)
                    ? t(`permitTypes.history.${event as 'created'}`, {
                        number: entry.versionNumber ?? '?',
                      })
                    : entry.action}
                </p>
                {entry.reason ? (
                  <p className="break-words whitespace-pre-wrap text-fg">
                    {t('permitTypes.history.reason', { reason: entry.reason })}
                  </p>
                ) : null}
                <p className="text-sm text-fg-muted">
                  {formatDateTime(entry.occurredAt, { locale, timeZone: zoneOf(permitType) })}
                  {' · '}
                  {entry.actorEmail ?? t('permitTypes.history.system')}
                </p>
              </li>
            );
          })}
        </ol>
      </ListStates>
    </Card>
  );
}
