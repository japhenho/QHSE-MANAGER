import {
  CAPA_ACTIONS_REQUIRING_REASON,
  CAPA_DESCRIPTION_MAX_LENGTH,
  CAPA_PRIORITIES,
  CAPA_REASON_MAX_LENGTH,
  CAPA_TITLE_MAX_LENGTH,
  CAPA_TYPES,
  type CapaAction,
  type CapaSource,
  type CapaPriority,
  type CapaType,
  type CapaView,
  formatCalendarDate,
  formatDateTime,
  PERMISSIONS,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import {
  Button,
  buttonClasses,
  Card,
  Dialog,
  Notice,
  PageHeader,
  SelectField,
  TextAreaField,
  TextField,
} from '../../components/ui';
import { PdfButton } from '../../components/PdfButton';
import { RecordAttachments, type RecordFileSource } from '../../components/RecordAttachments';
import { UnsavedChangesDialog } from '../../components/UnsavedChangesDialog';
import {
  emissionReadingPath,
  incidentPath,
  riskPath,
  ROUTES,
  spillPath,
} from '../../app/navigation';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys } from '../../lib/api';
import { usePermissions } from '../../lib/auth';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { useUnsavedChangesWarning } from '../../lib/hooks/useUnsavedChangesWarning';
import { ListStates } from '../access/ListStates';
import {
  addEvidence,
  applyActionTransition,
  capaKeys,
  getAction,
  getActionHistory,
  listEvidence,
  reassignAction,
  removeEvidence,
  requestEvidenceLink,
  updateAction,
} from './api';
import { CapaPriorityBadge, CapaStatusBadge, OverdueBadge } from './CapaBadges';
import { capaErrorReason, describeCapaError } from './errors';
import { OwnerField } from './OwnerField';

/** `/capa/:id`: the action, its follow-up, its description, its assignment, its history. */
export default function CapaActionPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const action = useQuery({
    queryKey: capaKeys.detail(id),
    queryFn: ({ signal }) => getAction(id, signal),
    // The forms are filled once from this data: never refresh it under the user.
    staleTime: Infinity,
  });
  const data = action.data;
  const title = data ? t('capa.pageTitle', { number: data.number, title: data.title }) : '…';
  usePageTitle(title);
  // One warning for the page (a router has one blocker): any form with unsaved input.
  const [dirty, setDirty] = useState({ description: false, assignment: false });
  const { blocker } = useUnsavedChangesWarning(dirty.description || dirty.assignment);
  const onDescriptionDirty = useCallback(
    (value: boolean) =>
      setDirty((before) =>
        before.description === value ? before : { ...before, description: value },
      ),
    [],
  );
  const onAssignmentDirty = useCallback(
    (value: boolean) =>
      setDirty((before) =>
        before.assignment === value ? before : { ...before, assignment: value },
      ),
    [],
  );

  return (
    <>
      <UnsavedChangesDialog blocker={blocker} />
      <PageHeader
        title={title}
        actions={
          <>
            {data ? (
              <PdfButton path={`/capa/${data.id}`} historyKey={capaKeys.history(data.id)} />
            ) : null}
            <Link to={ROUTES.capa} className={buttonClasses({ variant: 'secondary' })}>
              {t('capa.back')}
            </Link>
          </>
        }
      />
      <ListStates
        isPending={action.isPending}
        error={action.error}
        isEmpty={false}
        emptyTitle=""
        onRetry={() => void action.refetch()}
      >
        {data ? (
          <div className="flex flex-col gap-6">
            <Summary action={data} />
            <RequirementsCard action={data} />
            <FollowUpCard action={data} />
            <EvidenceCard action={data} />
            {data.canManage ? (
              <>
                <DescriptionCard
                  key={`d:${String(data.version)}`}
                  action={data}
                  onDirtyChange={onDescriptionDirty}
                />
                <AssignmentCard
                  key={`a:${String(data.version)}`}
                  action={data}
                  onDirtyChange={onAssignmentDirty}
                />
              </>
            ) : null}
            <HistoryCard action={data} />
          </div>
        ) : null}
      </ListStates>
    </>
  );
}

/** Keeps the screen in step with what the server answered. */
function useActionUpdated() {
  const queryClient = useQueryClient();
  return (updated: CapaView) => {
    queryClient.setQueryData(capaKeys.detail(updated.id), updated);
    void queryClient.invalidateQueries({ queryKey: capaKeys.history(updated.id) });
    // Whether evidence may still be added or removed follows the status.
    void queryClient.invalidateQueries({ queryKey: capaKeys.evidence(updated.id) });
    void queryClient.invalidateQueries({ queryKey: [...capaKeys.all, 'list'] });
    void queryClient.invalidateQueries({ queryKey: [...capaKeys.all, 'source'] });
  };
}

function Item({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? 'sm:col-span-2' : undefined}>
      <dt className="text-sm font-semibold text-fg-muted">{label}</dt>
      <dd className="break-words whitespace-pre-wrap text-fg">{children}</dd>
    </div>
  );
}

// ------------------------------------------------------------------ summary

/** The record the action comes from, a link when the caller may open it. */
function SourceLink({ source }: { source: CapaSource }) {
  const { t } = useTranslation();
  const can = usePermissions();
  // A finding has no page of its own: its reference names its inspection.
  if (source.type === 'INSPECTION_FINDING') {
    return t('capa.fields.findingSource', { number: source.reference });
  }
  // An audit finding likewise: its reference names its audit.
  if (source.type === 'AUDIT_FINDING') {
    return t('capa.fields.auditFindingSource', { number: source.reference });
  }
  // A check too: its reference names its equipment.
  if (source.type === 'EQUIPMENT_CHECK') {
    return t('capa.fields.equipmentCheckSource', { number: source.reference });
  }
  const [label, path, readable] =
    source.type === 'INCIDENT'
      ? [
          t('capa.fields.incidentSource', { number: source.reference }),
          incidentPath(source.id),
          can(PERMISSIONS.INCIDENT_READ, { anywhere: true }),
        ]
      : source.type === 'SPILL'
        ? [
            t('capa.fields.spillSource', { number: source.reference }),
            spillPath(source.id),
            can(PERMISSIONS.SPILL_READ, { anywhere: true }),
          ]
        : source.type === 'EMISSION_READING'
          ? [
              t('capa.fields.emissionReadingSource', { number: source.reference }),
              emissionReadingPath(source.id),
              can(PERMISSIONS.EMISSION_READ, { anywhere: true }),
            ]
          : [
              t('capa.fields.riskSource', { number: source.reference }),
              riskPath(source.id),
              can(PERMISSIONS.RISK_READ, { anywhere: true }),
            ];
  return readable ? (
    <Link to={path} className="font-semibold text-primary underline underline-offset-4">
      {label}
    </Link>
  ) : (
    label
  );
}

function Summary({ action }: { action: CapaView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const source = action.source;
  const date = (iso: string) => formatDateTime(iso, { locale, timeZone: action.siteTimeZone });
  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <CapaStatusBadge status={action.status} />
        <CapaPriorityBadge priority={action.priority} />
        <OverdueBadge overdue={action.overdue} />
      </div>
      <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
        <Item label={t('capa.fields.type')}>{t(`capa.types.${action.type}`)}</Item>
        <Item label={t('capa.columns.site')}>
          {t('incidents.siteOption', { company: action.companyName, site: action.siteName })}
        </Item>
        <Item label={t('capa.fields.owner')}>{action.owner.email}</Item>
        <Item label={t('capa.fields.dueDate')}>{formatCalendarDate(action.dueDate, locale)}</Item>
        <Item label={t('capa.fields.source')}>
          {source === null ? t('capa.fields.standalone') : <SourceLink source={source} />}
        </Item>
        <Item label={t('capa.fields.createdBy')}>{action.createdBy.email}</Item>
        {action.startedAt ? (
          <Item label={t('capa.fields.startedAt')}>{date(action.startedAt)}</Item>
        ) : null}
        {action.completedAt ? (
          <Item label={t('capa.fields.completedAt')}>{date(action.completedAt)}</Item>
        ) : null}
        {action.verification ? (
          <Item label={t('capa.fields.verification')}>
            {t('capa.fields.verifiedBy', {
              email: action.verification.by.email,
              date: date(action.verification.at),
            })}
          </Item>
        ) : null}
        {action.closedAt ? (
          <Item label={t('capa.fields.closedAt')}>{date(action.closedAt)}</Item>
        ) : null}
        <Item label={t('capa.fields.description')} wide>
          {action.description ?? '—'}
        </Item>
      </dl>
    </Card>
  );
}

// ------------------------------------------------------------------ closure rules

/** What the action needs before closure (master prompt 5.3), while it is still open. */
function RequirementsCard({ action }: { action: CapaView }) {
  const { t } = useTranslation();
  if (action.status === 'CLOSED' || action.status === 'CANCELLED') return null;
  const { evidence, verification } = action.requirements;
  return (
    <Card title={t('capa.requirements.title')}>
      <ul className="flex flex-col gap-2 text-fg">
        {evidence ? (
          <li>{t('capa.requirements.evidence', { count: action.evidenceCount })}</li>
        ) : null}
        {verification ? <li>{t('capa.requirements.verification')}</li> : null}
        {!evidence && !verification ? <li>{t('capa.requirements.none')}</li> : null}
      </ul>
    </Card>
  );
}

// ------------------------------------------------------------------ evidence

function EvidenceCard({ action }: { action: CapaView }) {
  const queryClient = useQueryClient();
  const source: RecordFileSource = {
    queryKey: capaKeys.evidence(action.id),
    list: (signal) => listEvidence(action.id, signal),
    add: (upload) => addEvidence(action.id, upload),
    remove: (itemId, key) => removeEvidence(action.id, itemId, key),
    link: (itemId) => requestEvidenceLink(action.id, itemId),
    errorReason: capaErrorReason,
    describeError: describeCapaError,
    // The count of evidence decides which transitions are open.
    onChanged: () => {
      void queryClient.invalidateQueries({ queryKey: capaKeys.detail(action.id) });
      void queryClient.invalidateQueries({ queryKey: capaKeys.history(action.id) });
    },
  };
  return (
    <RecordAttachments source={source} labels="capa.evidence" timeZone={action.siteTimeZone} />
  );
}

// ------------------------------------------------------------------ follow-up

function FollowUpCard({ action }: { action: CapaView }) {
  const { t } = useTranslation();
  const [transition, setTransition] = useState<CapaAction | null>(null);
  if (action.availableActions.length === 0) return null;
  return (
    <Card title={t('capa.actions.title')}>
      <div className="flex flex-wrap gap-3">
        {action.availableActions.map((item) => (
          <Button key={item} onClick={() => setTransition(item)}>
            {t(`capa.actions.${item}.label`)}
          </Button>
        ))}
      </div>
      {transition ? (
        <TransitionDialog
          action={action}
          transition={transition}
          onClose={() => setTransition(null)}
        />
      ) : null}
    </Card>
  );
}

function TransitionDialog({
  action,
  transition,
  onClose,
}: {
  action: CapaView;
  transition: CapaAction;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const updated = useActionUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const needsReason = CAPA_ACTIONS_REQUIRING_REASON.includes(transition);
  const [reason, setReason] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const apply = useMutation({
    mutationFn: () => {
      const body = {
        action: transition,
        version: action.version,
        ...(needsReason ? { reason: reason.trim() } : {}),
      };
      return applyActionTransition(action.id, body, keys.keyFor(['transition', action.id, body]));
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
      title={t(`capa.actions.${transition}.title`, { number: action.number })}
      description={t(`capa.actions.${transition}.description`)}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={apply.isPending}>
            {t('capa.cancel')}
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
            {t(`capa.actions.${transition}.confirm`)}
          </Button>
        </>
      }
    >
      {needsReason ? (
        <TextAreaField
          label={t(`capa.actions.${transition as 'complete'}.reason`)}
          value={reason}
          rows={4}
          maxLength={CAPA_REASON_MAX_LENGTH}
          disabled={apply.isPending}
          error={showErrors && !reason.trim() ? t('capa.actions.reasonMissing') : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
      ) : null}
      <div role="alert">
        {apply.error ? <Notice tone="danger">{describeCapaError(apply.error, t)}</Notice> : null}
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ description

interface DescriptionValues {
  type: CapaType;
  priority: CapaPriority;
  title: string;
  description: string;
}

/** Tells the page whether the form holds unsaved input. */
function useReportDirty(dirty: boolean, onDirtyChange: (dirty: boolean) => void) {
  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);
}

interface FormCardProps {
  action: CapaView;
  onDirtyChange: (dirty: boolean) => void;
}

function DescriptionCard({ action, onDirtyChange }: FormCardProps) {
  const { t } = useTranslation();
  const updated = useActionUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const initial: DescriptionValues = {
    type: action.type,
    priority: action.priority,
    title: action.title,
    description: action.description ?? '',
  };
  const [values, setValues] = useState(initial);
  const [showErrors, setShowErrors] = useState(false);
  /** Only what changed is sent, with the version that was read. */
  const changes = {
    ...(values.type === initial.type ? {} : { type: values.type }),
    ...(values.priority === initial.priority ? {} : { priority: values.priority }),
    ...(values.title.trim() === initial.title ? {} : { title: values.title.trim() }),
    ...(values.description.trim() === initial.description
      ? {}
      : { description: values.description.trim() || null }),
  };
  const dirty = Object.keys(changes).length > 0;
  const save = useMutation({
    mutationFn: () => {
      const body = { version: action.version, ...changes };
      return updateAction(action.id, body, keys.keyFor(['update', action.id, body]));
    },
    onSuccess: (result) => {
      keys.reset();
      updated(result);
    },
  });
  useReportDirty(dirty || save.isPending, onDirtyChange);
  const busy = save.isPending;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!values.title.trim()) {
      setShowErrors(true);
      return;
    }
    if (dirty) save.mutate();
  }

  return (
    <Card title={t('capa.edit.title')}>
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label={t('capa.fields.type')}
            value={values.type}
            disabled={busy}
            onChange={(event) => setValues({ ...values, type: event.target.value as CapaType })}
          >
            {CAPA_TYPES.map((type) => (
              <option key={type} value={type}>
                {t(`capa.types.${type}`)}
              </option>
            ))}
          </SelectField>
          <SelectField
            label={t('capa.fields.priority')}
            value={values.priority}
            disabled={busy}
            onChange={(event) =>
              setValues({ ...values, priority: event.target.value as CapaPriority })
            }
          >
            {CAPA_PRIORITIES.map((priority) => (
              <option key={priority} value={priority}>
                {t(`capa.priorities.${priority}`)}
              </option>
            ))}
          </SelectField>
        </div>
        <TextField
          label={t('capa.fields.title')}
          value={values.title}
          maxLength={CAPA_TITLE_MAX_LENGTH}
          disabled={busy}
          error={showErrors && !values.title.trim() ? t('capa.fields.required') : undefined}
          onChange={(event) => setValues({ ...values, title: event.target.value })}
        />
        <TextAreaField
          label={t('capa.fields.description')}
          hint={t('capa.fields.descriptionHint')}
          value={values.description}
          rows={4}
          maxLength={CAPA_DESCRIPTION_MAX_LENGTH}
          disabled={busy}
          onChange={(event) => setValues({ ...values, description: event.target.value })}
        />
        <div role="alert">
          {save.error ? <Notice tone="danger">{describeCapaError(save.error, t)}</Notice> : null}
        </div>
        <Button type="submit" className="self-start" loading={busy} disabled={!dirty}>
          {t('capa.edit.save')}
        </Button>
      </form>
    </Card>
  );
}

// ------------------------------------------------------------------ assignment

function AssignmentCard({ action, onDirtyChange }: FormCardProps) {
  const { t } = useTranslation();
  const updated = useActionUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const [ownerId, setOwnerId] = useState(action.owner.id);
  const [dueDate, setDueDate] = useState(action.dueDate);
  const [reason, setReason] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const changed = ownerId !== action.owner.id || dueDate !== action.dueDate;
  const save = useMutation({
    mutationFn: () => {
      const body = { version: action.version, ownerId, dueDate, reason: reason.trim() };
      return reassignAction(action.id, body, keys.keyFor(['assignment', action.id, body]));
    },
    onSuccess: (result) => {
      keys.reset();
      updated(result);
    },
  });
  useReportDirty(changed || reason.trim() !== '' || save.isPending, onDirtyChange);
  const busy = save.isPending;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!changed || !reason.trim() || !ownerId || !dueDate) {
      setShowErrors(true);
      return;
    }
    save.mutate();
  }

  return (
    <Card title={t('capa.assignment.title')}>
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
        <p className="text-sm text-fg-muted">{t('capa.assignment.change')}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <OwnerField
            siteId={action.siteId}
            value={ownerId}
            disabled={busy}
            onChange={setOwnerId}
          />
          <TextField
            type="date"
            label={t('capa.fields.dueDate')}
            hint={t('capa.fields.dueDateHint', { zone: action.siteTimeZone })}
            value={dueDate}
            disabled={busy}
            error={showErrors && !dueDate ? t('capa.fields.required') : undefined}
            onChange={(event) => setDueDate(event.target.value)}
          />
        </div>
        <TextAreaField
          label={t('capa.assignment.reason')}
          hint={t('capa.assignment.reasonHint')}
          value={reason}
          rows={3}
          maxLength={CAPA_REASON_MAX_LENGTH}
          disabled={busy}
          error={
            showErrors && changed && !reason.trim() ? t('capa.assignment.reasonMissing') : undefined
          }
          onChange={(event) => setReason(event.target.value)}
        />
        <div role="alert">
          {showErrors && !changed ? (
            <Notice tone="info">{t('capa.assignment.unchanged')}</Notice>
          ) : null}
          {save.error ? <Notice tone="danger">{describeCapaError(save.error, t)}</Notice> : null}
        </div>
        <Button type="submit" className="self-start" loading={busy}>
          {t('capa.assignment.save')}
        </Button>
      </form>
    </Card>
  );
}

// ------------------------------------------------------------------ history

const KNOWN_EVENTS = new Set([
  'created',
  'updated',
  'reassigned',
  'started',
  'completed',
  'verified_effective',
  'verified_ineffective',
  'closed',
  'cancelled',
  'reopened',
  'evidence_added',
  'evidence_removed',
  'evidence_download_link_issued',
  'pdf_generated',
]);

function HistoryCard({ action }: { action: CapaView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const history = useQuery({
    queryKey: capaKeys.history(action.id),
    queryFn: ({ signal }) => getActionHistory(action.id, signal),
  });
  return (
    <Card title={t('capa.history.title')}>
      <ListStates
        isPending={history.isPending}
        error={history.error}
        isEmpty={history.data?.length === 0}
        emptyTitle={t('capa.history.empty')}
        onRetry={() => void history.refetch()}
      >
        <ol className="flex flex-col gap-4 border-l-2 border-line pl-4">
          {history.data?.map((entry) => {
            const event = entry.action.replace(/^capa\./, '');
            // A reassignment keeps the status: only a real change of status is shown.
            const statusChanged = entry.toStatus !== null && entry.fromStatus !== entry.toStatus;
            return (
              <li key={entry.id} className="flex flex-col gap-1">
                <p className="font-medium text-fg">
                  {KNOWN_EVENTS.has(event) ? t(`capa.history.${event as 'created'}`) : entry.action}
                </p>
                {statusChanged && entry.toStatus ? (
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    {entry.fromStatus ? <CapaStatusBadge status={entry.fromStatus} /> : null}
                    <span aria-hidden="true">→</span>
                    <span className="sr-only">{t('capa.history.to')}</span>
                    <CapaStatusBadge status={entry.toStatus} />
                  </div>
                ) : null}
                {entry.reason ? (
                  <p className="break-words whitespace-pre-wrap text-fg">
                    {t('capa.history.reason', { reason: entry.reason })}
                  </p>
                ) : null}
                <p className="text-sm text-fg-muted">
                  {formatDateTime(entry.occurredAt, { locale, timeZone: action.siteTimeZone })}
                  {' · '}
                  {entry.actorEmail ?? t('capa.history.system')}
                </p>
              </li>
            );
          })}
        </ol>
      </ListStates>
    </Card>
  );
}
