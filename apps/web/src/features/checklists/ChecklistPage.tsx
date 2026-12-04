import {
  CHECKLIST_ACTIONS_REQUIRING_REASON,
  CHECKLIST_REASON_MAX_LENGTH,
  type ChecklistAction,
  type ChecklistLabels,
  type ChecklistStatus,
  type ChecklistVersionStatus,
  type ChecklistVersionSummary,
  type ChecklistView,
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
import { checklistVersionPath, ROUTES } from '../../app/navigation';
import { deviceTimeZone, getCurrentLocale } from '../../i18n';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { useUnsavedChangesWarning } from '../../lib/hooks/useUnsavedChangesWarning';
import { ListStates } from '../access/ListStates';
import {
  applyChecklistTransition,
  checklistKeys,
  createDraft,
  getChecklist,
  getChecklistHistory,
  updateChecklist,
} from './api';
import { placeName, textIn, TITLE_MAX_LENGTH } from './ChecklistsPage';
import { describeChecklistError } from './errors';

const VERSION_TONES: Record<ChecklistVersionStatus, StatusTone> = {
  DRAFT: 'info',
  PUBLISHED: 'success',
  RETIRED: 'neutral',
};
const STATUS_TONES: Record<ChecklistStatus, StatusTone> = {
  ACTIVE: 'success',
  ARCHIVED: 'neutral',
};

export function VersionStatusBadge({ status }: { status: ChecklistVersionStatus }) {
  const { t } = useTranslation();
  return <Badge tone={VERSION_TONES[status]}>{t(`checklists.versionStatuses.${status}`)}</Badge>;
}

/** Zone the dates of a template are shown in: its site's, or the device's for the tenant's. */
export function zoneOf(template: { site: { timeZone: string } | null }): string {
  return template.site?.timeZone ?? deviceTimeZone();
}

export function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-sm text-fg-muted">{label}</dt>
      <dd className="mt-1 text-fg">{children}</dd>
    </div>
  );
}

/** `/checklists/:id`: a template, its versions and its history. */
export default function ChecklistPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const locale = getCurrentLocale();
  const checklist = useQuery({
    queryKey: checklistKeys.detail(id),
    queryFn: ({ signal }) => getChecklist(id, signal),
  });
  const data = checklist.data;
  const title = data ? `${data.number} — ${textIn(data.title, locale, '')}` : '…';
  usePageTitle(title);
  return (
    <>
      <PageHeader
        title={title}
        actions={
          <Link to={ROUTES.checklists} className={buttonClasses({ variant: 'secondary' })}>
            {t('checklists.back')}
          </Link>
        }
      />
      <ListStates
        isPending={checklist.isPending}
        error={checklist.error}
        isEmpty={false}
        emptyTitle=""
        onRetry={() => void checklist.refetch()}
      >
        {data ? (
          <div className="flex flex-col gap-6">
            <SummaryCard checklist={data} />
            {data.canManage ? <TitleCard key={String(data.version)} checklist={data} /> : null}
            <VersionsCard checklist={data} />
            <HistoryCard checklist={data} />
          </div>
        ) : null}
      </ListStates>
    </>
  );
}

/** Keeps every view of the template in step with what the server answered. */
function useChecklistUpdated() {
  const queryClient = useQueryClient();
  return (updated: ChecklistView) => {
    queryClient.setQueryData(checklistKeys.detail(updated.id), updated);
    void queryClient.invalidateQueries({ queryKey: checklistKeys.history(updated.id) });
    void queryClient.invalidateQueries({ queryKey: [...checklistKeys.all, 'list'] });
    // Whether a draft can still change follows the template's status.
    void queryClient.invalidateQueries({ queryKey: [...checklistKeys.all, 'version', updated.id] });
  };
}

function SummaryCard({ checklist }: { checklist: ChecklistView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const [transition, setTransition] = useState<ChecklistAction | null>(null);
  const date = (iso: string) => formatDateTime(iso, { locale, timeZone: zoneOf(checklist) });
  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Badge tone={STATUS_TONES[checklist.status]}>
          {t(`checklists.statuses.${checklist.status}`)}
        </Badge>
        {checklist.availableActions.length > 0 ? (
          <div className="flex flex-wrap gap-3">
            {checklist.availableActions.map((action) => (
              <Button key={action} variant="secondary" onClick={() => setTransition(action)}>
                {t(`checklists.actions.${action}.label`)}
              </Button>
            ))}
          </div>
        ) : null}
      </div>
      <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
        {SUPPORTED_LOCALES.map((language) => (
          <Item
            key={language}
            label={t('checklists.fields.titleIn', {
              language: t(`checklists.languages.${language}`),
            })}
          >
            {checklist.title[language]}
          </Item>
        ))}
        <Item label={t('checklists.fields.place')}>{placeName(checklist.site, t)}</Item>
        <Item label={t('checklists.fields.inUse')}>
          {checklist.published
            ? t('checklists.versionSince', {
                number: checklist.published.number,
                count: checklist.published.points,
                date: date(checklist.published.publishedAt),
              })
            : t('checklists.nonePublished')}
        </Item>
        <Item label={t('checklists.fields.createdBy')}>
          {t('checklists.fields.byOn', {
            email: checklist.createdBy,
            date: date(checklist.createdAt),
          })}
        </Item>
        {checklist.archivedAt ? (
          <Item label={t('checklists.fields.archivedAt')}>{date(checklist.archivedAt)}</Item>
        ) : null}
      </dl>
      {checklist.site === null ? (
        <p className="mt-4 text-sm text-fg-muted">
          {t('checklists.timesShownIn', { zone: zoneOf(checklist) })}
        </p>
      ) : null}
      {transition ? (
        <TransitionDialog
          checklist={checklist}
          transition={transition}
          onClose={() => setTransition(null)}
        />
      ) : null}
    </Card>
  );
}

function TransitionDialog({
  checklist,
  transition,
  onClose,
}: {
  checklist: ChecklistView;
  transition: ChecklistAction;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const updated = useChecklistUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const needsReason = CHECKLIST_ACTIONS_REQUIRING_REASON.includes(transition);
  const [reason, setReason] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const apply = useMutation({
    mutationFn: () => {
      const body = {
        action: transition,
        version: checklist.version,
        ...(needsReason ? { reason: reason.trim() } : {}),
      };
      return applyChecklistTransition(
        checklist.id,
        body,
        keys.keyFor(['transition', checklist.id, body]),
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
      title={t(`checklists.actions.${transition}.title`, { number: checklist.number })}
      description={t(`checklists.actions.${transition}.description`)}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={apply.isPending}>
            {t('checklists.cancel')}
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
            {t(`checklists.actions.${transition}.confirm`)}
          </Button>
        </>
      }
    >
      {needsReason ? (
        <TextAreaField
          label={t('checklists.actions.reason')}
          value={reason}
          rows={4}
          maxLength={CHECKLIST_REASON_MAX_LENGTH}
          disabled={apply.isPending}
          error={showErrors && !reason.trim() ? t('checklists.actions.reasonMissing') : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
      ) : null}
      <div role="alert">
        {apply.error ? (
          <Notice tone="danger">{describeChecklistError(apply.error, t)}</Notice>
        ) : null}
      </div>
    </Dialog>
  );
}

/** Renames the template, in every language, with the version that was read. */
function TitleCard({ checklist }: { checklist: ChecklistView }) {
  const { t } = useTranslation();
  const updated = useChecklistUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const [title, setTitle] = useState<ChecklistLabels>(checklist.title);
  const dirty = SUPPORTED_LOCALES.some((locale) => title[locale] !== checklist.title[locale]);
  const missing = SUPPORTED_LOCALES.filter((locale) => !title[locale].trim());
  const { blocker } = useUnsavedChangesWarning(dirty);
  const save = useMutation({
    mutationFn: () => {
      const body = {
        version: checklist.version,
        title: Object.fromEntries(
          SUPPORTED_LOCALES.map((locale) => [locale, title[locale].trim()]),
        ) as ChecklistLabels,
      };
      return updateChecklist(checklist.id, body, keys.keyFor(['rename', body]));
    },
    onSuccess: (result) => {
      keys.reset();
      updated(result);
    },
  });
  return (
    <Card title={t('checklists.rename.title')}>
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
              label={t('checklists.fields.titleIn', {
                language: t(`checklists.languages.${locale}`),
              })}
              value={title[locale]}
              maxLength={TITLE_MAX_LENGTH}
              disabled={save.isPending}
              error={missing.includes(locale) ? t('checklists.fields.titleMissing') : undefined}
              onChange={(event) =>
                setTitle((before) => ({ ...before, [locale]: event.target.value }))
              }
            />
          ))}
        </div>
        <div role="alert">
          {save.error ? (
            <Notice tone="danger">{describeChecklistError(save.error, t)}</Notice>
          ) : null}
        </div>
        <div>
          <Button type="submit" loading={save.isPending} disabled={!dirty || missing.length > 0}>
            {t('checklists.rename.save')}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function VersionsCard({ checklist }: { checklist: ChecklistView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const clientId = useRef(newClientId()).current;
  const draft = useMutation({
    mutationFn: () =>
      createDraft(checklist.id, { id: clientId }, keys.keyFor(['draft', checklist.id])),
    onSuccess: (version) => {
      void queryClient.invalidateQueries({ queryKey: checklistKeys.all });
      void navigate(checklistVersionPath(checklist.id, version.id));
    },
  });
  const date = (iso: string | null) =>
    iso ? formatDateTime(iso, { locale, timeZone: zoneOf(checklist) }) : '—';
  const columns: DataTableColumn<ChecklistVersionSummary>[] = [
    {
      key: 'number',
      header: t('checklists.columns.version'),
      cell: (item) => (
        <Link
          to={checklistVersionPath(checklist.id, item.id)}
          className="inline-flex min-h-touch items-center font-semibold text-primary underline underline-offset-4"
        >
          {t('checklists.versionNumber', { number: item.number })}
        </Link>
      ),
    },
    {
      key: 'status',
      header: t('checklists.columns.status'),
      cell: (item) => <VersionStatusBadge status={item.status} />,
    },
    {
      key: 'created',
      header: t('checklists.columns.created'),
      cell: (item) => date(item.createdAt),
    },
    {
      key: 'publishedAt',
      header: t('checklists.columns.publishedAt'),
      cell: (item) => date(item.publishedAt),
    },
    {
      key: 'retiredAt',
      header: t('checklists.columns.retiredAt'),
      cell: (item) => date(item.retiredAt),
    },
  ];
  return (
    <Card
      title={t('checklists.versions.title')}
      aside={
        checklist.canManage && !checklist.draft ? (
          <Button loading={draft.isPending} onClick={() => draft.mutate()}>
            {t('checklists.versions.newDraft')}
          </Button>
        ) : undefined
      }
    >
      <p className="mb-4 text-fg-muted">{t('checklists.versions.hint')}</p>
      <div role="alert">
        {draft.error ? (
          <Notice tone="danger">{describeChecklistError(draft.error, t)}</Notice>
        ) : null}
      </div>
      <DataTable
        caption={t('checklists.versions.title')}
        columns={columns}
        rows={checklist.versions}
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

function HistoryCard({ checklist }: { checklist: ChecklistView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const history = useQuery({
    queryKey: checklistKeys.history(checklist.id),
    queryFn: ({ signal }) => getChecklistHistory(checklist.id, signal),
  });
  return (
    <Card title={t('checklists.history.title')}>
      <ListStates
        isPending={history.isPending}
        error={history.error}
        isEmpty={history.data?.length === 0}
        emptyTitle={t('checklists.history.empty')}
        onRetry={() => void history.refetch()}
      >
        <ol className="flex flex-col gap-4 border-l-2 border-line pl-4">
          {history.data?.map((entry) => {
            const event = entry.action.replace(/^checklist\./, '');
            return (
              <li key={entry.id} className="flex flex-col gap-1">
                <p className="font-medium text-fg">
                  {KNOWN_EVENTS.has(event)
                    ? t(`checklists.history.${event as 'created'}`, {
                        number: entry.versionNumber ?? '?',
                      })
                    : entry.action}
                </p>
                {entry.reason ? (
                  <p className="break-words whitespace-pre-wrap text-fg">
                    {t('checklists.history.reason', { reason: entry.reason })}
                  </p>
                ) : null}
                <p className="text-sm text-fg-muted">
                  {formatDateTime(entry.occurredAt, { locale, timeZone: zoneOf(checklist) })}
                  {' · '}
                  {entry.actorEmail ?? t('checklists.history.system')}
                </p>
              </li>
            );
          })}
        </ol>
      </ListStates>
    </Card>
  );
}
