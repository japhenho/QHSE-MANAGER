import {
  formatDateTime,
  INVESTIGATION_ACTIONS_REQUIRING_REASON,
  INVESTIGATION_CONCLUSIONS_MAX_LENGTH,
  INVESTIGATION_TEXT_MAX_LENGTH,
  type InvestigationAction,
  type InvestigationView,
  PERMISSIONS,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import {
  Button,
  buttonClasses,
  Card,
  Dialog,
  Notice,
  PageHeader,
  TextAreaField,
  TextField,
} from '../../components/ui';
import { PdfButton } from '../../components/PdfButton';
import { UnsavedChangesDialog } from '../../components/UnsavedChangesDialog';
import { incidentPath, ROUTES } from '../../app/navigation';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys } from '../../lib/api';
import { usePermissions } from '../../lib/auth';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { useUnsavedChangesWarning } from '../../lib/hooks/useUnsavedChangesWarning';
import { ListStates } from '../access/ListStates';
import { IncidentStatusBadge } from '../incidents/IncidentStatusBadge';
import {
  applyInvestigationTransition,
  getInvestigation,
  getInvestigationHistory,
  investigationKeys,
  setInvestigationTeam,
  updateInvestigation,
} from './api';
import { describeInvestigationError } from './errors';
import { InvestigationStatusBadge } from './InvestigationStatusBadge';
import { TeamFields, type TeamValues } from './TeamFields';

/** `/investigations/:id`: the investigation, its team, its content, its actions, its history. */
export default function InvestigationPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const investigation = useQuery({
    queryKey: investigationKeys.detail(id),
    queryFn: ({ signal }) => getInvestigation(id, signal),
    // The content form is filled once from this data: never refresh it under the user.
    staleTime: Infinity,
  });
  const data = investigation.data;
  const title = data
    ? t('investigations.pageTitle', {
        number: data.number,
        incident: data.incident.number,
      })
    : '…';
  usePageTitle(title);

  return (
    <>
      <PageHeader
        title={title}
        actions={
          <>
            {data ? (
              <PdfButton
                path={`/investigations/${data.id}`}
                historyKey={investigationKeys.history(data.id)}
              />
            ) : null}
            <Link to={ROUTES.investigations} className={buttonClasses({ variant: 'secondary' })}>
              {t('investigations.back')}
            </Link>
          </>
        }
      />
      <ListStates
        isPending={investigation.isPending}
        error={investigation.error}
        isEmpty={false}
        emptyTitle=""
        onRetry={() => void investigation.refetch()}
      >
        {data ? (
          <div className="flex flex-col gap-6">
            <Summary investigation={data} />
            <ActionsCard investigation={data} />
            <TeamCard investigation={data} />
            <ContentCard key={`${data.id}:${String(data.version)}`} investigation={data} />
            <HistoryCard investigation={data} />
          </div>
        ) : null}
      </ListStates>
    </>
  );
}

/** Keeps the screen in step with what the server answered. */
function useInvestigationUpdated() {
  const queryClient = useQueryClient();
  return (updated: InvestigationView) => {
    queryClient.setQueryData(investigationKeys.detail(updated.id), updated);
    void queryClient.invalidateQueries({ queryKey: investigationKeys.history(updated.id) });
    void queryClient.invalidateQueries({ queryKey: [...investigationKeys.all, 'list'] });
    void queryClient.invalidateQueries({ queryKey: ['incidents', 'detail', updated.incident.id] });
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

function Summary({ investigation }: { investigation: InvestigationView }) {
  const { t } = useTranslation();
  const can = usePermissions();
  const locale = getCurrentLocale();
  const { incident } = investigation;
  const date = (iso: string | null) =>
    iso ? formatDateTime(iso, { locale, timeZone: incident.siteTimeZone }) : '—';
  return (
    <Card title={t('investigations.summaryTitle')}>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <InvestigationStatusBadge status={investigation.status} />
        {investigation.approvedAt && investigation.approvedBy ? (
          <p className="text-sm text-fg-muted">
            {t('investigations.approvedNotice', {
              email: investigation.approvedBy.email,
              date: date(investigation.approvedAt),
            })}
          </p>
        ) : null}
      </div>
      <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
        <Item label={t('investigations.columns.incident')}>
          {can(PERMISSIONS.INCIDENT_READ, { anywhere: true }) ? (
            <Link
              to={incidentPath(incident.id)}
              className="font-mono font-semibold text-primary underline underline-offset-4"
            >
              {incident.number}
            </Link>
          ) : (
            <span className="font-mono">{incident.number}</span>
          )}{' '}
          <IncidentStatusBadge status={incident.status} />
        </Item>
        <Item label={t('investigations.columns.site')}>
          {t('incidents.siteOption', { company: incident.companyName, site: incident.siteName })}
        </Item>
        <Item label={t('incidents.fields.occurredAt')}>{date(incident.occurredAt)}</Item>
        <Item label={t('incidents.fields.title')}>{incident.title ?? '—'}</Item>
        <Item label={t('incidents.fields.description')} wide>
          {incident.description ?? '—'}
        </Item>
      </dl>
    </Card>
  );
}

// ------------------------------------------------------------------ team

function TeamCard({ investigation }: { investigation: InvestigationView }) {
  const { t } = useTranslation();
  const updated = useInvestigationUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const [editing, setEditing] = useState(false);
  const [team, setTeam] = useState<TeamValues>({
    leadId: investigation.lead.id,
    memberIds: investigation.members.map((member) => member.id),
  });
  const save = useMutation({
    mutationFn: () => {
      const body = { version: investigation.version, ...team };
      return setInvestigationTeam(
        investigation.id,
        body,
        keys.keyFor(['team', investigation.id, body]),
      );
    },
    onSuccess: (result) => {
      keys.reset();
      updated(result);
      setEditing(false);
    },
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (team.leadId) save.mutate();
  }

  return (
    <Card title={t('investigations.team.title')}>
      {editing ? (
        <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
          <TeamFields
            incidentId={investigation.incident.id}
            value={team}
            onChange={setTeam}
            disabled={save.isPending}
            leadMissing
          />
          <div role="alert">
            {save.error ? (
              <Notice tone="danger">{describeInvestigationError(save.error, t)}</Notice>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-3">
            <Button type="submit" loading={save.isPending}>
              {t('investigations.team.save')}
            </Button>
            <Button variant="ghost" onClick={() => setEditing(false)} disabled={save.isPending}>
              {t('investigations.cancel')}
            </Button>
          </div>
        </form>
      ) : (
        <>
          <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
            <Item label={t('investigations.team.lead')}>{investigation.lead.email}</Item>
            <Item label={t('investigations.team.members')}>
              {investigation.members.length > 0 ? (
                <ul>
                  {investigation.members.map((member) => (
                    <li key={member.id}>{member.email}</li>
                  ))}
                </ul>
              ) : (
                t('investigations.team.none')
              )}
            </Item>
          </dl>
          {investigation.canManageTeam ? (
            <Button variant="secondary" className="mt-4" onClick={() => setEditing(true)}>
              {t('investigations.team.edit')}
            </Button>
          ) : null}
        </>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------ content

interface Fact {
  atLocal: string;
  text: string;
}

interface ContentValues {
  timeline: Fact[];
  immediateCauses: string[];
  rootCauses: string[];
  conclusions: string;
}

const valuesOf = (investigation: InvestigationView): ContentValues => ({
  timeline: investigation.timeline.map((fact) => ({ atLocal: fact.atLocal, text: fact.text })),
  immediateCauses: investigation.immediateCauses,
  rootCauses: investigation.rootCauses,
  conclusions: investigation.conclusions ?? '',
});

/** What is sent: blank lines dropped, texts trimmed. */
function normalized(values: ContentValues) {
  const texts = (items: string[]) => items.map((item) => item.trim()).filter(Boolean);
  const conclusions = values.conclusions.trim();
  return {
    timeline: values.timeline
      .map((fact) => ({ atLocal: fact.atLocal, text: fact.text.trim() }))
      .filter((fact) => fact.text || fact.atLocal),
    immediateCauses: texts(values.immediateCauses),
    rootCauses: texts(values.rootCauses),
    conclusions: conclusions || null,
  };
}

function ContentCard({ investigation }: { investigation: InvestigationView }) {
  const { t } = useTranslation();
  return (
    <Card title={t('investigations.content.title')}>
      {investigation.status === 'IN_PROGRESS' && investigation.missingFields.length > 0 ? (
        <Notice tone="info" className="mb-4">
          {t('investigations.content.missing', {
            fields: investigation.missingFields
              .map((field) => t(`investigations.content.${field}`))
              .join(', '),
          })}
        </Notice>
      ) : null}
      {investigation.canEdit ? (
        <ContentForm investigation={investigation} />
      ) : (
        <ContentView investigation={investigation} />
      )}
    </Card>
  );
}

function ContentView({ investigation }: { investigation: InvestigationView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const list = (items: string[]) =>
    items.length > 0 ? (
      <ul className="list-disc pl-5">
        {items.map((item, index) => (
          <li key={index}>{item}</li>
        ))}
      </ul>
    ) : (
      '—'
    );
  return (
    <dl className="flex flex-col gap-4">
      <Item label={t('investigations.content.timeline')}>
        {investigation.timeline.length > 0 ? (
          <ol className="flex flex-col gap-2">
            {investigation.timeline.map((fact, index) => (
              <li key={index}>
                <span className="font-semibold">
                  {formatDateTime(fact.at, {
                    locale,
                    timeZone: investigation.incident.siteTimeZone,
                  })}
                </span>
                {' — '}
                {fact.text}
              </li>
            ))}
          </ol>
        ) : (
          '—'
        )}
      </Item>
      <Item label={t('investigations.content.immediateCauses')}>
        {list(investigation.immediateCauses)}
      </Item>
      <Item label={t('investigations.content.rootCauses')}>{list(investigation.rootCauses)}</Item>
      <Item label={t('investigations.content.conclusions')}>
        {investigation.conclusions ?? '—'}
      </Item>
    </dl>
  );
}

function TextList({
  label,
  items,
  onChange,
  disabled,
}: {
  label: string;
  items: string[];
  onChange: (items: string[]) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-1 font-semibold text-fg">{label}</legend>
      {items.map((item, index) => (
        <div key={index} className="flex items-end gap-2">
          <div className="flex-1">
            <TextField
              label={t('investigations.content.item', { label, index: index + 1 })}
              value={item}
              maxLength={INVESTIGATION_TEXT_MAX_LENGTH}
              disabled={disabled}
              onChange={(event) =>
                onChange(items.map((current, i) => (i === index ? event.target.value : current)))
              }
            />
          </div>
          <Button
            variant="ghost"
            disabled={disabled}
            onClick={() => onChange(items.filter((_, i) => i !== index))}
          >
            {t('investigations.content.remove')}
          </Button>
        </div>
      ))}
      <Button
        variant="secondary"
        className="self-start"
        disabled={disabled}
        onClick={() => onChange([...items, ''])}
      >
        {t('investigations.content.add', { label })}
      </Button>
    </fieldset>
  );
}

function ContentForm({ investigation }: { investigation: InvestigationView }) {
  const { t } = useTranslation();
  const updated = useInvestigationUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const [values, setValues] = useState<ContentValues>(() => valuesOf(investigation));
  const [showErrors, setShowErrors] = useState(false);
  const now = normalized(values);
  const dirty = JSON.stringify(now) !== JSON.stringify(normalized(valuesOf(investigation)));
  const incompleteFact = now.timeline.findIndex((fact) => !fact.atLocal || !fact.text);
  const save = useMutation({
    mutationFn: () => {
      const body = { version: investigation.version, ...now };
      return updateInvestigation(
        investigation.id,
        body,
        keys.keyFor(['content', investigation.id, body]),
      );
    },
    onSuccess: (result) => {
      keys.reset();
      allowNextNavigation();
      updated(result);
    },
  });
  const { blocker, allowNextNavigation } = useUnsavedChangesWarning(dirty || save.isPending);
  const busy = save.isPending;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (incompleteFact >= 0) {
      setShowErrors(true);
      return;
    }
    save.mutate();
  }

  const setFact = (index: number, fact: Partial<Fact>) =>
    setValues((before) => ({
      ...before,
      timeline: before.timeline.map((item, i) => (i === index ? { ...item, ...fact } : item)),
    }));

  return (
    <form noValidate onSubmit={onSubmit} className="flex flex-col gap-6">
      <UnsavedChangesDialog blocker={blocker} />
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 font-semibold text-fg">
          {t('investigations.content.timeline')}
        </legend>
        <p className="text-sm text-fg-muted">
          {t('investigations.content.timelineHint', { zone: investigation.incident.siteTimeZone })}
        </p>
        {values.timeline.map((fact, index) => {
          const incomplete = showErrors && (!fact.atLocal || !fact.text.trim());
          return (
            <div key={index} className="grid gap-2 sm:grid-cols-[14rem_1fr_auto] sm:items-end">
              <TextField
                type="datetime-local"
                label={t('investigations.content.factAt', { index: index + 1 })}
                value={fact.atLocal}
                disabled={busy}
                error={
                  incomplete && !fact.atLocal ? t('investigations.content.factMissing') : undefined
                }
                onChange={(event) => setFact(index, { atLocal: event.target.value })}
              />
              <TextField
                label={t('investigations.content.factText', { index: index + 1 })}
                value={fact.text}
                maxLength={INVESTIGATION_TEXT_MAX_LENGTH}
                disabled={busy}
                error={
                  incomplete && !fact.text.trim()
                    ? t('investigations.content.factMissing')
                    : undefined
                }
                onChange={(event) => setFact(index, { text: event.target.value })}
              />
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() =>
                  setValues((before) => ({
                    ...before,
                    timeline: before.timeline.filter((_, i) => i !== index),
                  }))
                }
              >
                {t('investigations.content.remove')}
              </Button>
            </div>
          );
        })}
        <Button
          variant="secondary"
          className="self-start"
          disabled={busy}
          onClick={() =>
            setValues((before) => ({
              ...before,
              timeline: [...before.timeline, { atLocal: '', text: '' }],
            }))
          }
        >
          {t('investigations.content.addFact')}
        </Button>
      </fieldset>
      <TextList
        label={t('investigations.content.immediateCauses')}
        items={values.immediateCauses}
        disabled={busy}
        onChange={(immediateCauses) => setValues((before) => ({ ...before, immediateCauses }))}
      />
      <TextList
        label={t('investigations.content.rootCauses')}
        items={values.rootCauses}
        disabled={busy}
        onChange={(rootCauses) => setValues((before) => ({ ...before, rootCauses }))}
      />
      <TextAreaField
        label={t('investigations.content.conclusions')}
        hint={t('investigations.content.conclusionsHint')}
        value={values.conclusions}
        rows={5}
        maxLength={INVESTIGATION_CONCLUSIONS_MAX_LENGTH}
        disabled={busy}
        onChange={(event) =>
          setValues((before) => ({ ...before, conclusions: event.target.value }))
        }
      />
      <div role="alert">
        {save.error ? (
          <Notice tone="danger">{describeInvestigationError(save.error, t)}</Notice>
        ) : null}
      </div>
      <Button type="submit" className="self-start" loading={busy} disabled={!dirty}>
        {t('investigations.content.save')}
      </Button>
    </form>
  );
}

// ------------------------------------------------------------------ actions

function ActionsCard({ investigation }: { investigation: InvestigationView }) {
  const { t } = useTranslation();
  const [action, setAction] = useState<InvestigationAction | null>(null);
  if (investigation.availableActions.length === 0) return null;
  return (
    <Card title={t('investigations.actions.title')}>
      <div className="flex flex-wrap gap-3">
        {investigation.availableActions.map((item) => (
          <Button
            key={item}
            variant={item === 'return' ? 'secondary' : 'primary'}
            onClick={() => setAction(item)}
          >
            {t(`investigations.actions.${item}.label`)}
          </Button>
        ))}
      </div>
      {action ? (
        <TransitionDialog
          investigation={investigation}
          action={action}
          onClose={() => setAction(null)}
        />
      ) : null}
    </Card>
  );
}

function TransitionDialog({
  investigation,
  action,
  onClose,
}: {
  investigation: InvestigationView;
  action: InvestigationAction;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const updated = useInvestigationUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const needsReason = INVESTIGATION_ACTIONS_REQUIRING_REASON.includes(action);
  const [reason, setReason] = useState('');
  const [showMissing, setShowMissing] = useState(false);
  const apply = useMutation({
    mutationFn: () => {
      const body = {
        action,
        version: investigation.version,
        ...(needsReason ? { reason: reason.trim() } : {}),
      };
      return applyInvestigationTransition(
        investigation.id,
        body,
        keys.keyFor(['transition', investigation.id, body]),
      );
    },
    onSuccess: (result) => {
      keys.reset();
      updated(result);
      onClose();
    },
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (needsReason && !reason.trim()) {
      setShowMissing(true);
      return;
    }
    apply.mutate();
  }

  const formId = `investigation-${action}`;
  return (
    <Dialog
      open
      title={t(`investigations.actions.${action}.title`, { number: investigation.number })}
      description={t(`investigations.actions.${action}.description`)}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={apply.isPending}>
            {t('investigations.cancel')}
          </Button>
          <Button type="submit" form={formId} loading={apply.isPending}>
            {t(`investigations.actions.${action}.confirm`)}
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
        {needsReason ? (
          <TextAreaField
            label={t('investigations.actions.reason')}
            hint={t('investigations.actions.reasonHint')}
            value={reason}
            rows={4}
            maxLength={2000}
            error={
              showMissing && !reason.trim() ? t('investigations.actions.reasonMissing') : undefined
            }
            onChange={(event) => setReason(event.target.value)}
          />
        ) : null}
        <div role="alert">
          {apply.error ? (
            <Notice tone="danger">{describeInvestigationError(apply.error, t)}</Notice>
          ) : null}
        </div>
      </form>
    </Dialog>
  );
}

// ------------------------------------------------------------------ history

const KNOWN_EVENTS = new Set([
  'opened',
  'team_changed',
  'updated',
  'submitted',
  'approved',
  'returned',
  'pdf_generated',
]);

function HistoryCard({ investigation }: { investigation: InvestigationView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const history = useQuery({
    queryKey: investigationKeys.history(investigation.id),
    queryFn: ({ signal }) => getInvestigationHistory(investigation.id, signal),
  });
  return (
    <Card title={t('investigations.history.title')}>
      <ListStates
        isPending={history.isPending}
        error={history.error}
        isEmpty={history.data?.length === 0}
        emptyTitle={t('investigations.history.empty')}
        onRetry={() => void history.refetch()}
      >
        <ol className="flex flex-col gap-4 border-l-2 border-line pl-4">
          {history.data?.map((entry) => {
            const event = entry.action.replace(/^investigation\./, '');
            return (
              <li key={entry.id} className="flex flex-col gap-1">
                <p className="font-medium text-fg">
                  {KNOWN_EVENTS.has(event)
                    ? t(`investigations.history.${event as 'opened'}`)
                    : entry.action}
                </p>
                {entry.toStatus ? (
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    {entry.fromStatus ? (
                      <InvestigationStatusBadge status={entry.fromStatus} />
                    ) : null}
                    <span aria-hidden="true">→</span>
                    <span className="sr-only">{t('investigations.history.to')}</span>
                    <InvestigationStatusBadge status={entry.toStatus} />
                  </div>
                ) : null}
                {entry.reason ? (
                  <p className="break-words whitespace-pre-wrap text-fg">
                    {t('investigations.history.reason', { reason: entry.reason })}
                  </p>
                ) : null}
                <p className="text-sm text-fg-muted">
                  {formatDateTime(entry.occurredAt, {
                    locale,
                    timeZone: investigation.incident.siteTimeZone,
                  })}
                  {' · '}
                  {entry.actorEmail ?? t('investigations.history.system')}
                </p>
              </li>
            );
          })}
        </ol>
      </ListStates>
    </Card>
  );
}
